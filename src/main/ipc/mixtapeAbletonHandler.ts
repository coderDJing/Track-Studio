import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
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
}
