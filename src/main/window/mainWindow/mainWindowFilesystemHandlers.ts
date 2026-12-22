import { libraryAudioFileExtensions } from '../../../shared/audioFormats'
import { libraryNodeNameError } from '../../../shared/libraryNodeName'
import { ipcMain, shell, type BrowserWindow } from 'electron'
import { NODE_UUID_MARKER_FILE } from '../../libraryTreeDbHelpers'
import { lstat } from 'node:fs/promises'
import path = require('path')
import fs = require('fs-extra')
import store from '../../store'
import { log } from '../../log'
import {
  collectFilesWithExtensions,
  resolveLibraryPath,
  resolveLibraryChildPath,
  getCoreFsDirName,
  runWithConcurrency,
  waitForUserDecision
} from '../../utils'
import { transferTrackCaches } from '../../services/cacheMaintenance'
import { scheduleCuratedLibrarySyncIfUnderCurated } from '../../cloudSyncScheduler'
import { notifyCuratedDirectoryPathChanged } from '../../curatedLibrarySync/identityDb'
import { getNodeAbsPath } from '../../curatedLibrarySync/paths'
import { rememberCuratedLibraryNodeDeletion } from '../../curatedLibrarySync/pendingDeletedNodes'
import {
  cleanupMixtapeWaveformCache,
  cleanupOrphanedMixtapeVaultFiles
} from '../../services/mixtapeWaveformMaintenance'
import { deletePlaylistViewSnapshotsUnderRoot, renameCacheRoot } from '../../libraryCacheDb'
import type { FileSystemOperation, FileSystemOperationDetail } from '@shared/fileSystemOperation'
import {
  findLibraryNodeByPath,
  insertLibraryNode,
  loadLibraryNodes,
  moveLibraryNode,
  removeLibraryNode,
  removeLibraryNodesByParentUuid,
  updateLibraryNodeName,
  updateLibraryNodeOrder,
  type LibraryNodeType,
  type LibraryNodeRow
} from '../../libraryTreeDb'
import {
  moveFileToRecycleBin,
  normalizeRendererPlaylistPath,
  permanentlyDeleteFile,
  type RecycleBinMoveResult
} from '../../recycleBinService'
import { listMixtapeFilePathsByPlaylist, replaceMixtapeFilePath } from '../../mixtapeDb'
import { listMixtapeStudioSampleAssets } from '../../services/mixtapeStudioSampleAssets'
import { updateSetItemFilePathReferences } from '../../setListDb'
import { remapTrackVersionFile } from '../../services/trackVersions'
import { replaceMixtapeStemAssetFilePath } from '../../mixtapeStemDb'
import { getLibraryRootAbs } from '../../services/libraryStemAssetStorage'
import { isMixtapeWindowOpenByPlaylistId } from '../mixtapeWindow'
import {
  compactSongListTrackNumbers,
  compactSongListTrackNumbersByFilePaths,
  isSupportedPlaylistTrackNumberListRoot
} from '../../services/playlistTrackNumbers'
import { markGlobalSongSearchDirty } from '../../services/globalSongSearch'
import {
  protectSetReferencedFilesForDeletion,
  removeSetItemsByPlaylistWithCustodyCleanup
} from '../../ipc/setListHandlers'
import { assertLibraryMergeMutationAllowed } from '../../services/libraryMerge/runtime'
import { emptyRecycleBin } from '../../services/recycleBinEmptyTask'
import { beginLibraryTreeWatcherBulkOperation } from '../../libraryTreeWatcher'

const MIXTAPE_WINDOW_OPEN_ERROR_CODE = 'MIXTAPE_WINDOW_OPEN'
const FILE_BATCH_CONCURRENCY = 8
const FILE_BATCH_YIELD_EVERY = 8

const normalizeLibraryNodeType = (value: unknown): LibraryNodeType => {
  switch (value) {
    case 'root':
    case 'library':
    case 'dir':
    case 'songList':
    case 'mixtapeList':
    case 'setList':
      return value
    default:
      return 'dir'
  }
}

const isRecycleBinMoveResult = (value: unknown): value is RecycleBinMoveResult =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  typeof Reflect.get(value, 'status') === 'string' &&
  typeof Reflect.get(value, 'srcPath') === 'string'

