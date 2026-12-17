import { BrowserWindow, dialog, ipcMain, nativeImage, shell } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { log } from '../log'
import {
  buildAbletonLiveSetXml,
  type AbletonExportProjectInput
} from '../../shared/mixtapeAbletonExport'
import {
  buildRekordboxSetXml,
  type RekordboxSetExportInput
} from '../../shared/mixtapeRekordboxSetExport'
import {
  buildTraktorSetNml,
  type TraktorSetExportInput
} from '../../shared/mixtapeTraktorSetExport'
import {
  buildVirtualDjSetXml,
  type VirtualDjSetExportInput
} from '../../shared/mixtapeVirtualDjSetExport'
import {
  buildM3u8SetPlaylist,
  buildSeratoCrateBuffer,
  type DjSetExportInput
} from '../../shared/mixtapeSeratoCrateExport'
import { buildMixtapeCueSheet, type CueSheetExportInput } from '../../shared/mixtapeCueSheetExport'
import {
  buildTracklistChaptersTxt,
  type TracklistTxtExportInput
} from '../../shared/mixtapeTracklistTxtExport'
import { buildSetReportCsv, type SetReportCsvExportInput } from '../../shared/mixtapeSetReportCsv'
import { listMixtapeItems } from '../mixtapeDb'
import {
  exportMixtapePortableArchive,
  importMixtapePortableArchive,
  MIXTAPE_PORTABLE_ARCHIVE_EXT
} from '../services/mixtapePortableArchive'
import {
  importExternalPlaylistAsMixtapeProject,
  inspectExternalPlaylistFile
} from '../services/mixtapeExternalPlaylistImport'
import { queueUnifiedDisplayWaveforms } from '../services/unifiedDisplayWaveformQueue'
import { getLibrary } from '../utils'
import mainWindow from '../window/mainWindow'
import mixtapeWindow from '../window/mixtapeWindow'

function sanitizeFilename(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned || 'Mixtape'
}

