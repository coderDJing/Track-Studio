import { registerUsbOrderHandlers } from './usbOrderHandlers'
import { registerUsbCleanupHandlers } from './usbCleanupHandlers'
import { registerUsbCompatibilityHandlers } from './usbCompatibilityHandlers'
import { resolveDeviceWaveformStyle } from '../services/pioneerDeviceLibrary/waveformStyle'
import { onSenderDestroyed } from './senderLifecycle'
import path from 'node:path'
import {
  usbRecovery,
  configureUsbRecovery
} from '../services/pioneerDeviceLibrary/usbLocalRecovery'
import { withUsbProgress } from '../services/pioneerDeviceLibrary/usbProgress'
import { inspectUsbLibrary } from '../services/pioneerDeviceLibrary/usbSyncDetection'
import { app, ipcMain } from 'electron'
import { getPioneerDeviceWorkerPool } from '../services/pioneerDeviceLibrary/workerPool'
import type { UsbBrowseLibraryType } from '../../shared/rekordboxSources'
import fs from 'node:fs/promises'
import { engineDetailWaveforms } from '../services/engineDj/detailWaveform'
import { engineDatabasePath } from '../services/engineDj/database'
import {
  ejectPioneerRemovableDrive,
  listPioneerRemovableDrives
} from '../services/pioneerDeviceLibrary/deviceDetection'
import {
  buildPioneerPlaylistTree,
  loadPioneerPlaylistTracksByDrivePath,
  loadPioneerPlaylistTreeByDrivePath,
  attachPioneerPlaylistRuntime
} from '../services/pioneerDeviceLibrary/tree'
import {
  loadPioneerPreviewWaveformsByDrivePath,
  streamPioneerPreviewWaveformsByDrivePath
} from '../services/pioneerDeviceLibrary/waveform'
import { loadPioneerDetailWaveformsByDrivePath } from '../services/pioneerDeviceLibrary/detailWaveform'
import type { IPioneerPlaylistTrack } from '../../types/globals'
import {
  applyPioneerUsbWrite,
  resolveUsbRecovery,
  inspectPioneerUsbGrid,
  preparePioneerUsbWrite,
  withPioneerUsbExclusive,
  withPioneerUsbRead
} from '../services/pioneerDeviceLibrary/usbWrite'
import type { PioneerUsbWriteRequest } from '../../shared/pioneerUsbWrite'
import {
  editPioneerUsbSong,
  writePioneerUsbOperation,
  waitForPioneerUsbEdits
} from '../services/pioneerDeviceLibrary/usbSongEditing'
import type { PioneerUsbSongEditRequest } from '../../shared/pioneerUsbEditing'
import type { PioneerHistoryImportRequest } from '../../shared/pioneerUsbHistory'
import {
  addPioneerHistoryToTree,
  importPioneerHistory
} from '../services/pioneerDeviceLibrary/history'
import { withSetCustodyProgress } from './setCustodyProgress'
import { readPioneerUsbSourceRevision } from '../services/pioneerDeviceLibrary/usbSourceRevision'
import { readPioneerUsbUuid } from '../services/pioneerDeviceLibrary/usbIdentity'
import { previewUsbImport, applyUsbImport } from '../services/pioneerDeviceLibrary/usbImport'
import type { UsbImportInput } from '../../shared/usbImport'
import type { PioneerUsbPlaylistImportRequest } from '../../shared/pioneerUsbPlaylistImport'
import { importPioneerUsbPlaylistToSet } from '../services/pioneerDeviceLibrary/importPlaylistToSet'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import { beginImportSongsActivity } from '../services/libraryMerge/operationActivity'
import { copyUsbRecording, listUsbRecordings } from '../services/pioneerDeviceLibrary/recordings'
import type { PioneerRecordingSource, PioneerUsbRecording } from '../../shared/pioneerUsbRecordings'
import { getRecordingLibraryRootAbs } from '../recordingLibraryService'
import { RECORDING_LIBRARY_CHANGED_EVENT } from '../../shared/recordingLibrary'
import { markGlobalSongSearchDirty } from '../services/globalSongSearch'
import { applyDjFrkbOverlay, stripDjFrkbOverlay } from '../services/djLibraryFrkbAnalysis/overlay'
import { scheduleDjFrkbSourceVerify } from '../services/djLibraryFrkbAnalysis/cleanup'
import { flushAndEvictUsbResidentRoot } from '../libraryCacheDb'

