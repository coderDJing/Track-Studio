import { randomUUID } from 'node:crypto'
import { ipcMain, type BrowserWindow } from 'electron'
import path = require('path')
import { uniqueScanPaths } from '../../filePathComparison'
import store from '../../store'
import FingerprintStore from '../../fingerprintStore'
import {
  collectFilesWithExtensions,
  getCoreFsDirName,
  getSongsAnalyseResult,
  resolveLibraryChildPath,
  resolveLibraryPath,
  runWithConcurrency,
  waitForUserDecision,
  moveOrCopyItemWithCheckIsExist
} from '../../utils'
import type { IImportSongsFormData, md5 } from '../../../types/globals'
import type { AutoImportRunner } from '../../../shared/autoImport'
import type {
  StudioExportImportRequest,
  StudioExportImportResult
} from '../../../shared/mixtapeStudioExport'
import type { SendProgress } from './progress'
import { moveFileToRecycleBin } from '../../recycleBinService'
import { protectSetReferencedFilesForDeletion } from '../../ipc/setListHandlers'
import { rememberCuratedArtistsForAddedTracks } from '../../curatedArtistLibrary'
import { log } from '../../log'
import { markGlobalSongSearchDirty } from '../../services/globalSongSearch'
import {
  appendSongListTrackNumbers,
  isSupportedPlaylistTrackNumberListRoot
} from '../../services/playlistTrackNumbers'
import { stampPlaylistSongsAddedAt } from '../../services/playlistAddedAt'
import { updateSetItemFilePathReferences } from '../../setListDb'
import { remapTrackVersionFile } from '../../services/trackVersions'
import { assertLibraryMergeMutationAllowed } from '../../services/libraryMerge/runtime'
import {
  beginImportSongsActivity,
  isImportSongsBusy
} from '../../services/libraryMerge/operationActivity'
import { scheduleCuratedLibrarySyncAfterLocalChange } from '../../cloudSyncScheduler'
import { cancelStudioExportPicker, claimStudioExport } from '../../services/mixtapeStudioExports'
import { prepareStudioExportImport } from '../../services/importStudioExport'
import { tryBeginLibraryMaintenanceMutation } from '../../services/libraryMerge/mutationGate'
import { runAutoImport } from './autoImportRunner'

type ImportItem = md5 | string

type FileTaskResult = string
type StudioImport = Extract<
  Awaited<ReturnType<typeof prepareStudioExportImport>>,
  { status: 'ready' }
>

const getFingerprintMode = (): 'pcm' | 'file' =>
  store.settingConfig?.fingerprintMode === 'file' ? 'file' : 'pcm'

const isMd5Item = (value: ImportItem): value is md5 =>
  typeof value !== 'string' &&
  typeof value?.file_path === 'string' &&
  typeof value?.sha256_Hash === 'string'

