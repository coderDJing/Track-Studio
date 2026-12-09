import { analysisLockEvents } from './analysisLocks'
import { statIfPresent } from '../fileStat'
import { libraryAudioFileExtensions } from '../../shared/audioFormats'
import path = require('node:path')
import { randomUUID } from 'node:crypto'
import store from '../store'
import { log } from '../log'
import { getCoreFsDirName } from '../utils'
import { findLibraryNodeByPath, removeLibraryNodesByParentUuid } from '../libraryTreeDb'
import {
  getRecycleBinRootAbs,
  permanentlyDeleteFile,
  resolveRecycleBinRecordAbsPath
} from '../recycleBinService'
import {
  deleteRecycleBinRecords,
  listRecycleBinRecords,
  type RecycleBinRecord
} from '../recycleBinDb'
import { listMixtapeFilePathsInUse } from '../mixtapeDb'
import { cancelKeyAnalysisForPaths } from './keyAnalysisQueue'
import {
  deleteRecycleBinEntriesOffMainThread,
  removeRecycleBinDirectoriesOffMainThread,
  scanRecycleBinOffMainThread,
  type RecycleBinDeleteEntry
} from './recycleBinDeleteWorker'
import { waitForRecycleBinCacheTransfers } from './recycleBinCacheTransferQueue'
import { isPathInside } from '../curatedLibrarySync/paths'
import { beginRecycleBinMutation } from './recycleBinMutation'

export type RecycleBinDeleteSummary = {
  total: number
  success: number
  failed: number
  removedPaths: string[]
  error?: string
}

type PreparedRecord = {
  record: RecycleBinRecord
  recordKey: string
  legacyPath: string | null
}

type ProgressSender = (payload: Record<string, unknown>) => void

