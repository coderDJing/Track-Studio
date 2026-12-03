import { ipcMain, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs/promises'
import { uniqueScanPaths } from '../../filePathComparison'
import { log } from '../../log'
import store from '../../store'
import FingerprintStore from '../../fingerprintStore'
import { collectFilesWithExtensions, getSongsAnalyseResult } from '../../utils'
import { assertLibraryMergeMutationAllowed } from '../../services/libraryMerge/runtime'
import {
  resolveFingerprintMode,
  type FingerprintAnalysisIssue,
  type FingerprintSummary
} from '../../../shared/fingerprints'
import type { SendProgress } from './progress'

interface RegisterFingerprintHandlersOptions {
  sendProgress: SendProgress
  getWindow: () => BrowserWindow | null
}

const ANALYSIS_BATCH_SIZE = 32
const DISPLAYED_ISSUE_LIMIT = 20

const toPaths = (input: unknown): string[] =>
  Array.isArray(input)
    ? uniqueScanPaths(input.filter((p): p is string => typeof p === 'string' && path.isAbsolute(p)))
    : []

type FingerprintJob = {
  id: string
  controller: AbortController
  committing: boolean
}

export function registerFingerprintHandlers({
  sendProgress,
  getWindow
}: RegisterFingerprintHandlersOptions) {
  let activeJob: FingerprintJob | undefined

  const notify = (channel: string, ...args: unknown[]) => {
    const window = getWindow()
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return
    window.webContents.send(channel, ...args)
  }

  const run = async (input: unknown, origin: 'folders' | 'selection') => {
    assertLibraryMergeMutationAllowed()
    if (activeJob) throw new Error('FINGERPRINT_TASK_RUNNING')
    const paths = toPaths(input)
    if (!paths.length) throw new Error('NO_ELIGIBLE_AUDIO')

    const job: FingerprintJob = {
      id: `fingerprints_${randomUUID()}`,
      controller: new AbortController(),
      committing: false
    }
    activeJob = job

    const { signal } = job.controller
    const startedAt = Date.now()
    const databaseDir = store.databaseDir
    const fingerprintMode = resolveFingerprintMode(store.settingConfig?.fingerprintMode)
    const extensions = (store.settingConfig?.audioExt ?? []).map((ext) => ext.toLowerCase())
    const selectedFiles: string[] = []
    const issues: FingerprintAnalysisIssue[] = []
    let scanFailedCount = 0
    let skippedCount = 0
    let analyzeFailedCount = 0

    const addIssue = (
      stage: FingerprintAnalysisIssue['stage'],
      filePath: string,
      error?: unknown
    ) => {
      if (stage === 'scan') scanFailedCount++
      if (stage === 'eligibility') skippedCount++
      if (stage === 'analysis') analyzeFailedCount++
      if (issues.length < DISPLAYED_ISSUE_LIMIT) {
        const reason = error instanceof Error ? error.message : String(error ?? '')
        issues.push({ stage, path: filePath, reason: reason || undefined })
      }
    }
    const progress = (titleKey: string, now: number, total: number, isInitial = false) =>
      sendProgress({
        id: job.id,
        titleKey,
        now,
        total,
        isInitial,
        cancelable: !job.committing,
        cancelChannel: 'fingerprints:cancel',
        cancelPayload: job.id
      })
    const doneChannel =
      origin === 'folders' ? 'addSongFingerprintFinished' : 'fingerprints:addExistingFinished'

    try {
      progress('fingerprints.scanningFiles', 0, paths.length, true)
      for (const [index, filePath] of paths.entries()) {
        if (signal.aborted) break
        if (origin === 'folders') {
          const onError = (failedPath: string, error: unknown) =>
            addIssue('scan', failedPath, error)
          const files = await collectFilesWithExtensions(filePath, extensions, {
            signal,
            onError
          }).catch((error) => {
            onError(filePath, error)
            return []
          })
          for (const file of files) selectedFiles.push(file)
        } else {
          try {
            if (
              extensions.includes(path.extname(filePath).toLowerCase()) &&
              (await fs.stat(filePath)).isFile()
            ) {
              selectedFiles.push(filePath)
            } else {
              addIssue('eligibility', filePath)
            }
          } catch (error) {
            addIssue('eligibility', filePath, error)
          }
        }
        progress('fingerprints.scanningFiles', index + 1, paths.length)
      }

      const uniquePaths = uniqueScanPaths(selectedFiles)
      if (!signal.aborted && !uniquePaths.length && !scanFailedCount) {
        if (origin === 'selection') throw new Error('NO_ELIGIBLE_AUDIO')
        notify('noAudioFileWasScanned', job.id)
        return
      }

      const allHashes: string[] = []
      progress('fingerprints.analyzeInit', 0, uniquePaths.length)
      for (
        let offset = 0;
        offset < uniquePaths.length && !signal.aborted;
        offset += ANALYSIS_BATCH_SIZE
      ) {
        const batch = uniquePaths.slice(offset, offset + ANALYSIS_BATCH_SIZE)
        let reported = 0
        let pending = true
        const analyzed = await getSongsAnalyseResult(
          batch,
          (processed) => {
            if (!pending || signal.aborted || processed <= reported) return
            reported = Math.min(batch.length, processed)
            progress('fingerprints.analyzingFingerprints', offset + reported, uniquePaths.length)
          },
          fingerprintMode
        )
        pending = false
        for (const item of analyzed.songsAnalyseResult) allHashes.push(item.sha256_Hash)
        for (const item of analyzed.errorSongsAnalyseResult) {
          addIssue('analysis', item.file_path, item.error)
        }
        progress('fingerprints.analyzingFingerprints', offset + batch.length, uniquePaths.length)
      }

      if (signal.aborted) {
        notify(doneChannel, { cancelled: true }, job.id)
        return
      }

      job.committing = true
      progress('fingerprints.savingFingerprints', uniquePaths.length, uniquePaths.length)
      const hashes = [...new Set(allHashes)]
      const merge = await FingerprintStore.unionFingerprintListWithStats(
        hashes,
        fingerprintMode,
        () => {
          assertLibraryMergeMutationAllowed()
          if (store.databaseDir !== databaseDir) throw new Error('FINGERPRINT_DATABASE_CHANGED')
        }
      )
      const summary: FingerprintSummary = {
        durationMs: Date.now() - startedAt,
        scannedCount: uniquePaths.length,
        analyzeFailedCount,
        skippedCount,
        scanFailedCount,
        duplicatesRemovedCount: allHashes.length - hashes.length,
        fingerprintAddedCount: merge.addedCount,
        fingerprintAlreadyExistingCount: merge.alreadyExistingCount,
        fingerprintTotalBefore: merge.totalBefore,
        fingerprintTotalAfter: merge.totalAfter,
        fingerprintMode,
        issues
      }
      notify(doneChannel, summary, job.id)
    } catch (error) {
      if (!signal.aborted) throw error
      notify(doneChannel, { cancelled: true }, job.id)
    } finally {
      activeJob = undefined
      sendProgress({ id: job.id, dismiss: true })
    }
  }

  ipcMain.on('addSongFingerprint', async (_event, folders: unknown) => {
    try {
      await run(folders, 'folders')
    } catch (error) {
      log.error('[fingerprints] folder analysis failed', error)
      notify('addSongFingerprintFinished', {
        error: error instanceof Error ? error.message : String(error)
      })
    }
  })

  ipcMain.handle('fingerprints:addExistingFromPaths', async (_event, payload) => {
    await run(payload?.filePaths, 'selection')
    return { ok: true }
  })

  ipcMain.handle('fingerprints:cancel', (_event, jobId: unknown) => {
    if (activeJob && activeJob.id === jobId && !activeJob.committing) activeJob.controller.abort()
  })
}