async function checkRecordingDrive({ rootPath, usbUuid }: PioneerRecordingSource) {
  const drives = await listPioneerRemovableDrives()
  if (
    !drives.some(
      (drive) => drive.isPioneerDeviceLibrary && path.resolve(drive.path) === path.resolve(rootPath)
    ) ||
    (usbUuid && (await readPioneerUsbUuid(rootPath)) !== usbUuid)
  )
    throw new Error('USB unavailable')
}

async function readMatchingPioneerUsb<T>(
  rootPath: string,
  usbUuid: string | undefined,
  read: () => Promise<T>,
  engine = false
): Promise<T> {
  return await withPioneerUsbRead(rootPath, async () => {
    const verify = async () => {
      if (
        usbUuid &&
        (engine
          ? await getPioneerDeviceWorkerPool().readEngineIdentity(rootPath)
          : await readPioneerUsbUuid(rootPath)) !== usbUuid
      )
        throw new Error('Pioneer U 盘已断开或更换')
    }
    await verify()
    const result = await read()
    await verify()
    return result
  })
}

function trackUsbWrite<T>(
  sender: Electron.WebContents,
  id: string | undefined,
  task: () => Promise<T>
) {
  if (!id) return task()
  return withUsbProgress((update) => {
    if (!sender.isDestroyed())
      sender.send('pioneer-device-library:inspect-sync-progress', id, update)
  }, task)
}