const normalizePathKey = (value: string) => {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

const emptySummary = (): RecycleBinDeleteSummary => ({
  total: 0,
  success: 0,
  failed: 0,
  removedPaths: []
})

const runRecycleBinEmptyJob = async (
  progressId: string,
  sendProgress: ProgressSender
): Promise<RecycleBinDeleteSummary> => {
  const recycleBinPath = getRecycleBinRootAbs()
  if (!recycleBinPath) return emptySummary()
  const databaseDir = store.databaseDir
  const assertSameLibrary = () => {
    if (databaseDir !== store.databaseDir) throw new Error('The active library changed')
  }

  let total = 0
  let success = 0
  const removedPaths: string[] = []
  try {
    sendProgress({
      id: progressId,
      titleKey: 'recycleBin.progressScanning',
      now: 0,
      total: 0,
      isInitial: true,
      noProgress: true
    })
    const records = listRecycleBinRecords()
    const initialScan = await scanRecycleBinOffMainThread(recycleBinPath, true, {
      priority: 'foreground'
    })
    const filePaths = initialScan.filePaths
    await waitForRecycleBinCacheTransfers(filePaths)
    assertSameLibrary()
    total = filePaths.length
    if (total > 0) {
      sendProgress({
        id: progressId,
        titleKey: 'recycleBin.progressDeleting',
        now: 0,
        total,
        noProgress: false
      })
    }

    const recordByAbsPath = new Map<string, PreparedRecord>()
    const referenceCandidates = [...filePaths]
    for (const record of records) {
      const absPath = resolveRecycleBinRecordAbsPath(record.filePath)
      if (!absPath) continue
      const legacyPath =
        record.originalPlaylistPath && record.originalFileName
          ? resolveRecycleBinRecordAbsPath(
              `${record.originalPlaylistPath}/${record.originalFileName}`
            )
          : null
      recordByAbsPath.set(normalizePathKey(absPath), {
        record,
        recordKey: record.filePath,
        legacyPath
      })
      if (legacyPath) referenceCandidates.push(legacyPath)
    }

    const referencedPathKeys = new Set(
      listMixtapeFilePathsInUse(referenceCandidates).map(normalizePathKey)
    )
    const ordinaryEntries: RecycleBinDeleteEntry[] = []
    const referencedEntries: Array<{
      filePath: string
      version: string
      prepared?: PreparedRecord
      referencedMixtapePath: string
    }> = []

    for (const [filePath, version] of initialScan.versions) {
      const filePathKey = normalizePathKey(filePath)
      const prepared = recordByAbsPath.get(filePathKey)
      const referencedMixtapePath = referencedPathKeys.has(filePathKey)
        ? filePath
        : prepared?.legacyPath && referencedPathKeys.has(normalizePathKey(prepared.legacyPath))
          ? prepared.legacyPath
          : null
      if (referencedMixtapePath) {
        referencedEntries.push({ filePath, version, prepared, referencedMixtapePath })
      } else {
        ordinaryEntries.push({
          filePath,
          version,
          listRoot: recycleBinPath,
          originalPath: prepared?.legacyPath,
          originalListRoot: prepared?.legacyPath ? path.dirname(prepared.legacyPath) : null
        })
      }
    }

    if (ordinaryEntries.length > 0) {
      await cancelKeyAnalysisForPaths(ordinaryEntries.map((entry) => entry.filePath))
    }
    assertSameLibrary()
    const ordinaryResults = await deleteRecycleBinEntriesOffMainThread(
      databaseDir,
      ordinaryEntries,
      (completed) => {
        sendProgress({
          id: progressId,
          titleKey: 'recycleBin.progressDeleting',
          now: completed,
          total,
          noProgress: false
        })
      },
      { priority: 'foreground' }
    )
    success = 0
    for (const result of ordinaryResults) {
      if (!result.success) continue
      success += 1
      removedPaths.push(result.filePath)
    }

    if (success > 0) analysisLockEvents.emit('changed')

    let processed = ordinaryEntries.length
    for (const entry of referencedEntries) {
      assertSameLibrary()
      const deleted = await permanentlyDeleteFile(entry.filePath, {
        recordLookup: entry.prepared
          ? { record: entry.prepared.record, recordKey: entry.prepared.recordKey }
          : { record: null, recordKey: null },
        referencedMixtapePath: entry.referencedMixtapePath,
        expectedVersion: entry.version,
        deferRecordDelete: true
      })
      if (deleted) {
        success += 1
        removedPaths.push(entry.filePath)
      }
      processed += 1
      sendProgress({
        id: progressId,
        titleKey: 'recycleBin.progressDeleting',
        now: processed,
        total,
        noProgress: false
      })
    }

    assertSameLibrary()
    const removedRecords = removedPaths.flatMap((filePath) => {
      const prepared = recordByAbsPath.get(normalizePathKey(filePath))
      return prepared ? [prepared.record] : []
    })
    if (removedRecords.length > 0) deleteRecycleBinRecords(removedRecords)

    await removeRecycleBinDirectoriesOffMainThread(recycleBinPath, initialScan.directories, {
      priority: 'foreground'
    })
    const remainingScan = await scanRecycleBinOffMainThread(recycleBinPath, false, {
      priority: 'foreground'
    })
    const remainingPathKeys = new Set(remainingScan.filePaths.map(normalizePathKey))
    const missingRecords: RecycleBinRecord[] = []
    const alreadyRemoved = new Set(removedRecords.map((record) => record.filePath))
    for (const { recordKey, record } of recordByAbsPath.values()) {
      if (alreadyRemoved.has(recordKey)) continue
      const absPath = resolveRecycleBinRecordAbsPath(recordKey)
      if (
        absPath &&
        isPathInside(absPath, recycleBinPath) &&
        !remainingPathKeys.has(normalizePathKey(absPath)) &&
        !(await statIfPresent(absPath))
      ) {
        missingRecords.push(record)
        removedPaths.push(absPath)
      }
    }
    assertSameLibrary()
    if (missingRecords.length > 0) deleteRecycleBinRecords(missingRecords)

    const audioExtensions = new Set(libraryAudioFileExtensions(store.settingConfig.audioExt))
    const hasAudioFiles = remainingScan.filePaths.some((filePath) =>
      audioExtensions.has(path.extname(filePath).toLowerCase())
    )
    if (!hasAudioFiles) {
      const parentNode = findLibraryNodeByPath(path.join('library', getCoreFsDirName('RecycleBin')))
      if (parentNode) removeLibraryNodesByParentUuid(parentNode.uuid)
    }

    const failed = Math.max(0, total - success)
    sendProgress({
      id: progressId,
      titleKey: failed === 0 ? 'recycleBin.progressFinished' : 'recycleBin.progressFailed',
      now: 1,
      total: 1
    })
    return {
      total,
      success,
      failed,
      removedPaths: removedPaths.filter(
        (filePath) => !remainingPathKeys.has(normalizePathKey(filePath))
      )
    }
  } catch (error) {
    const failed = Math.max(0, total - success)
    sendProgress({
      id: progressId,
      titleKey: 'recycleBin.progressFailed',
      now: 1,
      total: 1
    })
    log.error('清空回收站后台任务失败:', error)
    return {
      total,
      success,
      failed,
      removedPaths,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

export async function emptyRecycleBin(
  sendProgress: ProgressSender
): Promise<RecycleBinDeleteSummary> {
  const release = beginRecycleBinMutation()
  try {
    return await runRecycleBinEmptyJob(`recycle_bin_empty_${randomUUID()}`, sendProgress)
  } finally {
    release()
  }
}