export function registerImportHandlers(
  sendProgress: SendProgress,
  getWindow: () => BrowserWindow | null
): AutoImportRunner {
  let background: Promise<void> | undefined
  let manualQueue: Promise<void> | undefined
  // A foreground command can arrive during a watched-folder batch. Keep it ahead of
  // the next batch, even while the studio picker is still resolving its source.
  function runManual<T>(task: () => Promise<T>) {
    const waiting = manualQueue ?? background
    const result = waiting ? waiting.then(task) : task()
    const completed = () => {
      if (manualQueue === tail) manualQueue = undefined
    }
    const tail = result.then(completed, completed)
    manualQueue = tail
    return result
  }

  const importSongs = async (formData: IImportSongsFormData, studio?: StudioImport) => {
    const progressId = `import_${randomUUID()}`
    const finishImportActivity = beginImportSongsActivity()
    try {
      const importStartAt = Date.now()
      const fingerprintMode = getFingerprintMode()
      const fingerprintTotalAtStart = store.songFingerprintList.length
      assertLibraryMergeMutationAllowed()
      sendProgress('fingerprints.scanningFiles', 0, 1, true, progressId)
      let songFileUrls: string[]
      if (studio) {
        songFileUrls = [studio.sourcePath]
      } else {
        const filePaths = formData.selectedPaths || formData.filePaths || formData.folderPath || []
        const scanned: string[] = []
        for (const source of uniqueScanPaths(filePaths)) {
          const files = await collectFilesWithExtensions(source, store.settingConfig.audioExt, {
            throwOnError: true
          })
          for (const file of files) scanned.push(file)
        }
        songFileUrls = uniqueScanPaths(scanned)
      }
      sendProgress('fingerprints.scanningFiles', 1, 1, true, progressId)
      if (songFileUrls.length === 0) {
        getWindow()?.webContents.send('noAudioFileWasScanned', progressId)
        return
      }
      let { isComparisonSongFingerprint, isPushSongFingerprintLibrary, isDeleteSourceFile } =
        formData
      const incomingDedupMode = formData.deduplicateMode
      const dedupMode: 'library' | 'batch' | 'none' =
        incomingDedupMode ?? (isComparisonSongFingerprint ? 'library' : 'none')
      const needAnalyze = dedupMode !== 'none' || isPushSongFingerprintLibrary
      let toBeDealSongs: ImportItem[] = []
      let delList: string[] = []
      let songsAnalyseResult: md5[] = []
      let errorSongsAnalyseResult: md5[] = []
      let alreadyExistInSongFingerprintList = new Set()
      if (needAnalyze) {
        sendProgress('fingerprints.analyzeInit', 0, songFileUrls.length, false, progressId)
        const analyseResult = await getSongsAnalyseResult(
          songFileUrls,
          (resultLength) =>
            sendProgress(
              'fingerprints.analyzingFingerprints',
              resultLength,
              songFileUrls.length,
              false,
              progressId
            ),
          fingerprintMode
        )
        songsAnalyseResult = analyseResult.songsAnalyseResult
        errorSongsAnalyseResult = analyseResult.errorSongsAnalyseResult
        if (dedupMode === 'library') {
          const libraryHashes = new Set(
            await FingerprintStore.getFingerprintListForMode(fingerprintMode)
          )
          const uniqueSongs = new Map()
          delList = songsAnalyseResult
            .filter((song) => {
              if (libraryHashes.has(song.sha256_Hash)) {
                alreadyExistInSongFingerprintList.add(song.sha256_Hash)
                return true
              }
              return false
            })
            .map((song) => song.file_path)
          const duplicates: string[] = []
          songsAnalyseResult
            .filter((song) => !delList.includes(song.file_path))
            .forEach((song) => {
              if (uniqueSongs.has(song.sha256_Hash)) {
                duplicates.push(song.file_path)
              } else {
                uniqueSongs.set(song.sha256_Hash, song)
              }
            })
          delList = delList.concat(duplicates)
          if (isDeleteSourceFile && delList.length > 0) {
            await moveToRecycleBin(delList, progressId, getWindow, sendProgress)
          }
          toBeDealSongs = Array.from(uniqueSongs.values())
        } else if (dedupMode === 'batch') {
          const uniqueSongs = new Map()
          const duplicates: string[] = []
          songsAnalyseResult.forEach((song) => {
            if (uniqueSongs.has(song.sha256_Hash)) {
              duplicates.push(song.file_path)
            } else {
              uniqueSongs.set(song.sha256_Hash, song)
            }
          })
          delList = duplicates
          if (isDeleteSourceFile && delList.length > 0) {
            await moveToRecycleBin(delList, progressId, getWindow, sendProgress)
          }
          toBeDealSongs = Array.from(uniqueSongs.values())
        } else if (isPushSongFingerprintLibrary) {
          toBeDealSongs = songsAnalyseResult
        }
      } else {
        toBeDealSongs = songFileUrls
      }

      const targetSongList = studio?.target ?? resolveLibraryPath(formData.songListPath)
      const tasks: Array<() => Promise<FileTaskResult>> = []
      const fingerprintsToAdd: string[] = []
      const isCuratedTarget = (() => {
        const normalizeRelativePath = (value: string) => value.replace(/\\/g, '/')
        const targetPath = normalizeRelativePath(targetSongList.mappedPath)
        const curatedRoot = normalizeRelativePath(
          path.join('library', getCoreFsDirName('CuratedLibrary'))
        )
        return targetPath === curatedRoot || targetPath.startsWith(`${curatedRoot}/`)
      })()
      for (const item of toBeDealSongs) {
        if (studio) {
          tasks.push(studio.copy)
          continue
        }
        const sourceFilePath = isMd5Item(item) ? item.file_path : item
        const matchResult = sourceFilePath.match(/[^\\/]+$/)
        const filename = matchResult ? matchResult[0] : 'unknown_file'
        const targetPath = resolveLibraryChildPath(targetSongList.absPath, filename)
        const sha = isMd5Item(item) ? item.sha256_Hash : undefined
        tasks.push(async () => {
          const finalPath = await moveOrCopyItemWithCheckIsExist(
            sourceFilePath,
            targetPath,
            isDeleteSourceFile
          )
          if (isDeleteSourceFile) {
            updateSetItemFilePathReferences(sourceFilePath, finalPath)
            remapTrackVersionFile(sourceFilePath, finalPath)
          }
          if (isPushSongFingerprintLibrary && sha) {
            fingerprintsToAdd.push(sha)
          }
          return finalPath
        })
      }

      const batchId = progressId
      const { success, failed, hasENOSPC, skipped, results } = await runWithConcurrency(tasks, {
        concurrency: 16,
        onProgress: (done, total) =>
          sendProgress(
            isDeleteSourceFile ? 'tracks.movingTracks' : 'tracks.copyingTracks',
            done,
            total,
            false,
            progressId
          ),
        stopOnENOSPC: true,
        onInterrupted: async (payload) =>
          waitForUserDecision(getWindow(), batchId, 'importSongs', payload)
      })

      sendProgress(
        isDeleteSourceFile ? 'tracks.movingTracks' : 'tracks.copyingTracks',
        tasks.length,
        tasks.length,
        false,
        progressId
      )

      const merge =
        isPushSongFingerprintLibrary && fingerprintsToAdd.length > 0
          ? await FingerprintStore.unionFingerprintListWithStats(fingerprintsToAdd, fingerprintMode)
          : undefined

      const libraryTotal =
        merge?.totalAfter ??
        (fingerprintMode === getFingerprintMode()
          ? store.songFingerprintList.length
          : fingerprintTotalAtStart)
      const importEndAt = Date.now()
      const importSummary = {
        startAt: new Date(importStartAt).toISOString(),
        endAt: new Date(importEndAt).toISOString(),
        durationMs: importEndAt - importStartAt,
        scannedCount: songFileUrls.length,
        analyzeFailedCount: errorSongsAnalyseResult.length,
        importedToPlaylistCount: success,
        transferFailedCount: failed,
        transferSkippedCount: skipped,
        transferFailures: results.flatMap((result, index) => {
          if (!(result instanceof Error)) return []
          const source = toBeDealSongs[index]
          return [{ path: isMd5Item(source) ? source.file_path : source, reason: result.message }]
        }),
        duplicatesRemovedCount: dedupMode !== 'none' ? delList.length : 0,
        fingerprintAddedCount: merge?.addedCount ?? 0,
        fingerprintAlreadyExistingCount: merge?.alreadyExistingCount ?? 0,
        fingerprintTotalBefore: merge?.totalBefore ?? libraryTotal,
        fingerprintTotalAfter: libraryTotal,
        isComparisonSongFingerprint: dedupMode !== 'none',
        isPushSongFingerprintLibrary,
        fingerprintMode
      }

      const importedPaths = results
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim())
      const targetSongListRoot = targetSongList.absPath
      if (importedPaths.length > 0 && isSupportedPlaylistTrackNumberListRoot(targetSongListRoot)) {
        await appendSongListTrackNumbers({
          listRoot: targetSongListRoot,
          appendedFilePaths: importedPaths
        })
      }
      await stampPlaylistSongsAddedAt({
        listRoot: targetSongListRoot,
        filePaths: importedPaths,
        importStartedAt: importStartAt
      })

      markGlobalSongSearchDirty('importSongs', { songListUUID: formData.songListUUID })
      getWindow()?.webContents.send(
        'importFinished',
        formData.songListUUID,
        importSummary,
        progressId
      )
      if (isCuratedTarget) {
        if (importedPaths.length > 0) {
          scheduleCuratedLibrarySyncAfterLocalChange()
        }
        const targetPaths = importedPaths
        // 导入完成提示和列表刷新优先，精选表演者记录异步补上即可。
        void rememberCuratedArtistsForAddedTracks({ targetPaths }).catch((error) => {
          log.error('[curatedArtists] remember after import failed', error)
        })
      }
      if (hasENOSPC) {
        getWindow()?.webContents.send('file-batch-summary', {
          context: 'importSongs',
          total: tasks.length,
          success,
          failed,
          hasENOSPC,
          skipped,
          errorSamples: []
        })
      }
    } catch (error) {
      log.error('[importSongs] import failed', error)
      getWindow()?.webContents.send(
        'importFinished',
        formData.songListUUID,
        { error: error instanceof Error ? error.message : String(error) },
        progressId
      )
    } finally {
      finishImportActivity()
    }
  }

  ipcMain.on('startImportSongs', (_e, formData: IImportSongsFormData) => {
    if (isImportSongsBusy() && !background) return
    return runManual(() => importSongs(formData))
  })
  ipcMain.handle(
    'mixtape:studio-import-export',
    async ({ sender }, request?: StudioExportImportRequest): Promise<StudioExportImportResult> => {
      if (getWindow()?.webContents !== sender || typeof request?.token !== 'string')
        return { status: 'unavailable' }
      if (request.action === 'cancel') {
        cancelStudioExportPicker(sender, request.token)
        return { status: 'cancelled' }
      }
      if (
        request.action !== 'copy' ||
        typeof request.songListUUID !== 'string' ||
        typeof request.songListPath !== 'string' ||
        !request.songListPath
      )
        return { status: 'invalid-playlist' }

      return runManual<StudioExportImportResult>(async () => {
        const claim = claimStudioExport(sender, request.token)
        if (!claim) return { status: 'unavailable' }
        let copied = ''
        try {
          const prepared = await prepareStudioExportImport(claim.source, request)
          if (prepared.status !== 'ready') return prepared
          await importSongs(
            {
              songListPath: request.songListPath,
              songListUUID: request.songListUUID,
              isDeleteSourceFile: false,
              isComparisonSongFingerprint: false,
              isPushSongFingerprintLibrary: false,
              deduplicateMode: 'none'
            },
            {
              ...prepared,
              copy: async () => {
                copied = await prepared.copy()
                return copied
              }
            }
          )
          return copied ? { status: 'imported', filePath: copied } : { status: 'failed' }
        } catch (error) {
          log.error('[mixtape] Importing the exported master failed', error)
          return { status: 'failed' }
        } finally {
          claim.finish(!!copied)
        }
      })
    }
  )

  return async (job) => {
    if (isImportSongsBusy() || manualQueue || background) throw Error('busy')
    const finishMutation = tryBeginLibraryMaintenanceMutation()
    if (!finishMutation) throw Error('busy')
    const finishActivity = beginImportSongsActivity()
    try {
      const task = runAutoImport(job, getFingerprintMode())
      background = task.then(
        () => undefined,
        () => undefined
      )
      return await task
    } finally {
      background = undefined
      finishActivity()
      finishMutation()
    }
  }
}