export function registerMainWindowFilesystemHandlers(getWindow: () => BrowserWindow | null) {
  const sendProgress = (payload: Record<string, unknown>) => {
    const window = getWindow()
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return
    window.webContents.send('progressSet', payload)
  }

  const createProgressId = (prefix: string) =>
    `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`

  const finalizeMixtapePlaylistRemoval = async (filePaths: string[]) => {
    if (!filePaths.length) return
    await cleanupMixtapeWaveformCache(filePaths)
    await cleanupOrphanedMixtapeVaultFiles(filePaths)
  }

  const collectDeletionPlaylists = (rootUuid: string, excluded?: Set<string>) => {
    const result = { setList: [] as string[], mixtapeList: [] as string[] }
    if (!rootUuid) return result
    const nodes = loadLibraryNodes() || []
    const byUuid = new Map(nodes.map((node) => [node.uuid, node]))
    const childrenByParent = new Map<string, LibraryNodeRow[]>()
    for (const node of nodes) {
      if (!node.parentUuid) continue
      const list = childrenByParent.get(node.parentUuid)
      if (list) {
        list.push(node)
      } else {
        childrenByParent.set(node.parentUuid, [node])
      }
    }
    const queue = [rootUuid]
    for (let i = 0; i < queue.length; i += 1) {
      const uuid = queue[i]
      if (excluded?.has(uuid)) continue
      const node = byUuid.get(uuid)
      if (node?.nodeType === 'setList' || node?.nodeType === 'mixtapeList')
        result[node.nodeType].push(uuid)
      const children = childrenByParent.get(uuid) || []
      for (const child of children) {
        queue.push(child.uuid)
      }
    }
    return result
  }

  const clearSetMappingsForPlaylists = async (playlistUuids: string[]) => {
    // 必须在 removeLibraryNode 前执行；级联删除 set_items 后就无法定位托管孤儿文件。
    for (const uuid of playlistUuids) {
      await removeSetItemsByPlaylistWithCustodyCleanup(uuid)
    }
  }

  ipcMain.on('openFileExplorer', (_e, targetPath) => {
    try {
      const target = resolveLibraryPath(String(targetPath || ''))
      void shell.openPath(target.absPath)
    } catch (error) {
      log.error('openFileExplorer failed:', error)
    }
  })

  ipcMain.on('open-current-library-root-in-explorer', () => {
    const libraryRoot = String(store.databaseDir || '')
    if (!libraryRoot) {
      log.error(
        'open-current-library-root-in-explorer failed: library database root is not configured'
      )
      return
    }
    void shell.openPath(libraryRoot)
  })

  ipcMain.on('show-item-in-folder', (_e, filePath: string) => {
    shell.showItemInFolder(filePath)
  })

  ipcMain.handle('emptyDir', async (_e, targetPath: string) => {
    assertLibraryMergeMutationAllowed()
    const progressId = createProgressId('playlist_empty')
    sendProgress({
      id: progressId,
      titleKey: 'library.deleteProgressScanning',
      now: 0,
      total: 0,
      isInitial: true,
      noProgress: true
    })

    try {
      const { absPath } = resolveLibraryPath(targetPath)
      const audioExts = libraryAudioFileExtensions(store.settingConfig.audioExt)
      const songFileUrls = await scanPlaylistForRemoval(absPath, audioExts)
      if (!songFileUrls) throw new Error(`Playlist folder missing: ${absPath}`)
      const originalPlaylistPath = normalizeRendererPlaylistPath(targetPath)
      const compactTrackNumbersIfSupported = async () => {
        if (!isSupportedPlaylistTrackNumberListRoot(absPath)) return
        await compactSongListTrackNumbers(absPath)
        markGlobalSongSearchDirty('emptyDir')
      }

      if (songFileUrls.length === 0) {
        await removeNonAudioEntries(absPath, audioExts)
        await compactTrackNumbersIfSupported()
        scheduleCuratedLibrarySyncIfUnderCurated([absPath])
        sendProgress({
          id: progressId,
          titleKey: 'library.deleteProgressFinished',
          now: 1,
          total: 1
        })
        return { total: 0, success: 0, failed: 0, skipped: 0, hasENOSPC: false }
      }
      const setProtection = await protectSetReferencedFilesForDeletion(songFileUrls)
      const protectedMovedPaths = setProtection.protectedFiles
        .filter((protectedFile) => protectedFile.success)
        .map((protectedFile) => protectedFile.filePath)
      const protectedFailedCount = setProtection.protectedFiles.filter(
        (protectedFile) => !protectedFile.success
      ).length
      const protectedHandledCount = setProtection.protectedFiles.length
      const tasks: Array<() => Promise<RecycleBinMoveResult>> = setProtection.unprotectedFiles.map(
        (srcPath) => {
          return async () => {
            const result = await moveFileToRecycleBin(srcPath, {
              originalPlaylistPath
            })
            if (result.status === 'failed') {
              throw new Error(result.error || 'move to recycle bin failed')
            }
            return result
          }
        }
      )
      const batchId = `emptyDir_${Date.now()}`
      sendProgress({
        id: progressId,
        titleKey: 'library.deleteProgressRemoving',
        now: protectedHandledCount,
        total: songFileUrls.length,
        noProgress: false
      })
      const { success, failed, hasENOSPC, skipped, results } = await runWithConcurrency(tasks, {
        concurrency: FILE_BATCH_CONCURRENCY,
        stopOnENOSPC: true,
        yieldEvery: FILE_BATCH_YIELD_EVERY,
        onProgress: (done: number, total: number) => {
          sendProgress({
            id: progressId,
            titleKey: 'library.deleteProgressRemoving',
            now: protectedHandledCount + done,
            total: protectedHandledCount + total,
            noProgress: false
          })
        },
        onInterrupted: async (payload) =>
          waitForUserDecision(getWindow(), batchId, 'emptyDir', payload)
      })
      if (!failed && !skipped && !protectedFailedCount)
        await removeNonAudioEntries(absPath, audioExts)
      await compactTrackNumbersIfSupported()
      scheduleCuratedLibrarySyncIfUnderCurated([absPath, ...protectedMovedPaths])
      const totalSuccess = success + protectedMovedPaths.length
      const totalFailed = failed + protectedFailedCount
      const targetWindow = getWindow()
      if (targetWindow && hasENOSPC) {
        targetWindow.webContents.send('file-batch-summary', {
          context: 'emptyDir',
          total: songFileUrls.length,
          success: totalSuccess,
          failed: totalFailed,
          hasENOSPC,
          skipped,
          errorSamples: []
        })
      }
      sendProgress({
        id: progressId,
        titleKey:
          totalFailed === 0 && skipped === 0
            ? 'library.deleteProgressFinished'
            : 'library.deleteProgressFailed',
        now: 1,
        total: 1
      })
      return {
        removedFilePaths: [
          ...protectedMovedPaths,
          ...results.flatMap((result) => (result instanceof Error ? [] : [result.srcPath]))
        ],
        total: songFileUrls.length,
        success: totalSuccess,
        failed: totalFailed,
        skipped,
        hasENOSPC
      }
    } catch (error) {
      sendProgress({
        id: progressId,
        titleKey: 'library.deleteProgressFailed',
        now: 1,
        total: 1
      })
      throw error
    }
  })

  ipcMain.handle('emptyRecycleBin', () => emptyRecycleBin(sendProgress))

  ipcMain.handle('operateFileSystemChange', async (_e, operateArray: FileSystemOperation[]) => {
    assertLibraryMergeMutationAllowed()
    const results: FileSystemOperationDetail[] = []
    let releaseLibraryTreeWatcherBulk: (() => void) | null = null
    for (const item of operateArray) {
      if (item.type !== 'create' && item.type !== 'rename') continue
      const target = item.type === 'create' ? item.path : item.newPath
      const name =
        target === undefined
          ? item.newName
          : target.split(process.platform === 'win32' ? /[\\/]/ : '/').pop()
      const error = libraryNodeNameError(name ?? '', process.platform)
      if (error) return { success: false, error, details: results }
    }
    const deleteProgressItems = operateArray.filter((item) => item.type === 'delete')
    const deleteProgressBatch =
      deleteProgressItems.length > 1
        ? {
            id: createProgressId('library_delete_batch'),
            total: deleteProgressItems.length,
            completed: 0,
            failed: false,
            started: false,
            finalized: false
          }
        : null
    const sendDeleteProgress = (
      progressId: string,
      payload: {
        titleKey: string
        now: number
        total: number
        isInitial?: boolean
        noProgress?: boolean
      }
    ) => {
      if (!deleteProgressBatch) {
        sendProgress({ id: progressId, ...payload })
        return
      }
      if (
        payload.titleKey === 'library.deleteProgressFinished' ||
        payload.titleKey === 'library.deleteProgressFailed'
      ) {
        return
      }
      deleteProgressBatch.started = true
      sendProgress({
        id: deleteProgressBatch.id,
        titleKey: payload.titleKey,
        now: deleteProgressBatch.completed,
        total: deleteProgressBatch.total,
        isInitial: !!payload.isInitial && deleteProgressBatch.completed === 0,
        noProgress: false
      })
    }
    const completeDeleteProgressItem = (operationStatus: string) => {
      if (!deleteProgressBatch) return
      deleteProgressBatch.completed = Math.min(
        deleteProgressBatch.total,
        deleteProgressBatch.completed + 1
      )
      if (operationStatus.includes('failed')) {
        deleteProgressBatch.failed = true
      }
      const isDone = deleteProgressBatch.completed >= deleteProgressBatch.total
      sendProgress({
        id: deleteProgressBatch.id,
        titleKey: isDone
          ? deleteProgressBatch.failed
            ? 'library.deleteProgressFailed'
            : 'library.deleteProgressFinished'
          : 'library.deleteProgressRemoving',
        now: deleteProgressBatch.completed,
        total: deleteProgressBatch.total,
        noProgress: false
      })
      if (isDone) {
        deleteProgressBatch.finalized = true
      }
    }
    const failDeleteProgressBatch = () => {
      if (!deleteProgressBatch?.started || deleteProgressBatch.finalized) return
      deleteProgressBatch.finalized = true
      sendProgress({
        id: deleteProgressBatch.id,
        titleKey: 'library.deleteProgressFailed',
        now: deleteProgressBatch.completed,
        total: deleteProgressBatch.total,
        noProgress: false
      })
    }
    const nameConflict = (name: string) => {
      failDeleteProgressBatch()
      return { success: false, errorCode: 'LIBRARY_NAME_EXISTS', name, details: results }
    }
    const precedingMoves: FileSystemOperation[] = []
    for (const item of operateArray) {
      if (item.type === 'move') precedingMoves.push(item)
      if (item.type !== 'delete' && item.type !== 'permanentlyDelete') continue
      const movedOutside = new Set<string>()
      for (const move of precedingMoves) {
        if (!move.newPath) continue
        if (!move.newPath.startsWith(item.path + '/')) movedOutside.add(move.uuid)
      }
      const playlists = collectDeletionPlaylists(item.uuid, movedOutside)
      const blockedPlaylistId = (
        item.nodeType === 'mixtapeList' ? [item.uuid] : playlists.mixtapeList
      ).find(isMixtapeWindowOpenByPlaylistId)
      if (!blockedPlaylistId) continue
      return {
        success: false,
        errorCode: MIXTAPE_WINDOW_OPEN_ERROR_CODE,
        error: 'mixtape window is open',
        blockedPlaylistId,
        details: results
      }
    }
    if (operateArray.some((item) => item.type === 'delete' || item.type === 'permanentlyDelete')) {
      releaseLibraryTreeWatcherBulk = beginLibraryTreeWatcherBulkOperation()
    }
    try {
      for (const item of operateArray) {
        let operationStatus = 'processed'
        if (item.type === 'create') {
          const { mappedPath, absPath: createPath } = resolveLibraryPath(item.path)
          const parentNode = findLibraryNodeByPath(path.dirname(mappedPath))
          if (!parentNode) throw new Error('目标父目录不存在')
          const nodeType = normalizeLibraryNodeType(item.nodeType)
          const existing = findLibraryNodeByPath(mappedPath)
          const name = path.basename(mappedPath)
          if (existing && (existing.uuid !== item.uuid || existing.nodeType !== nodeType)) {
            return nameConflict(name)
          }
          await fs.ensureDir(path.dirname(createPath))
          try {
            await fs.mkdir(createPath)
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
            if (!existing || !(await lstat(createPath)).isDirectory()) return nameConflict(name)
          }
          insertLibraryNode({
            uuid: item.uuid,
            parentUuid: parentNode.uuid,
            dirName: name,
            nodeType,
            order: item.order,
            initializeMixtapeStudio: nodeType === 'mixtapeList'
          })
          const persisted = findLibraryNodeByPath(mappedPath)
          if (persisted?.uuid !== item.uuid || persisted.nodeType !== nodeType) {
            throw new Error('无法保存目标曲库目录')
          }
          operationStatus = 'created'
        } else if (item.type === 'reorder') {
          updateLibraryNodeOrder(item.uuid, item.order ?? null)
          operationStatus = 'reordered'
          let reorderAbs = ''
          try {
            if (item.path) reorderAbs = resolveLibraryPath(item.path).absPath
          } catch {}
          scheduleCuratedLibrarySyncIfUnderCurated([reorderAbs, getNodeAbsPath(item.uuid)])
        } else if (item.type === 'rename') {
          const oldTarget = resolveLibraryPath(item.path)
          const newTarget = item.newPath
            ? resolveLibraryPath(item.newPath)
            : {
                mappedPath: path.join(path.dirname(oldTarget.mappedPath), item.newName || ''),
                absPath: resolveLibraryChildPath(
                  path.dirname(oldTarget.absPath),
                  item.newName || ''
                )
              }
          const mappedNewPath = newTarget.mappedPath
          const oldFullPath = oldTarget.absPath
          const newFullPath = newTarget.absPath
          if (await fs.pathExists(oldFullPath)) {
            const existing = findLibraryNodeByPath(mappedNewPath)
            const name = path.basename(mappedNewPath)
            if (existing && existing.uuid !== item.uuid) return nameConflict(name)
            const target = await lstat(newFullPath, { bigint: true }).catch((error) => {
              if (error.code === 'ENOENT') return null
              throw error
            })
            if (target) {
              const source = await lstat(oldFullPath, { bigint: true })
              if (source.dev !== target.dev || source.ino !== target.ino) return nameConflict(name)
            }
            await fs.rename(oldFullPath, newFullPath)
            updateLibraryNodeName(item.uuid, path.basename(mappedNewPath))
            await transferCachesAfterDirChange({
              nodeType: item.nodeType,
              oldFullPath,
              newFullPath
            })
            notifyCuratedDirectoryPathChanged(oldFullPath, newFullPath)
            results.push({
              uuid: item.uuid,
              status: 'renamed',
              renamedDirectory: { oldPath: oldFullPath, newPath: newFullPath }
            })
            continue
          } else {
            operationStatus = 'rename_failed_source_not_found'
          }
        } else if (item.type === 'delete') {
          const progressId =
            deleteProgressBatch?.id || createProgressId(`library_delete_${item.uuid}`)
          const { setList: setListUuidsToClear, mixtapeList } = collectDeletionPlaylists(item.uuid)
          sendDeleteProgress(progressId, {
            titleKey: 'library.deleteProgressScanning',
            now: 0,
            total: 0,
            isInitial: true,
            noProgress: true
          })
          const mixtapeFilePaths = mixtapeList.flatMap((id) => [
            ...listMixtapeFilePathsByPlaylist(id),
            ...listMixtapeStudioSampleAssets(id)
          ])
          const { absPath: dirPath } = resolveLibraryPath(item.path)
          // 删除会持续搬运大量音频；快照若还活着，后台核对可能把中间态推回界面。
          // 快照是可丢弃的读缓存，即使后续删除失败也只会在下次打开时重建。
          deletePlaylistViewSnapshotsUnderRoot(dirPath)
          const audioExts = libraryAudioFileExtensions(store.settingConfig.audioExt)
          const audioFiles = await scanPlaylistForRemoval(dirPath, audioExts)
          if (!audioFiles?.length) {
            if (audioFiles) await removeNonAudioEntries(dirPath, audioExts, false)
            rememberCuratedLibraryNodeDeletion(item.uuid, dirPath)
            await clearSetMappingsForPlaylists(setListUuidsToClear)
            removeLibraryNode(item.uuid)
            operationStatus = 'removed'
            await finalizeMixtapePlaylistRemoval(mixtapeFilePaths)
            sendDeleteProgress(progressId, {
              titleKey: 'library.deleteProgressFinished',
              now: 1,
              total: 1
            })
          } else {
            try {
              const setProtection = await protectSetReferencedFilesForDeletion(audioFiles)
              const protectedMovedPaths = setProtection.protectedFiles
                .filter((protectedFile) => protectedFile.success)
                .map((protectedFile) => protectedFile.filePath)
              const protectedFailedCount = setProtection.protectedFiles.filter(
                (protectedFile) => !protectedFile.success
              ).length
              const protectedHandledCount = setProtection.protectedFiles.length
              const tasks: Array<() => Promise<RecycleBinMoveResult>> =
                setProtection.unprotectedFiles.map((srcPath) => async () => {
                  const result = await moveFileToRecycleBin(srcPath)
                  if (result.status === 'failed') {
                    throw new Error(result.error || 'move to recycle bin failed')
                  }
                  return result
                })
              sendDeleteProgress(progressId, {
                titleKey: 'library.deleteProgressRemoving',
                now: protectedHandledCount,
                total: audioFiles.length,
                noProgress: false
              })
              const batchId = `recycleMove_${Date.now()}`
              const { success, failed, hasENOSPC, skipped, results } = await runWithConcurrency(
                tasks,
                {
                  concurrency: FILE_BATCH_CONCURRENCY,
                  stopOnENOSPC: true,
                  yieldEvery: FILE_BATCH_YIELD_EVERY,
                  onProgress: (done: number, total: number) => {
                    sendDeleteProgress(progressId, {
                      titleKey: 'library.deleteProgressRemoving',
                      now: protectedHandledCount + done,
                      total: protectedHandledCount + total,
                      noProgress: false
                    })
                  },
                  onInterrupted: async (payload) =>
                    waitForUserDecision(getWindow(), batchId, 'recycleMove', payload)
                }
              )
              const movedPaths = results
                .filter(
                  (result): result is RecycleBinMoveResult =>
                    !(result instanceof Error) && isRecycleBinMoveResult(result)
                )
                .map((result) => result.srcPath)
                .concat(protectedMovedPaths)
              const allAudioMoved =
                failed === 0 &&
                skipped === 0 &&
                success === tasks.length &&
                protectedFailedCount === 0
              if (allAudioMoved) {
                await removeNonAudioEntries(dirPath, audioExts, false)
                rememberCuratedLibraryNodeDeletion(item.uuid, dirPath)
                await clearSetMappingsForPlaylists(setListUuidsToClear)
                removeLibraryNode(item.uuid)
                await finalizeMixtapePlaylistRemoval(mixtapeFilePaths)
              } else if (movedPaths.length > 0) {
                const compactResult = await compactSongListTrackNumbersByFilePaths(movedPaths)
                if (compactResult.roots > 0) {
                  markGlobalSongSearchDirty('library-delete-partial')
                }
              }
              operationStatus = allAudioMoved ? 'recycled' : 'recycle_failed'
              sendDeleteProgress(progressId, {
                titleKey: allAudioMoved
                  ? 'library.deleteProgressFinished'
                  : 'library.deleteProgressFailed',
                now: 1,
                total: 1
              })
              if (hasENOSPC && getWindow()) {
                getWindow()?.webContents.send('file-batch-summary', {
                  context: 'recycleMove',
                  total: audioFiles.length,
                  success: success + protectedMovedPaths.length,
                  failed: failed + protectedFailedCount,
                  hasENOSPC,
                  skipped,
                  errorSamples: []
                })
              }
            } catch (moveError) {
              sendDeleteProgress(progressId, {
                titleKey: 'library.deleteProgressFailed',
                now: 1,
                total: 1
              })
              log.error(`Error moving ${item.path} to recycle bin:`, moveError)
              operationStatus = 'recycle_failed'
            }
          }
          completeDeleteProgressItem(operationStatus)
        } else if (item.type === 'permanentlyDelete') {
          const { setList: setListUuidsToClear, mixtapeList } = collectDeletionPlaylists(item.uuid)
          const mixtapeFilePaths = mixtapeList.flatMap((id) => [
            ...listMixtapeFilePathsByPlaylist(id),
            ...listMixtapeStudioSampleAssets(id)
          ])
          const { absPath } = resolveLibraryPath(item.path)
          deletePlaylistViewSnapshotsUnderRoot(absPath)
          const audioFiles = await scanPlaylistForRemoval(
            absPath,
            libraryAudioFileExtensions(store.settingConfig.audioExt)
          )
          const setProtection = await protectSetReferencedFilesForDeletion(audioFiles ?? [])
          const protectedFailedCount = setProtection.protectedFiles.filter(
            (protectedFile) => !protectedFile.success
          ).length
          if (protectedFailedCount > 0) {
            operationStatus = 'permanent_delete_failed'
          } else {
            if (audioFiles) await fs.remove(absPath)
            rememberCuratedLibraryNodeDeletion(item.uuid, absPath)
            await clearSetMappingsForPlaylists(setListUuidsToClear)
            removeLibraryNode(item.uuid)
            operationStatus = 'permanently_deleted'
            await finalizeMixtapePlaylistRemoval(mixtapeFilePaths)
          }
        } else if (item.type === 'move') {
          const oldTarget = resolveLibraryPath(item.path)
          const newTarget = resolveLibraryPath(item.newPath as string)
          const srcFullPath = oldTarget.absPath
          const destFullPath = newTarget.absPath
          if (await fs.pathExists(srcFullPath)) {
            const parentNode = findLibraryNodeByPath(path.dirname(newTarget.mappedPath))
            if (!parentNode) throw new Error('目标父目录不存在')
            const name = path.basename(newTarget.mappedPath)
            const existing = findLibraryNodeByPath(newTarget.mappedPath)
            if (existing && existing.uuid !== item.uuid) return nameConflict(name)
            const occupied = await lstat(destFullPath).catch((error) => {
              if (error.code === 'ENOENT') return null
              throw error
            })
            if (occupied) return nameConflict(name)
            await fs.move(srcFullPath, destFullPath, { overwrite: false })
            if (!moveLibraryNode(item.uuid, parentNode.uuid, name)) {
              throw new Error('无法保存移动后的曲库目录')
            }
            if (item.order !== undefined) {
              updateLibraryNodeOrder(item.uuid, item.order)
            }
            await transferCachesAfterDirChange({
              nodeType: item.nodeType,
              oldFullPath: srcFullPath,
              newFullPath: destFullPath
            })
            notifyCuratedDirectoryPathChanged(srcFullPath, destFullPath)
            operationStatus = 'moved'
          } else {
            failDeleteProgressBatch()
            results.push({ uuid: item.uuid, status: 'move_failed_source_not_found' })
            return { success: false, error: 'move source not found', details: results }
          }
        }
        results.push({ uuid: item.uuid, status: operationStatus })
      }
      scheduleCuratedLibrarySyncIfUnderCurated(
        operateArray.flatMap((item) => {
          const paths: string[] = []
          const remember = (rendererPath?: string) => {
            const raw = String(rendererPath || '').trim()
            if (!raw) return
            try {
              paths.push(resolveLibraryPath(raw).absPath)
            } catch {}
          }
          remember(item.path)
          remember(item.newPath)
          const nodeAbs = getNodeAbsPath(item.uuid)
          if (nodeAbs) paths.push(nodeAbs)
          return paths
        })
      )
      const failedDetails = results.filter((item) => item.status.includes('failed'))
      if (failedDetails.length > 0) {
        return {
          success: false,
          error: 'one or more filesystem operations failed',
          details: results
        }
      }
      return { success: true, details: results }
    } catch (error) {
      failDeleteProgressBatch()
      log.error('operateFileSystemChange error:', error)
      return { success: false, error: (error as Error).message, details: results }
    } finally {
      releaseLibraryTreeWatcherBulk?.()
    }
  })
}

