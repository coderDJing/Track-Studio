import { ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import path = require('path')
import fs = require('fs-extra')
import store from '../store'
import {
  collectFilesWithExtensions,
  getCoreFsDirName,
  moveOrCopyItemWithCheckIsExist,
  resolveLibraryChildPath,
  resolveLibraryPath,
  runWithConcurrency,
  waitForUserDecision,
  getCurrentTimeYYYYMMDDHHMMSSSSS
} from '../utils'
import { log } from '../log'
import mainWindow from '../window/mainWindow'
import { resolveFingerprintMode } from '../../shared/fingerprints'
import { exportSnapshot, importFromJsonFile } from '../fingerprintStore'
import { deleteRecycleBinRecord } from '../recycleBinDb'
import {
  isInRecycleBinAbsPath,
  moveFileToRecycleBin,
  normalizeRendererPlaylistPath,
  toLibraryRelativePath
} from '../recycleBinService'
import { findSongListRoot, transferTrackCaches } from '../services/cacheMaintenance'
import { replaceMixtapeFilePath } from '../mixtapeDb'
import {
  findSetItemsByFilePath,
  removeSetItemsByIds,
  updateSetItemFilePathReferences
} from '../setListDb'
import { rememberCuratedArtistsForAddedTracks } from '../curatedArtistLibrary'
import { notifyCuratedFilePathChanged } from '../curatedLibrarySync/identityDb'
import { remapTrackVersionFile } from '../services/trackVersions'
import { markGlobalSongSearchDirty } from '../services/globalSongSearch'
import { remapKeyAnalysisTrackedPath } from '../services/keyAnalysisQueue'
import { protectSetReferencedFilesForDeletion } from './setListHandlers'
import { normalizeFilePathForComparison } from '../../shared/filePathComparison'
import { broadcastSongCartPathsMoved } from './songCartHandlers'
import {
  allocateUniqueFileName,
  buildSetFolderExportFileName
} from '../../shared/setFolderExportName'
import {
  appendSongListTrackNumbers,
  compactSongListTrackNumbers,
  compactSongListTrackNumbersByFilePaths,
  isSupportedPlaylistTrackNumberListRoot
} from '../services/playlistTrackNumbers'
import { invalidatePlaylistViewSnapshotsByPaths } from '../services/playlistViewSnapshotService'
import { stampPlaylistSongsAddedAt } from '../services/playlistAddedAt'
import { scheduleCuratedLibrarySyncIfUnderCurated } from '../cloudSyncScheduler'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import { writeSetFolderPlaylists } from '../services/setFolderPlaylists'
import {
  copyTrackForFolderExport,
  createFolderForPlaylistExport,
  readFolderExportDestination
} from '../services/folderExportTargets'
import type { FolderExportOptions, FolderExportSummary } from '../../shared/folderExport'
import type { ScreeningUndoOptions } from '../../shared/screeningUndo'
import { captureScreeningUndo, rememberScreeningUndo } from '../services/screeningUndo'

type MoveSongsToDirOptions = ScreeningUndoOptions & {
  mode?: 'copy' | 'move'
  curatedArtistNames?: Array<string | null | undefined>
  returnSummary?: boolean
}

type ExportSongInput = {
  filePath?: unknown
  setItemId?: unknown
  title?: unknown
  artist?: unknown
}

type PreparedExportTrack = {
  sourcePath: string
  targetPath: string
  setItemId?: string
  exportedPath?: string
}

type SourceRemoval = {
  removedPath?: string
  setItemIds: string[]
  libraryUpdateFailed: boolean
}

type ErrorSample = {
  code?: unknown
  message: string
  index: number
}

const toErrorSample = (result: unknown, index: number): ErrorSample | null => {
  if (!(result instanceof Error)) return null
  const error = result as Error & { code?: unknown }
  return { code: error.code, message: error.message, index }
}

const normalizeNonEmptyString = (value: unknown): string => {
  if (typeof value !== 'string') return ''
  return value.trim()
}

const listExistingFileNameKeys = async (
  folderPath: string,
  caseInsensitive: boolean
): Promise<Set<string>> => {
  const names = await fs.readdir(folderPath)
  return new Set(caseInsensitive ? names.map((name) => name.toLowerCase()) : names)
}

const resolveExportFileName = (
  item: ExportSongInput,
  sourcePath: string,
  index: number,
  total: number,
  fileNameStyle: 'original' | 'setOrder',
  usedKeys: Set<string>,
  caseInsensitive: boolean
): string => {
  const originalName = path.basename(sourcePath)
  if (fileNameStyle !== 'setOrder') return originalName
  return allocateUniqueFileName(
    buildSetFolderExportFileName({
      index,
      total,
      title: normalizeNonEmptyString(item.title),
      artist: normalizeNonEmptyString(item.artist),
      originalFileName: originalName
    }),
    usedKeys,
    { caseInsensitive }
  )
}

async function removeSourceAfterExport(
  sourcePath: string,
  itemIds: string[],
  originalPlaylistPath: string | null
): Promise<SourceRemoval> {
  const chosenIds = new Set(itemIds)
  const references = itemIds.length > 0 ? findSetItemsByFilePath(sourcePath) : []
  const itemsToRemove = references.filter((item) => chosenIds.has(item.id)).map((item) => item.id)
  if (chosenIds.size > 0 && itemsToRemove.length !== chosenIds.size) {
    throw new Error('The SET items changed during export')
  }
  const hasOtherReferences =
    itemIds.length === 0 || references.some((item) => !chosenIds.has(item.id))
  let protectedSource = false
  let fileRemoved = true
  if (hasOtherReferences) {
    const protection = await protectSetReferencedFilesForDeletion([sourcePath])
    const protectedFile = protection.protectedFiles[0]
    if (protectedFile && !protectedFile.success) {
      throw new Error(protectedFile.error || 'Could not protect tracks used by a SET')
    }
    protectedSource = Boolean(protectedFile)
    if (protectedFile?.movedTo === sourcePath) fileRemoved = false
  }
  if (!protectedSource) {
    const result = await moveFileToRecycleBin(sourcePath, {
      originalPlaylistPath,
      sourceType: 'export_after_delete'
    })
    if (result.status !== 'moved') {
      throw new Error(
        result.error || `Could not move the source to the recycle bin: ${result.status}`
      )
    }
  }

  const libraryUpdateFailed =
    itemsToRemove.length > 0 && removeSetItemsByIds(itemsToRemove) !== itemsToRemove.length
  return {
    removedPath: fileRemoved ? sourcePath : undefined,
    setItemIds: libraryUpdateFailed ? [] : itemsToRemove,
    libraryUpdateFailed
  }
}

const newFolderExportSummary = (skipped = 0): FolderExportSummary => ({
  total: skipped,
  failed: 0,
  skipped,
  errorMessages: [],
  exportedPaths: [],
  removedPaths: [],
  removedSetItemIds: []
})

async function runFolderExport(
  tracks: PreparedExportTrack[],
  options: {
    deleteSource: boolean
    originalPlaylistPath?: string | null
    skipped?: number
    context: 'exportSongs' | 'exportSongList'
  }
): Promise<FolderExportSummary> {
  const summary = newFolderExportSummary(options.skipped)
  if (!tracks.length) return summary

  const tasks: Array<() => Promise<SourceRemoval | null>> = []
  const copyTrack = async (track: PreparedExportTrack) => {
    track.exportedPath ??= await copyTrackForFolderExport(track.sourcePath, track.targetPath)
  }

  if (options.deleteSource) {
    const sourceGroups = new Map<string, PreparedExportTrack[]>()
    for (const track of tracks) {
      const key = normalizeFilePathForComparison(
        path.resolve(track.sourcePath),
        process.platform === 'win32'
      )
      const group = sourceGroups.get(key)
      if (group) group.push(track)
      else sourceGroups.set(key, [track])
    }
    for (const group of sourceGroups.values()) {
      tasks.push(async () => {
        for (const track of group) await copyTrack(track)
        return await removeSourceAfterExport(
          group[0].sourcePath,
          group.flatMap((track) => (track.setItemId ? [track.setItemId] : [])),
          options.originalPlaylistPath ?? null
        )
      })
    }
  } else {
    for (const track of tracks) {
      tasks.push(async () => {
        await copyTrack(track)
        return null
      })
    }
  }

  const batchId = options.context + '_' + randomUUID()
  const targetWindow = mainWindow.instance
  const sendProgress = (now: number, total: number, isInitial = false) => {
    if (targetWindow && !targetWindow.isDestroyed() && !targetWindow.webContents.isDestroyed()) {
      targetWindow.webContents.send('progressSet', {
        id: batchId,
        titleKey: 'tracks.copyingTracks',
        now,
        total,
        isInitial
      })
    }
  }

  sendProgress(0, tasks.length, true)
  try {
    const batch = await runWithConcurrency(tasks, {
      concurrency: 16,
      onProgress: sendProgress,
      stopOnENOSPC: true,
      onInterrupted: async (payload) => {
        try {
          const decision = await waitForUserDecision(
            targetWindow ?? null,
            batchId,
            options.context,
            payload
          )
          if (decision === 'cancel') summary.cancelled = true
          return decision
        } catch (error) {
          summary.cancelled = true
          log.error('[folderExport] Could not show the interrupted export', error)
          return 'cancel'
        }
      }
    })
    summary.total += tasks.length
    summary.failed = batch.failed
    summary.skipped += batch.skipped
    summary.errorMessages = batch.results
      .filter((result): result is Error => result instanceof Error)
      .slice(0, 3)
      .map((error) => error.message)
    summary.exportedPaths = tracks.flatMap((track) =>
      track.exportedPath ? [track.exportedPath] : []
    )
    for (const result of batch.results) {
      if (!result || result instanceof Error) continue
      if (result.removedPath) summary.removedPaths.push(result.removedPath)
      summary.removedSetItemIds.push(...result.setItemIds)
      if (result.libraryUpdateFailed) summary.libraryUpdateFailed = true
    }
    if (summary.removedPaths.length) {
      try {
        invalidatePlaylistViewSnapshotsByPaths(summary.removedPaths)
        markGlobalSongSearchDirty(options.context)
        scheduleCuratedLibrarySyncIfUnderCurated(summary.removedPaths)
        await compactSongListTrackNumbersByFilePaths(summary.removedPaths)
      } catch (error) {
        summary.libraryUpdateFailed = true
        log.error('[folderExport] Could not refresh removed tracks', error)
      }
    }
    return summary
  } finally {
    sendProgress(tasks.length, tasks.length)
  }
}

let folderExportRunning = false

async function withExclusiveFolderExport<T>(action: () => Promise<T>): Promise<T> {
  if (folderExportRunning) throw new Error('A folder export is already running')
  folderExportRunning = true
  try {
    assertLibraryMergeMutationAllowed()
    return await action()
  } finally {
    folderExportRunning = false
  }
}

export function registerExportHandlers() {
  ipcMain.handle('exportSongFingerprint', async (_e, folderPath) => {
    assertLibraryMergeMutationAllowed()
    const mode = resolveFingerprintMode(store.settingConfig?.fingerprintMode)
    const fileName = `songFingerprint${getCurrentTimeYYYYMMDDHHMMSSSSS()}-${mode}.json`
    return exportSnapshot(folderPath, fileName, mode)
  })

  ipcMain.handle('importSongFingerprint', async (_e, filePath: string) => {
    assertLibraryMergeMutationAllowed()
    try {
      return await importFromJsonFile(
        filePath,
        resolveFingerprintMode(store.settingConfig?.fingerprintMode),
        assertLibraryMergeMutationAllowed
      )
    } catch (error) {
      if (error instanceof SyntaxError) return 'error'
      throw error
    }
  })

  ipcMain.handle(
    'exportSongListToDir',
    async (_e, folderPathVal, deleteSongsAfterExport, dirPath: string) =>
      await withExclusiveFolderExport(async () => {
        const folder = await readFolderExportDestination(folderPathVal)
        const { absPath: scanPath } = resolveLibraryPath(dirPath)
        const files = await collectFilesWithExtensions(scanPath, store.settingConfig.audioExt, {
          throwOnError: true
        })
        if (!files.length) return newFolderExportSummary()

        const target = await createFolderForPlaylistExport(folder, path.basename(scanPath))
        return await runFolderExport(
          files.map((sourcePath) => ({
            sourcePath,
            targetPath: path.join(target, path.basename(sourcePath))
          })),
          {
            deleteSource: deleteSongsAfterExport === true,
            originalPlaylistPath: normalizeRendererPlaylistPath(dirPath),
            context: 'exportSongList'
          }
        )
      })
  )

  ipcMain.handle(
    'exportSongsToDir',
    async (_e, folderPathVal, deleteSongsAfterExport, songs, options?: FolderExportOptions) =>
      await withExclusiveFolderExport(async () => {
        const folder = await readFolderExportDestination(folderPathVal)
        const items: ExportSongInput[] = Array.isArray(songs) ? songs : []
        const fileNameStyle = options?.fileNameStyle === 'setOrder' ? 'setOrder' : 'original'
        const generateM3u8 = options?.generateM3u8 === true
        const caseInsensitive = generateM3u8 || process.platform === 'win32'
        const usedKeys =
          fileNameStyle === 'setOrder' || generateM3u8
            ? await listExistingFileNameKeys(folder, caseInsensitive)
            : new Set<string>()
        const validItems = items.filter(
          (item): item is ExportSongInput & { filePath: string } =>
            typeof item?.filePath === 'string' &&
            path.isAbsolute(item.filePath) &&
            Boolean(path.basename(item.filePath))
        )
        const prepared = validItems.map((item, index) => {
          let fileName = resolveExportFileName(
            item,
            item.filePath,
            index + 1,
            validItems.length,
            fileNameStyle,
            usedKeys,
            caseInsensitive
          )
          if (generateM3u8 && fileNameStyle === 'original') {
            fileName = allocateUniqueFileName(fileName, usedKeys, { caseInsensitive })
          }
          return {
            sourcePath: item.filePath,
            targetPath: path.join(folder, fileName),
            setItemId: normalizeNonEmptyString(item.setItemId)
          }
        })
        const summary = await runFolderExport(prepared, {
          deleteSource: deleteSongsAfterExport === true,
          skipped: items.length - validItems.length,
          context: 'exportSongs'
        })
        if (generateM3u8 && !summary.failed && !summary.skipped && summary.exportedPaths.length) {
          try {
            await writeSetFolderPlaylists(folder, summary.exportedPaths)
          } catch (error) {
            log.error('[exportSongsToDir] 歌单文件写入失败', error)
            summary.playlistWriteFailed = true
          }
        }
        return summary
      })
  )

  ipcMain.handle('moveSongsToDir', async (_e, srcs, dest, options: MoveSongsToDirOptions = {}) => {
    const importStartedAt = Date.now()
    assertLibraryMergeMutationAllowed()
    const isMove = options?.mode !== 'copy'
    const normalizeRelativePath = (value: string) => value.replace(/\\/g, '/')
    const target = resolveLibraryPath(dest)
    const targetDir = normalizeRelativePath(target.mappedPath)
    const curatedRoot = normalizeRelativePath(
      path.join('library', getCoreFsDirName('CuratedLibrary'))
    )
    const isCuratedTarget = targetDir === curatedRoot || targetDir.startsWith(`${curatedRoot}/`)
    const targetListRoot = target.absPath
    const screening =
      isMove &&
      isCuratedTarget &&
      options.returnSummary &&
      options.captureScreeningUndo === true &&
      Array.isArray(srcs) &&
      srcs.length === 1
        ? await captureScreeningUndo(srcs[0], options.screeningTrackNumber)
        : undefined
    const tasks: Array<() => Promise<string>> = []
    const taskSourcePaths: string[] = []
    for (const src of srcs) {
      const filename = path.basename(String(src || ''))
      if (filename) {
        const targetPath = resolveLibraryChildPath(target.absPath, filename)
        taskSourcePaths.push(String(src))
        tasks.push(async () => {
          const movedPath = await moveOrCopyItemWithCheckIsExist(src, targetPath, isMove)
          if (isMove) {
            try {
              remapKeyAnalysisTrackedPath(src, movedPath)
              replaceMixtapeFilePath(src, movedPath)
              updateSetItemFilePathReferences(src, movedPath)
            } catch (error) {
              log.error('[moveSongsToDir] 移动后引用重映射失败', { src, movedPath, error })
            }
          }
          try {
            const fromRoot = await findSongListRoot(path.dirname(src))
            const toRoot = await findSongListRoot(path.dirname(movedPath))
            await transferTrackCaches({
              fromRoot,
              toRoot,
              fromPath: src,
              toPath: movedPath,
              mode: isMove ? 'move' : 'copy'
            })
          } catch (error) {
            log.error('[moveSongsToDir] 分析结果迁移失败', { src, movedPath, error })
          }
          if (isMove) {
            if (isInRecycleBinAbsPath(src)) {
              const rel = toLibraryRelativePath(src)
              if (rel) deleteRecycleBinRecord(rel)
            }
          }
          return movedPath
        })
      }
    }
    const batchId = `${isMove ? 'moveSongs' : 'copySongs'}_${Date.now()}`
    if (mainWindow.instance) {
      mainWindow.instance.webContents.send('progressSet', {
        id: batchId,
        titleKey: isMove ? 'tracks.movingTracks' : 'tracks.copyingTracks',
        now: 0,
        total: tasks.length,
        isInitial: true
      })
    }
    const { success, failed, hasENOSPC, skipped, results } = await runWithConcurrency(tasks, {
      concurrency: 16,
      onProgress: (done, total) => {
        if (mainWindow.instance) {
          mainWindow.instance.webContents.send('progressSet', {
            id: batchId,
            titleKey: isMove ? 'tracks.movingTracks' : 'tracks.copyingTracks',
            now: done,
            total
          })
        }
      },
      stopOnENOSPC: true,
      onInterrupted: async (payload) =>
        waitForUserDecision(
          mainWindow.instance ?? null,
          batchId,
          isMove ? 'moveSongs' : 'copySongs',
          payload
        )
    })
    for (const item of results) {
      if (item instanceof Error) {
        log.error(isMove ? '[moveSongsToDir] 任务失败' : '[copySongsToDir] 任务失败', item)
      }
    }
    if (hasENOSPC && mainWindow.instance) {
      mainWindow.instance.webContents.send('file-batch-summary', {
        context: isMove ? 'moveSongs' : 'copySongs',
        total: tasks.length,
        success,
        failed,
        hasENOSPC,
        skipped,
        errorSamples: results
          .map((r, i) => toErrorSample(r, i))
          .filter(Boolean)
          .slice(0, 3)
      })
    }
    if (mainWindow.instance) {
      mainWindow.instance.webContents.send('progressSet', {
        id: batchId,
        titleKey: isMove ? 'tracks.movingTracks' : 'tracks.copyingTracks',
        now: tasks.length,
        total: tasks.length
      })
    }
    const movedEntries = results.flatMap((item, index) => {
      const sourcePath = taskSourcePaths[index]
      if (typeof item !== 'string' || !sourcePath) return []
      return [{ sourcePath, targetPath: item }]
    })
    const movedPaths = movedEntries.map((item) => item.targetPath)
    if (isMove) {
      for (const entry of movedEntries) {
        remapTrackVersionFile(entry.sourcePath, entry.targetPath)
        try {
          notifyCuratedFilePathChanged(entry.sourcePath, entry.targetPath)
        } catch {}
      }
      broadcastSongCartPathsMoved({
        entries: movedEntries.map((entry) => ({ from: entry.sourcePath, to: entry.targetPath })),
        targetDirPath: String(dest || '')
      })
    }
    if (movedPaths.length > 0 && isSupportedPlaylistTrackNumberListRoot(targetListRoot)) {
      await appendSongListTrackNumbers({
        listRoot: targetListRoot,
        appendedFilePaths: movedPaths
      })
    }
    await stampPlaylistSongsAddedAt({
      listRoot: targetListRoot,
      filePaths: movedPaths,
      importStartedAt
    })
    if (isMove) {
      const sourceRoots = new Set<string>()
      for (const src of srcs) {
        const sourceRoot = await findSongListRoot(path.dirname(String(src || '').trim()))
        if (!sourceRoot || !isSupportedPlaylistTrackNumberListRoot(sourceRoot)) continue
        if (
          normalizeFilePathForComparison(path.resolve(sourceRoot), process.platform === 'win32') ===
          normalizeFilePathForComparison(path.resolve(targetListRoot), process.platform === 'win32')
        ) {
          continue
        }
        sourceRoots.add(sourceRoot)
      }
      for (const sourceRoot of sourceRoots) {
        await compactSongListTrackNumbers(sourceRoot)
      }
    }
    if (movedPaths.length > 0) {
      invalidatePlaylistViewSnapshotsByPaths(
        isMove ? [...movedEntries.map((entry) => entry.sourcePath), ...movedPaths] : movedPaths
      )
      markGlobalSongSearchDirty(isMove ? 'moveSongsToDir' : 'copySongsToDir')
    }
    scheduleCuratedLibrarySyncIfUnderCurated([target.absPath, ...taskSourcePaths, ...movedPaths])
    if (failed > 0 && !options.returnSummary) {
      throw new Error(isMove ? 'moveSongsToDir failed' : 'copySongsToDir failed')
    }
    if (isCuratedTarget) {
      const curatedArtistTracks: Array<{
        artistName?: string
        targetPath?: string
      }> = []
      for (let index = 0; index < movedPaths.length; index += 1) {
        const result = movedPaths[index]
        const movedPath = String(result || '').trim()
        if (!movedPath) continue
        const artistHint = String(options?.curatedArtistNames?.[index] || '').trim()
        curatedArtistTracks.push({
          artistName: artistHint || undefined,
          targetPath: movedPath
        })
      }
      // 记录精选表演者是附加能力，不能卡住主移动流程和前端列表刷新。
      // 这里同时带上目标路径，后续会尝试补算原始指纹；若补算失败，再退回 UI 传来的 artist hint。
      void rememberCuratedArtistsForAddedTracks({
        tracks: curatedArtistTracks
      }).catch((error) => {
        log.error('[curatedArtists] remember after move failed', error)
      })
    }
    if (options.returnSummary) {
      const token = await rememberScreeningUndo(screening, movedEntries[0]?.targetPath)
      return { movedEntries, failed, ...(token ? { screeningUndoToken: token } : {}) }
    }
    return movedPaths
  })
}
