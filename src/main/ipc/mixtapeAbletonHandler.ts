import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import fs from 'node:fs/promises'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { log } from '../log'
import {
  buildAbletonLiveSetXml,
  type AbletonExportProjectInput
} from '../../shared/mixtapeAbletonExport'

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
}