function normalizePath(value: string): string {
  if (!value) return ''
  let normalized = path.resolve(value)
  if (process.platform === 'win32') {
    normalized = normalized.toLowerCase()
  }
  return normalized
}

function isUnderPath(parentPath: string, targetPath: string): boolean {
  const parent = normalizePath(parentPath)
  const target = normalizePath(targetPath)
  if (!parent || !target) return false
  return target === parent || target.startsWith(parent + path.sep)
}

function buildNodePathMap(
  nodes: readonly LibraryNodeRow[],
  root: LibraryNodeRow
): Map<string, string> {
  const childrenMap = new Map<string, LibraryNodeRow[]>()
  for (const row of nodes) {
    if (!row.parentUuid) continue
    const list = childrenMap.get(row.parentUuid)
    if (list) {
      list.push(row)
    } else {
      childrenMap.set(row.parentUuid, [row])
    }
  }
  const pathByUuid = new Map<string, string>()
  pathByUuid.set(root.uuid, root.dirName)
  const queue: LibraryNodeRow[] = [root]
  for (let i = 0; i < queue.length; i += 1) {
    const parent = queue[i]
    const parentPath = pathByUuid.get(parent.uuid)
    if (!parentPath) continue
    const children = childrenMap.get(parent.uuid) || []
    for (const child of children) {
      const childPath = path.join(parentPath, child.dirName)
      if (!pathByUuid.has(child.uuid)) {
        pathByUuid.set(child.uuid, childPath)
        queue.push(child)
      }
    }
  }
  return pathByUuid
}