async function moveToRecycleBin(
  delList: string[],
  progressId: string,
  getWindow: () => BrowserWindow | null,
  sendProgress: SendProgress
) {
  const setProtection = await protectSetReferencedFilesForDeletion(delList)
  const protectedFailedCount = setProtection.protectedFiles.filter(
    (protectedFile) => !protectedFile.success
  ).length
  const protectedHandledCount = setProtection.protectedFiles.length
  const tasks: Array<() => Promise<void>> = setProtection.unprotectedFiles.map(
    (srcPath) => async () => {
      const result = await moveFileToRecycleBin(srcPath, {
        sourceType: 'import_dedup',
        originalPlaylistPath: null
      })
      if (result.status === 'failed') {
        throw new Error(result.error || 'move to recycle bin failed')
      }
    }
  )
  const batchId = `${progressId}_recycle_duplicates`
  const { success, failed, hasENOSPC, skipped } = await runWithConcurrency(tasks, {
    concurrency: 16,
    onProgress: (done, total) =>
      sendProgress(
        'tracks.recyclingDuplicates',
        protectedHandledCount + done,
        protectedHandledCount + total,
        false,
        progressId
      ),
    stopOnENOSPC: true,
    onInterrupted: async (payload) =>
      waitForUserDecision(getWindow(), batchId, 'recycleDuplicatesOnImport', payload)
  })
  const targetWindow = getWindow()
  if (targetWindow && hasENOSPC) {
    targetWindow.webContents.send('file-batch-summary', {
      context: 'recycleDuplicatesOnImport',
      total: delList.length,
      success:
        success +
        setProtection.protectedFiles.filter((protectedFile) => protectedFile.success).length,
      failed: failed + protectedFailedCount,
      hasENOSPC,
      skipped,
      errorSamples: []
    })
  }
}
