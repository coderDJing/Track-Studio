import { ipcMain } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { PioneerLibraryKind } from '../services/pioneerDeviceLibrary/types'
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

async function readMatchingPioneerUsb<T>(
  rootPath: string,
  usbUuid: string | undefined,
  read: () => Promise<T>
): Promise<T> {
  return await withPioneerUsbRead(rootPath, async () => {
    const verify = async () => {
      if (usbUuid && (await readPioneerUsbUuid(rootPath)) !== usbUuid)
        throw new Error('Pioneer U 盘已断开或更换')
    }
    await verify()
    const result = await read()
    await verify()
    return result
  })
}

export function registerPioneerDeviceLibraryHandlers() {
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
  ipcMain.handle('pioneer-device-library:edit-song', (event, request: PioneerUsbSongEditRequest) =>
    editPioneerUsbSong(request, event.sender.id)
  )
  ipcMain.handle(
    'pioneer-device-library:prepare-write',
    async (event, request: PioneerUsbWriteRequest) =>
      preparePioneerUsbWrite(request, event.sender.id)
  )
  ipcMain.handle('pioneer-device-library:apply-write', async (event, token: string) =>
    applyPioneerUsbWrite(token, event.sender.id)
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
    return await withPioneerUsbExclusive(rootPath, () => ejectPioneerRemovableDrive(rootPath))
  })

  ipcMain.handle(
    'pioneer-device-library:source-revision',
    async (_event, rootPath: string, libraryType: PioneerLibraryKind, usbUuid: string) => {
      if (typeof rootPath !== 'string' || !path.isAbsolute(rootPath)) return { revision: '' }
      return {
        revision: await withPioneerUsbRead(rootPath, () =>
          readPioneerUsbSourceRevision(rootPath, libraryType, usbUuid)
        )
      }
    }
  )

  ipcMain.handle(
    'pioneer-device-library:load-tree',
    async (_event, rootPath: string, libraryType?: PioneerLibraryKind, usbUuid?: string) => {
      const loaded = await readMatchingPioneerUsb(rootPath, usbUuid, () =>
        loadPioneerPlaylistTreeByDrivePath(rootPath, libraryType)
      )
      return {
        ...loaded,
        treeNodes: addPioneerHistoryToTree(buildPioneerPlaylistTree(loaded.nodes), loaded.history)
      }
    }
  )

  ipcMain.handle(
    'pioneer-device-library:get-detail-waveforms',
    async (_event, rootPath: string, analyzePaths: string[]) => {
      return await withPioneerUsbRead(rootPath, () =>
        loadPioneerDetailWaveformsByDrivePath(rootPath, analyzePaths)
      )
    }
  )

  ipcMain.handle(
    'pioneer-device-library:load-playlist-tracks',
    async (_event, rootPath: string, playlistId: number, libraryType?: PioneerLibraryKind) => {
      return await withPioneerUsbRead(rootPath, () =>
        loadPioneerPlaylistTracksByDrivePath(rootPath, playlistId, libraryType)
      )
    }
  )

  ipcMain.handle(
    'pioneer-device-library:load-playlist-tracks-meta',
    async (
      _event,
      rootPath: string,
      playlistId: number,
      libraryType?: PioneerLibraryKind,
      usbUuid?: string
    ) => {
      return await readMatchingPioneerUsb(rootPath, usbUuid, () =>
        loadPioneerPlaylistTracksByDrivePath(rootPath, playlistId, libraryType, {
          includeRuntime: false
        })
      )
    }
  )

  ipcMain.handle(
    'pioneer-device-library:attach-playlist-tracks-runtime',
    async (
      _event,
      rootPath: string,
      tracks: unknown,
      options?: { requireCues?: boolean },
      usbUuid?: string
    ) => {
      const nextTracks = await readMatchingPioneerUsb(rootPath, usbUuid, () =>
        attachPioneerPlaylistRuntime(
          String(rootPath || '').trim(),
          Array.isArray(tracks) ? (tracks as IPioneerPlaylistTrack[]) : [],
          { includeCues: true, requireCues: options?.requireCues === true }
        )
      )
      return { tracks: nextTracks }
    }
  )

  ipcMain.handle(
    'pioneer-device-library:get-preview-waveforms',
    async (_event, rootPath: string, analyzePaths: string[]) => {
      return await withPioneerUsbRead(rootPath, () =>
        loadPioneerPreviewWaveformsByDrivePath(rootPath, analyzePaths)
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
      }
    ) => {
      const requestId = String(payload?.requestId || '').trim()
      if (!requestId) return
      const rootPath = String(payload?.rootPath || '').trim()
      const analyzePaths = Array.isArray(payload?.analyzePaths) ? payload.analyzePaths : []

      try {
        const result = await withPioneerUsbRead(rootPath, () =>
          streamPioneerPreviewWaveformsByDrivePath(rootPath, analyzePaths, (item) => {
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