async function transferCachesAfterDirChange(params: {
  nodeType?: string
  oldFullPath: string
  newFullPath: string
}): Promise<void> {
  const { nodeType, oldFullPath, newFullPath } = params
  if (!oldFullPath || !newFullPath) return
  if (normalizePath(oldFullPath) === normalizePath(newFullPath)) return

  // 下面的缓存搬运是按"文件 key"逐条改的，歌单视图快照却是整目录一行、items_json 里
  // 存的全是旧绝对路径，搬不动，只能整棵子树一起丢掉，由下次打开时的完整扫描重建。
  // 两种节点都要做：歌单自己改名，和它的某一层父目录改名，对快照的效果是一样的。
  deletePlaylistViewSnapshotsUnderRoot(oldFullPath)

  if (nodeType === 'songList') {
    try {
      const audioExts = libraryAudioFileExtensions(store.settingConfig.audioExt)
      const files = await collectFilesWithExtensions(newFullPath, audioExts)
      await syncMappedPathReferencesAfterDirChange(oldFullPath, newFullPath, files)
      if (files.length === 0) return
      const tasks: Array<() => Promise<void>> = files.map((filePath) => async () => {
        const rel = path.relative(newFullPath, filePath)
        if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return
        const oldFilePath = path.join(oldFullPath, rel)
        await transferTrackCaches({
          fromRoot: oldFullPath,
          toRoot: newFullPath,
          fromPath: oldFilePath,
          toPath: filePath
        })
      })
      await runWithConcurrency(tasks, { concurrency: 8, stopOnENOSPC: false })
    } catch {}
    return
  }

  try {
    const audioExts = libraryAudioFileExtensions(store.settingConfig.audioExt)
    const files = await collectFilesWithExtensions(newFullPath, audioExts)
    await syncMappedPathReferencesAfterDirChange(oldFullPath, newFullPath, files)
    const rootDir = store.databaseDir
    if (!rootDir) return
    const nodes = loadLibraryNodes(rootDir) || []
    if (nodes.length === 0) return
    const root = nodes.find((row) => row.parentUuid === null && row.nodeType === 'root')
    if (!root) return
    const pathByUuid = buildNodePathMap(nodes, root)
    const songListRoots: string[] = []
    for (const row of nodes) {
      if (row.nodeType !== 'songList') continue
      const rel = pathByUuid.get(row.uuid)
      if (!rel) continue
      const abs = path.join(rootDir, rel)
      if (isUnderPath(newFullPath, abs)) {
        songListRoots.push(abs)
      }
    }
    if (songListRoots.length === 0) return
    const tasks: Array<() => Promise<void>> = songListRoots.map((songListRoot) => async () => {
      const rel = path.relative(newFullPath, songListRoot)
      if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return
      const oldRoot = path.join(oldFullPath, rel)
      await renameCacheRoot(oldRoot, songListRoot)
    })
    await runWithConcurrency(tasks, { concurrency: 4, stopOnENOSPC: false })
  } catch {}
}