export function registerMixtapeAbletonHandler() {
  ipcMain.handle(
    'mixtape:export-ableton-als',
    async (event, payload?: AbletonExportProjectInput) => {
      if (!payload || !Array.isArray(payload.tracks)) {
        return { ok: false, error: 'INVALID_PAYLOAD' }
      }
      const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const defaultName = `${sanitizeFilename(payload.projectName)}.als`
      const saveResult = await dialog.showSaveDialog(win as BrowserWindow, {
        title: 'Export Ableton Live Set',
        defaultPath: defaultName,
        filters: [{ name: 'Ableton Live Set (*.als)', extensions: ['als'] }]
      })
      if (saveResult.canceled || !saveResult.filePath) {
        return { ok: false, canceled: true }
      }
      const targetPath = saveResult.filePath.toLowerCase().endsWith('.als')
        ? saveResult.filePath
        : `${saveResult.filePath}.als`
      try {
        const xml = buildAbletonLiveSetXml(payload)
        const compressed = gzipSync(Buffer.from(xml, 'utf8'))
        await fs.mkdir(path.dirname(targetPath), { recursive: true })
        await fs.writeFile(targetPath, compressed)
        shell.showItemInFolder(targetPath)
        return { ok: true, filePath: targetPath }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error('[mixtape-ableton] export failed', { targetPath, error: message })
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(
    'mixtape:export-rekordbox-set-xml',
    async (event, payload?: RekordboxSetExportInput) => {
      if (!payload || !Array.isArray(payload.tracks)) {
        return { ok: false, error: 'INVALID_PAYLOAD' }
      }
      const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const defaultName = `${sanitizeFilename(payload.playlistName)}-rekordbox.xml`
      const saveResult = await dialog.showSaveDialog(win as BrowserWindow, {
        title: 'Export Rekordbox DJ Set XML',
        defaultPath: defaultName,
        filters: [{ name: 'Rekordbox XML (*.xml)', extensions: ['xml'] }]
      })
      if (saveResult.canceled || !saveResult.filePath) {
        return { ok: false, canceled: true }
      }
      const targetPath = saveResult.filePath.toLowerCase().endsWith('.xml')
        ? saveResult.filePath
        : `${saveResult.filePath}.xml`
      try {
        const xml = buildRekordboxSetXml(payload)
        await fs.mkdir(path.dirname(targetPath), { recursive: true })
        await fs.writeFile(targetPath, xml, 'utf8')
        shell.showItemInFolder(targetPath)
        return { ok: true, filePath: targetPath }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error('[mixtape-rekordbox-set] export failed', { targetPath, error: message })
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(
    'mixtape:export-traktor-set-nml',
    async (event, payload?: TraktorSetExportInput) => {
      if (!payload || !Array.isArray(payload.tracks)) {
        return { ok: false, error: 'INVALID_PAYLOAD' }
      }
      const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const defaultName = `${sanitizeFilename(payload.playlistName)}-traktor.nml`
      const saveResult = await dialog.showSaveDialog(win as BrowserWindow, {
        title: 'Export Traktor Pro Set NML',
        defaultPath: defaultName,
        filters: [{ name: 'Traktor Collection NML (*.nml)', extensions: ['nml'] }]
      })
      if (saveResult.canceled || !saveResult.filePath) {
        return { ok: false, canceled: true }
      }
      const targetPath = saveResult.filePath.toLowerCase().endsWith('.nml')
        ? saveResult.filePath
        : `${saveResult.filePath}.nml`
      try {
        const nml = buildTraktorSetNml(payload)
        await fs.mkdir(path.dirname(targetPath), { recursive: true })
        await fs.writeFile(targetPath, nml, 'utf8')
        shell.showItemInFolder(targetPath)
        return { ok: true, filePath: targetPath }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error('[mixtape-traktor-set] export failed', { targetPath, error: message })
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle('mixtape:export-serato-crate', async (event, payload?: DjSetExportInput) => {
    if (!payload || !Array.isArray(payload.tracks)) {
      return { ok: false, error: 'INVALID_PAYLOAD' }
    }
    const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const defaultName = `${sanitizeFilename(payload.playlistName)}.crate`
    const saveResult = await dialog.showSaveDialog(win as BrowserWindow, {
      title: 'Export Serato DJ Crate',
      defaultPath: defaultName,
      filters: [{ name: 'Serato Crate (*.crate)', extensions: ['crate'] }]
    })
    if (saveResult.canceled || !saveResult.filePath) {
      return { ok: false, canceled: true }
    }
    const targetPath = saveResult.filePath.toLowerCase().endsWith('.crate')
      ? saveResult.filePath
      : `${saveResult.filePath}.crate`
    try {
      const buffer = buildSeratoCrateBuffer(payload.tracks)
      await fs.mkdir(path.dirname(targetPath), { recursive: true })
      await fs.writeFile(targetPath, buffer)
      shell.showItemInFolder(targetPath)
      return { ok: true, filePath: targetPath }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.error('[mixtape-serato-crate] export failed', { targetPath, error: message })
      return { ok: false, error: message }
    }
  })

  ipcMain.handle('mixtape:export-m3u8-playlist', async (event, payload?: DjSetExportInput) => {
    if (!payload || !Array.isArray(payload.tracks)) {
      return { ok: false, error: 'INVALID_PAYLOAD' }
    }
    const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const defaultName = `${sanitizeFilename(payload.playlistName)}.m3u8`
    const saveResult = await dialog.showSaveDialog(win as BrowserWindow, {
      title: 'Export M3U8 DJ Set Playlist',
      defaultPath: defaultName,
      filters: [{ name: 'M3U8 Playlist (*.m3u8)', extensions: ['m3u8'] }]
    })
    if (saveResult.canceled || !saveResult.filePath) {
      return { ok: false, canceled: true }
    }
    const targetPath = saveResult.filePath.toLowerCase().endsWith('.m3u8')
      ? saveResult.filePath
      : `${saveResult.filePath}.m3u8`
    try {
      const text = buildM3u8SetPlaylist(payload)
      await fs.mkdir(path.dirname(targetPath), { recursive: true })
      await fs.writeFile(targetPath, text, 'utf8')
      shell.showItemInFolder(targetPath)
      return { ok: true, filePath: targetPath }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.error('[mixtape-m3u8-set] export failed', { targetPath, error: message })
      return { ok: false, error: message }
    }
  })

  ipcMain.handle('mixtape:export-cue-sheet', async (event, payload?: CueSheetExportInput) => {
    if (!payload || !Array.isArray(payload.tracks)) {
      return { ok: false, error: 'INVALID_PAYLOAD' }
    }
    const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const defaultName = `${sanitizeFilename(payload.title)}.cue`
    const saveResult = await dialog.showSaveDialog(win as BrowserWindow, {
      title: 'Export CUE Sheet',
      defaultPath: defaultName,
      filters: [{ name: 'CUE Sheet (*.cue)', extensions: ['cue'] }]
    })
    if (saveResult.canceled || !saveResult.filePath) {
      return { ok: false, canceled: true }
    }
    const targetPath = saveResult.filePath.toLowerCase().endsWith('.cue')
      ? saveResult.filePath
      : `${saveResult.filePath}.cue`
    try {
      const text = buildMixtapeCueSheet(payload)
      await fs.mkdir(path.dirname(targetPath), { recursive: true })
      await fs.writeFile(targetPath, text, 'utf8')
      shell.showItemInFolder(targetPath)
      return { ok: true, filePath: targetPath }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.error('[mixtape-cue-sheet] export failed', { targetPath, error: message })
      return { ok: false, error: message }
    }
  })

  ipcMain.handle(
    'mixtape:export-tracklist-txt',
    async (event, payload?: TracklistTxtExportInput) => {
      if (!payload || !Array.isArray(payload.tracks)) {
        return { ok: false, error: 'INVALID_PAYLOAD' }
      }
      const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const defaultName = `${sanitizeFilename(payload.title)}-tracklist.txt`
      const saveResult = await dialog.showSaveDialog(win as BrowserWindow, {
        title: 'Export YouTube / Mixcloud Chapters (.txt)',
        defaultPath: defaultName,
        filters: [{ name: 'Chapter Tracklist (*.txt)', extensions: ['txt'] }]
      })
      if (saveResult.canceled || !saveResult.filePath) {
        return { ok: false, canceled: true }
      }
      const targetPath = saveResult.filePath.toLowerCase().endsWith('.txt')
        ? saveResult.filePath
        : `${saveResult.filePath}.txt`
      try {
        const text = buildTracklistChaptersTxt(payload)
        await fs.mkdir(path.dirname(targetPath), { recursive: true })
        await fs.writeFile(targetPath, text, 'utf8')
        shell.showItemInFolder(targetPath)
        return { ok: true, filePath: targetPath }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error('[mixtape-tracklist-txt] export failed', { targetPath, error: message })
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle('mixtape:export-set-csv', async (event, payload?: SetReportCsvExportInput) => {
    if (!payload || !Array.isArray(payload.tracks)) {
      return { ok: false, error: 'INVALID_PAYLOAD' }
    }
    const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const defaultName = `${sanitizeFilename(payload.title)}-set-report.csv`
    const saveResult = await dialog.showSaveDialog(win as BrowserWindow, {
      title: 'Export DJ Set Report CSV',
      defaultPath: defaultName,
      filters: [{ name: 'CSV Report (*.csv)', extensions: ['csv'] }]
    })
    if (saveResult.canceled || !saveResult.filePath) {
      return { ok: false, canceled: true }
    }
    const targetPath = saveResult.filePath.toLowerCase().endsWith('.csv')
      ? saveResult.filePath
      : `${saveResult.filePath}.csv`
    try {
      const text = buildSetReportCsv(payload)
      await fs.mkdir(path.dirname(targetPath), { recursive: true })
      await fs.writeFile(targetPath, text, 'utf8')
      shell.showItemInFolder(targetPath)
      return { ok: true, filePath: targetPath }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      log.error('[mixtape-set-csv] export failed', { targetPath, error: message })
      return { ok: false, error: message }
    }
  })

  ipcMain.handle(
    'mixtape:export-virtualdj-set-xml',
    async (event, payload?: VirtualDjSetExportInput) => {
      if (!payload || !Array.isArray(payload.tracks)) {
        return { ok: false, error: 'INVALID_PAYLOAD' }
      }
      const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const defaultName = `${sanitizeFilename(payload.playlistName)}-virtualdj.xml`
      const saveResult = await dialog.showSaveDialog(win as BrowserWindow, {
        title: 'Export VirtualDJ Set Database XML',
        defaultPath: defaultName,
        filters: [{ name: 'VirtualDJ Database XML (*.xml)', extensions: ['xml'] }]
      })
      if (saveResult.canceled || !saveResult.filePath) {
        return { ok: false, canceled: true }
      }
      const targetPath = saveResult.filePath.toLowerCase().endsWith('.xml')
        ? saveResult.filePath
        : `${saveResult.filePath}.xml`
      try {
        const hydratedTracks = await Promise.all(
          payload.tracks.map(async (track) => {
            if (!track.filePath || (typeof track.fileSize === 'number' && track.fileSize > 0)) {
              return track
            }
            const info = await fs.stat(track.filePath).catch(() => null)
            return info?.isFile() ? { ...track, fileSize: info.size } : track
          })
        )
        const xml = buildVirtualDjSetXml({ ...payload, tracks: hydratedTracks })
        await fs.mkdir(path.dirname(targetPath), { recursive: true })
        await fs.writeFile(targetPath, xml, 'utf8')
        shell.showItemInFolder(targetPath)
        return { ok: true, filePath: targetPath }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error('[mixtape-virtualdj-set] export failed', { targetPath, error: message })
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(
    'mixtape:export-portable-project',
    async (event, payload?: { playlistId?: string; projectName?: string }) => {
      const playlistId = String(payload?.playlistId || '').trim()
      if (!playlistId) {
        return { ok: false, error: 'INVALID_PAYLOAD' }
      }
      const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const defaultName = `${sanitizeFilename(payload?.projectName || 'Mixtape')}.${MIXTAPE_PORTABLE_ARCHIVE_EXT}`
      const saveResult = await dialog.showSaveDialog(win as BrowserWindow, {
        title: 'Export Portable Mixtape Project (.frkbmix)',
        defaultPath: defaultName,
        filters: [
          {
            name: `FRKB Portable Mixtape (*.${MIXTAPE_PORTABLE_ARCHIVE_EXT})`,
            extensions: [MIXTAPE_PORTABLE_ARCHIVE_EXT]
          }
        ]
      })
      if (saveResult.canceled || !saveResult.filePath) {
        return { ok: false, canceled: true }
      }
      const extSuffix = `.${MIXTAPE_PORTABLE_ARCHIVE_EXT}`
      const targetPath = saveResult.filePath.toLowerCase().endsWith(extSuffix)
        ? saveResult.filePath
        : `${saveResult.filePath}${extSuffix}`
      try {
        const summary = await exportMixtapePortableArchive({
          playlistId,
          targetFilePath: targetPath
        })
        shell.showItemInFolder(targetPath)
        return { ok: true, ...summary }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error('[mixtape-portable-export] export failed', {
          playlistId,
          targetPath,
          error: message
        })
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(
    'mixtape:import-portable-project',
    async (event, payload?: { referencePlaylistId?: string }) => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
      const openResult = await dialog.showOpenDialog(win as BrowserWindow, {
        title: 'Import Portable Mixtape Project (.frkbmix)',
        properties: ['openFile'],
        filters: [
          {
            name: `FRKB Portable Mixtape (*.${MIXTAPE_PORTABLE_ARCHIVE_EXT})`,
            extensions: [MIXTAPE_PORTABLE_ARCHIVE_EXT]
          }
        ]
      })
      if (openResult.canceled || !openResult.filePaths[0]) {
        return { ok: false, canceled: true }
      }
      const archiveFilePath = openResult.filePaths[0]
      try {
        const imported = await importMixtapePortableArchive({
          archiveFilePath,
          referencePlaylistId: payload?.referencePlaylistId
        })
        const importedFiles = listMixtapeItems(imported.playlistId)
          .map((item) => item.filePath)
          .filter(Boolean)
        if (importedFiles.length > 0) {
          queueUnifiedDisplayWaveforms(importedFiles)
        }
        try {
          const libraryTree = await getLibrary({ skipSync: true })
          mainWindow.instance?.webContents.send('library-tree-updated', libraryTree)
        } catch {}
        mixtapeWindow.open({
          playlistId: imported.playlistId,
          playlistName: imported.playlistName,
          playlistPath: imported.playlistPath,
          fitArrangement: true
        })
        return { ok: true, ...imported }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error('[mixtape-portable-import] import failed', { archiveFilePath, error: message })
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle('mixtape:pick-video-cover-image', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
    const openResult = await dialog.showOpenDialog(win as BrowserWindow, {
      title: 'Select Video Poster / Cover Image',
      properties: ['openFile'],
      filters: [
        {
          name: 'Images (*.png, *.jpg, *.jpeg, *.webp)',
          extensions: ['png', 'jpg', 'jpeg', 'webp']
        }
      ]
    })
    if (openResult.canceled || !openResult.filePaths[0]) {
      return { ok: false, canceled: true }
    }
    return { ok: true, filePath: openResult.filePaths[0] }
  })

  ipcMain.handle(
    'mixtape:read-video-cover-preview',
    async (_event, payload?: { filePath?: string }) => {
      const filePath = String(payload?.filePath || '').trim()
      if (!filePath || !/\.(png|jpe?g|webp)$/i.test(filePath)) {
        return { ok: false, exists: false }
      }
      const stat = await fs.stat(filePath).catch(() => null)
      if (!stat?.isFile() || stat.size <= 0 || stat.size > 30 * 1024 * 1024) {
        return { ok: false, exists: false }
      }
      try {
        const img = nativeImage.createFromPath(filePath)
        if (!img.isEmpty()) {
          const resized = img.resize({ width: 320 })
          const jpegBuf = resized.toJPEG(82)
          return {
            ok: true,
            exists: true,
            dataUrl: `data:image/jpeg;base64,${jpegBuf.toString('base64')}`
          }
        }
        return { ok: true, exists: true }
      } catch {
        return { ok: true, exists: true }
      }
    }
  )

  ipcMain.handle(
    'mixtape:inspect-external-playlist',
    async (event, payload?: { playlistFilePath?: string }) => {
      let playlistFilePath = String(payload?.playlistFilePath || '').trim()
      if (!playlistFilePath) {
        const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
        const openResult = await dialog.showOpenDialog(win as BrowserWindow, {
          title: 'Import External Playlist (.m3u8 / Rekordbox .xml / Traktor .nml)',
          properties: ['openFile'],
          filters: [
            {
              name: 'DJ Playlists (*.m3u, *.m3u8, *.xml, *.nml)',
              extensions: ['m3u', 'm3u8', 'xml', 'nml']
            }
          ]
        })
        if (openResult.canceled || !openResult.filePaths[0]) {
          return { ok: false, canceled: true }
        }
        playlistFilePath = openResult.filePaths[0]
      }
      try {
        const inspected = await inspectExternalPlaylistFile(playlistFilePath)
        return { ok: true, ...inspected }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error('[mixtape-external-playlist] inspect failed', {
          playlistFilePath,
          error: message
        })
        return { ok: false, error: message }
      }
    }
  )

  ipcMain.handle(
    'mixtape:import-external-playlist',
    async (
      event,
      payload?: {
        playlistFilePath?: string
        playlistIndex?: number
        referencePlaylistId?: string
      }
    ) => {
      let playlistFilePath = String(payload?.playlistFilePath || '').trim()
      if (!playlistFilePath) {
        const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
        const openResult = await dialog.showOpenDialog(win as BrowserWindow, {
          title: 'Import External Playlist (.m3u8 / Rekordbox .xml / Traktor .nml)',
          properties: ['openFile'],
          filters: [
            {
              name: 'DJ Playlists (*.m3u, *.m3u8, *.xml, *.nml)',
              extensions: ['m3u', 'm3u8', 'xml', 'nml']
            }
          ]
        })
        if (openResult.canceled || !openResult.filePaths[0]) {
          return { ok: false, canceled: true }
        }
        playlistFilePath = openResult.filePaths[0]
      }
      try {
        const imported = await importExternalPlaylistAsMixtapeProject({
          playlistFilePath,
          playlistIndex: payload?.playlistIndex,
          referencePlaylistId: payload?.referencePlaylistId
        })
        const importedFiles = listMixtapeItems(imported.playlistId)
          .map((item) => item.filePath)
          .filter(Boolean)
        if (importedFiles.length > 0) {
          queueUnifiedDisplayWaveforms(importedFiles)
        }
        try {
          const libraryTree = await getLibrary({ skipSync: true })
          mainWindow.instance?.webContents.send('library-tree-updated', libraryTree)
        } catch {}
        mixtapeWindow.open({
          playlistId: imported.playlistId,
          playlistName: imported.playlistName,
          playlistPath: imported.playlistPath,
          fitArrangement: true
        })
        return { ok: true, ...imported }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log.error('[mixtape-external-playlist] import failed', {
          playlistFilePath,
          error: message
        })
        return { ok: false, error: message }
      }
    }
  )
}