export function registerPioneerDeviceLibraryHandlers() {
  registerUsbOrderHandlers()
  registerUsbCleanupHandlers()
  registerUsbCompatibilityHandlers()
  ipcMain.handle('pioneer-device-library:import-preview', (event, input: UsbImportInput) =>
    previewUsbImport(input, event.sender.id)
  )
  ipcMain.handle(
    'pioneer-device-library:import-apply',
    async (event, token: string, id?: string) => {
      const result = await trackUsbWrite(event.sender, id, () =>
        applyUsbImport(token, event.sender.id)
      )
      for (const libraryType of result.libraries)
        scheduleDjFrkbSourceVerify({ kind: 'usb', rootPath: result.root, libraryType }, true)
    }
  )
  ipcMain.handle(
    'pioneer-device-library:list-recordings',
    async (_, source: PioneerRecordingSource) => {
      await checkRecordingDrive(source)
      return readMatchingPioneerUsb(source.rootPath, source.usbUuid, () =>
        listUsbRecordings(source.rootPath)
      )
    }
  )
  ipcMain.handle(
    'pioneer-device-library:import-recording',
    async (event, source: PioneerRecordingSource, row: PioneerUsbRecording) => {
      assertLibraryMergeMutationAllowed()
      const release = beginImportSongsActivity()
      try {
        const root = getRecordingLibraryRootAbs()
        if (!root) throw new Error('Recording library unavailable')
        await checkRecordingDrive(source)
        const name = await copyUsbRecording(source.rootPath, row, root, () =>
          checkRecordingDrive(source)
        )
        markGlobalSongSearchDirty('recording-library')
        if (!event.sender.isDestroyed())
          event.sender.send(RECORDING_LIBRARY_CHANGED_EVENT, { hasRecordings: true })
        return name
      } finally {
        release()
      }
    }
  )
  configureUsbRecovery(path.join(app.getPath('userData'), 'usb-recovery'))
  const inspections = new Map<string, Int32Array>()
  ipcMain.on('pioneer-device-library:cancel-inspect-sync', ({ sender }, id: string) => {
    const flag = inspections.get(sender.id + ':' + id)
    if (flag) Atomics.store(flag, 0, 1)
  })
  ipcMain.handle(
    'pioneer-device-library:inspect-sync',
    async ({ sender }, root: string, id: string) => {
      const key = sender.id + ':' + id
      if (inspections.has(key)) throw new Error('正在核对设备文件')
      const cancelFlag = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
      const cancel = () => Atomics.store(cancelFlag, 0, 1)
      const onProgress = (progress: unknown) => {
        if (!sender.isDestroyed() && !Atomics.load(cancelFlag, 0))
          sender.send('pioneer-device-library:inspect-sync-progress', id, progress)
      }
      inspections.set(key, cancelFlag)
      const detach = onSenderDestroyed(sender, cancel)
      try {
        const drives = await listPioneerRemovableDrives()
        if (Atomics.load(cancelFlag, 0)) return null
        if (!drives.some((drive) => drive.path === root && drive.isPioneerDeviceLibrary))
          throw new Error('请重新连接原盘')
        return await withPioneerUsbExclusive(root, () =>
          withUsbProgress(
            onProgress,
            () => inspectUsbLibrary(root, usbRecovery(), { cancelFlag, onProgress }),
            cancelFlag
          )
        )
      } catch (error) {
        if (Atomics.load(cancelFlag, 0)) return null
        throw error
      } finally {
        detach()
        inspections.delete(key)
      }
    }
  )
  ipcMain.handle(
    'pioneer-device-library:resolve-recovery',
    (event, root: string, action: 'undo' | 'continue' | 'restore', revision: string, id?: string) =>
      trackUsbWrite(event.sender, id, () => resolveUsbRecovery(root, action, revision))
  )
  ipcMain.handle(
    'pioneer-device-library:import-playlist-to-set',
    async (event, request: PioneerUsbPlaylistImportRequest) => {
      assertLibraryMergeMutationAllowed()
      const releaseImport = beginImportSongsActivity()
      try {
        return await withSetCustodyProgress(
          event.sender,
          (update) => importPioneerUsbPlaylistToSet(request, update),
          'pioneer.loadingPlaylistTracks'
        )
      } finally {
        releaseImport()
      }
    }
  )
  ipcMain.handle(
    'pioneer-device-library:import-history',
    (event, request: PioneerHistoryImportRequest) =>
      request?.playlistUuid
        ? withSetCustodyProgress(
            event.sender,
            (update) => importPioneerHistory(request, update),
            'pioneer.historyImportPreparing'
          )
        : importPioneerHistory(request)
  )
  ipcMain.handle('pioneer-device-library:wait-for-writes', (_event, rootPath: string) =>
    waitForPioneerUsbEdits(rootPath)
  )
  ipcMain.handle('pioneer-device-library:write', (event, request: PioneerUsbWriteRequest) =>
    writePioneerUsbOperation(request, event.sender.id)
  )
  ipcMain.handle(
    'pioneer-device-library:inspect-grid',
    async (_event, source: PioneerUsbSongEditRequest['source'], filePath: string) => {
      await waitForPioneerUsbEdits(source.rootPath)
      return inspectPioneerUsbGrid(source, filePath)
    }
  )
  ipcMain.handle('pioneer-device-library:edit-song', (event, request: PioneerUsbSongEditRequest) =>
    editPioneerUsbSong(request, event.sender.id)
  )
  const stagedWriteSources = new Map<
    string,
    { rootPath: string; libraryType: PioneerUsbWriteRequest['libraryType'] }
  >()
  ipcMain.handle(
    'pioneer-device-library:prepare-write',
    async (event, request: PioneerUsbWriteRequest, id?: string) => {
      const prepared = await trackUsbWrite(event.sender, id, () =>
        preparePioneerUsbWrite(request, event.sender.id)
      )
      if (prepared?.ok && prepared.result?.token && request?.rootPath) {
        stagedWriteSources.set(prepared.result.token, {
          rootPath: request.rootPath,
          libraryType: request.libraryType
        })
      }
      return prepared
    }
  )
  ipcMain.handle(
    'pioneer-device-library:apply-write',
    async (event, token: string, id?: string) => {
      const source = stagedWriteSources.get(token)
      stagedWriteSources.delete(token)
      const applied = await trackUsbWrite(event.sender, id, () =>
        applyPioneerUsbWrite(token, event.sender.id)
      )
      if (applied?.ok && source) {
        scheduleDjFrkbSourceVerify(
          { kind: 'usb', rootPath: source.rootPath, libraryType: source.libraryType },
          true
        )
      }
      return applied
    }
  )
  const mimeFromExt = (ext: string) =>
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
        ? 'image/webp'
        : ext === '.gif'
          ? 'image/gif'
          : ext === '.bmp'
            ? 'image/bmp'
            : 'image/jpeg'

  ipcMain.handle(
    'pioneer-device-library:list-removable-drives',
    async (_event, options?: { forceRefresh?: unknown }) => {
      return await listPioneerRemovableDrives(options?.forceRefresh === true)
    }
  )

  ipcMain.handle('pioneer-device-library:eject-drive', async (_event, rootPath: string) => {
    return await withPioneerUsbExclusive(rootPath, async () => {
      await flushAndEvictUsbResidentRoot(rootPath)
      return ejectPioneerRemovableDrive(rootPath)
    })
  })

  ipcMain.handle(
    'pioneer-device-library:source-revision',
    async (_event, rootPath: string, libraryType: UsbBrowseLibraryType, usbUuid: string) => {
      if (typeof rootPath !== 'string' || !path.isAbsolute(rootPath)) return { revision: '' }
      if (libraryType === 'engineLibrary') {
        const revision = await readMatchingPioneerUsb(
          rootPath,
          usbUuid,
          async () => {
            const files = (['m.db', 'hm.db'] as const).flatMap((name) =>
              ['', '-wal', '-journal'].map((s) => engineDatabasePath(rootPath, name) + s)
            )
            return JSON.stringify(
              await Promise.all(
                files.map(async (file) => {
                  const s = await fs
                    .stat(file, { bigint: true })
                    .catch((error: NodeJS.ErrnoException) => {
                      if (error.code === 'ENOENT') return null
                      throw error
                    })
                  return s ? [s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':') : ''
                })
              )
            )
          },
          true
        )
        return { revision }
      }
      return {
        revision: await withPioneerUsbRead(rootPath, () =>
          readPioneerUsbSourceRevision(rootPath, libraryType, usbUuid)
        )
      }
    }
  )

  ipcMain.handle(
    'pioneer-device-library:load-tree',
    async (_event, rootPath: string, libraryType?: UsbBrowseLibraryType, usbUuid?: string) => {
      if (libraryType === 'engineLibrary') {
        const tree = await readMatchingPioneerUsb(
          rootPath,
          usbUuid,
          () => getPioneerDeviceWorkerPool().readEngineTree(rootPath),
          true
        )
        scheduleDjFrkbSourceVerify({ kind: 'usb', rootPath, libraryType })
        return tree
      }
      const loaded = await readMatchingPioneerUsb(rootPath, usbUuid, () =>
        loadPioneerPlaylistTreeByDrivePath(rootPath, libraryType)
      )
      scheduleDjFrkbSourceVerify({ kind: 'usb', rootPath, libraryType: 'deviceLibrary' })
      return {
        ...loaded,
        treeNodes: addPioneerHistoryToTree(buildPioneerPlaylistTree(loaded.nodes), loaded.history)
      }
    }
  )

  ipcMain.handle(
    'pioneer-device-library:get-detail-waveforms',
    async (_event, rootPath: string, analyzePaths: string[], preference?: unknown) => {
      return await withPioneerUsbRead(rootPath, async () =>
        analyzePaths.some((p) => p.startsWith('engine-dj/'))
          ? await engineDetailWaveforms(rootPath, analyzePaths)
          : loadPioneerDetailWaveformsByDrivePath(
              rootPath,
              analyzePaths,
              await resolveDeviceWaveformStyle(rootPath, preference)
            )
      )
    }
  )

  const overlayLoadedTracks = async <T extends { tracks: IPioneerPlaylistTrack[] }>(
    rootPath: string,
    libraryType: UsbBrowseLibraryType | undefined,
    loaded: T
  ): Promise<T> => ({
    ...loaded,
    tracks: await applyDjFrkbOverlay(
      {
        kind: 'usb',
        rootPath,
        libraryType: libraryType === 'engineLibrary' ? 'engineLibrary' : 'deviceLibrary'
      },
      loaded.tracks
    )
  })

  ipcMain.handle(
    'pioneer-device-library:load-playlist-tracks',
    async (_event, rootPath: string, playlistId: number, libraryType?: UsbBrowseLibraryType) => {
      if (libraryType === 'engineLibrary') {
        const loaded = await withPioneerUsbRead(rootPath, () =>
          getPioneerDeviceWorkerPool().readEngineTracks(rootPath, playlistId)
        )
        return overlayLoadedTracks(rootPath, libraryType, loaded)
      }
      const loaded = await withPioneerUsbRead(rootPath, () =>
        loadPioneerPlaylistTracksByDrivePath(rootPath, playlistId, libraryType)
      )
      return overlayLoadedTracks(rootPath, libraryType, loaded)
    }
  )

  ipcMain.handle(
    'pioneer-device-library:load-playlist-tracks-meta',
    async (
      _event,
      rootPath: string,
      playlistId: number,
      libraryType?: UsbBrowseLibraryType,
      usbUuid?: string
    ) => {
      if (libraryType === 'engineLibrary') {
        const loaded = await readMatchingPioneerUsb(
          rootPath,
          usbUuid,
          () => getPioneerDeviceWorkerPool().readEngineTracks(rootPath, playlistId, false),
          true
        )
        return overlayLoadedTracks(rootPath, libraryType, loaded)
      }
      const loaded = await readMatchingPioneerUsb(rootPath, usbUuid, () =>
        loadPioneerPlaylistTracksByDrivePath(rootPath, playlistId, libraryType, {
          includeRuntime: false
        })
      )
      return overlayLoadedTracks(rootPath, libraryType, loaded)
    }
  )

  ipcMain.handle(
    'pioneer-device-library:attach-playlist-tracks-runtime',
    async (
      _event,
      rootPath: string,
      tracks: unknown,
      options?: { requireCues?: boolean; includePhrase?: boolean },
      usbUuid?: string
    ) => {
      // 先去掉上一次叠加的 FRKB 层，再读设备数据，最后按本机缓存重新叠加。
      const rows = Array.isArray(tracks)
        ? (tracks as IPioneerPlaylistTrack[]).map(stripDjFrkbOverlay)
        : []
      if (
        rows.some((t) => t.rowKey?.startsWith('engine:') || t.analyzePath?.startsWith('engine-dj/'))
      ) {
        return {
          tracks: await applyDjFrkbOverlay(
            { kind: 'usb', rootPath, libraryType: 'engineLibrary' },
            await readMatchingPioneerUsb(
              rootPath,
              usbUuid,
              () => getPioneerDeviceWorkerPool().engineRuntime(rootPath, rows),
              true
            )
          )
        }
      }
      const nextTracks = await readMatchingPioneerUsb(rootPath, usbUuid, () =>
        attachPioneerPlaylistRuntime(String(rootPath || '').trim(), rows, {
          includeCues: true,
          requireCues: options?.requireCues === true,
          includePhrase: options?.includePhrase === true
        })
      )
      return {
        tracks: await applyDjFrkbOverlay(
          { kind: 'usb', rootPath, libraryType: 'deviceLibrary' },
          nextTracks
        )
      }
    }
  )

  ipcMain.handle(
    'pioneer-device-library:get-preview-waveforms',
    async (_event, rootPath: string, analyzePaths: string[], preference?: unknown) => {
      return await withPioneerUsbRead(rootPath, async () =>
        analyzePaths.some((p) => p.startsWith('engine-dj/'))
          ? getPioneerDeviceWorkerPool().enginePreview(rootPath, analyzePaths)
          : loadPioneerPreviewWaveformsByDrivePath(
              rootPath,
              analyzePaths,
              await resolveDeviceWaveformStyle(rootPath, preference)
            )
      )
    }
  )

  ipcMain.on(
    'pioneer-device-library:stream-preview-waveforms',
    async (
      event,
      payload: {
        requestId?: string
        rootPath?: string
        analyzePaths?: string[]
        preference?: unknown
      }
    ) => {
      const requestId = String(payload?.requestId || '').trim()
      if (!requestId) return
      const rootPath = String(payload?.rootPath || '').trim()
      const analyzePaths = Array.isArray(payload?.analyzePaths) ? payload.analyzePaths : []

      try {
        const stream = async (
          root: string,
          paths: string[],
          onItem: Parameters<typeof streamPioneerPreviewWaveformsByDrivePath>[2]
        ) => {
          if (!paths.some((p) => p.startsWith('engine-dj/')))
            return streamPioneerPreviewWaveformsByDrivePath(
              root,
              paths,
              onItem,
              await resolveDeviceWaveformStyle(root, payload.preference)
            )
          const result = await getPioneerDeviceWorkerPool().enginePreview(root, paths)
          result.items.forEach(onItem)
          return { drivePath: root, total: result.items.length }
        }
        const result = await withPioneerUsbRead(rootPath, () =>
          stream(rootPath, analyzePaths, (item) => {
            try {
              event.sender.send('pioneer-device-library:preview-waveform-item', {
                requestId,
                ...item
              })
            } catch {}
          })
        )
        try {
          event.sender.send('pioneer-device-library:preview-waveform-done', {
            requestId,
            drivePath: result.drivePath,
            total: result.total
          })
        } catch {}
      } catch (error) {
        try {
          event.sender.send('pioneer-device-library:preview-waveform-done', {
            requestId,
            error: error instanceof Error ? error.message : String(error || 'unknown error')
          })
        } catch {}
      }
    }
  )

  ipcMain.handle('pioneer-device-library:get-cover-thumb', async (_event, coverPath: string) => {
    const normalized = String(coverPath || '').trim()
    if (!normalized) return null
    try {
      const data = await fs.readFile(normalized)
      const mime = mimeFromExt(path.extname(normalized).toLowerCase())
      return {
        format: mime,
        data,
        dataUrl: `data:${mime};base64,${data.toString('base64')}`
      }
    } catch {
      return null
    }
  })
}