async function syncMappedPathReferencesAfterDirChange(
  oldFullPath: string,
  newFullPath: string,
  movedFiles: string[]
): Promise<void> {
  if (!Array.isArray(movedFiles) || movedFiles.length === 0) return
  try {
    const libraryRoot = getLibraryRootAbs()
    const tasks: Array<() => Promise<void>> = movedFiles.map((newFilePath) => async () => {
      const rel = path.relative(newFullPath, newFilePath)
      if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return
      const oldFilePath = path.join(oldFullPath, rel)
      replaceMixtapeFilePath(oldFilePath, newFilePath)
      updateSetItemFilePathReferences(oldFilePath, newFilePath)
      remapTrackVersionFile(oldFilePath, newFilePath)
      if (libraryRoot) {
        replaceMixtapeStemAssetFilePath({
          libraryRoot,
          oldFilePath,
          newFilePath
        })
      }
    })
    await runWithConcurrency(tasks, { concurrency: 8, stopOnENOSPC: false })
  } catch {
    // 移动文件本身已经完成；这里同步的是映射引用缓存，失败不应打断文件操作。
    // 上层没有可展示的恢复动作，避免把可忽略的缓存同步失败写入 log.txt。
  }
}

async function scanPlaylistForRemoval(dir: string, audioExtensions: string[]) {
  const info = await lstat(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!info) return null
  if (!info.isDirectory()) throw new Error(`Expected a playlist directory: ${dir}`)
  return collectFilesWithExtensions(dir, audioExtensions, { throwOnError: true })
}

async function removeNonAudioEntries(dirPath: string, audioExtensions: string[], keepRoot = true) {
  const audioSet = new Set(audioExtensions)
  async function clean(dir: string) {
    if (!(await lstat(dir)).isDirectory()) throw new Error(`Expected a directory: ${dir}`)
    const entries = await fs.readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await clean(file)
      } else if (keepRoot && dir === dirPath && entry.name === NODE_UUID_MARKER_FILE) {
        continue
      } else if (!audioSet.has(path.extname(entry.name).toLowerCase()) || entry.isSymbolicLink()) {
        await fs.unlink(file)
      }
    }
    if (!keepRoot || dir !== dirPath) await fs.rmdir(dir)
  }
  await clean(dirPath)
}
