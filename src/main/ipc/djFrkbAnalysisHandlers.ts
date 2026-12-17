import { ipcMain } from 'electron'
import path from 'node:path'
import {
  parseDjFrkbSource,
  registerDjFrkbContexts,
  resolveDjFrkbSource
} from '../services/djLibraryFrkbAnalysis/source'
import {
  clearDjFrkbSource,
  scheduleDjFrkbSourceVerify,
  summarizeDjFrkbSource
} from '../services/djLibraryFrkbAnalysis/cleanup'
import {
  dropDjFrkbFields,
  restoreDjFrkbTracks
} from '../services/djLibraryFrkbAnalysis/writeBackCache'
import type { DjFrkbWriteBackField } from '../../shared/djFrkbAnalysis'

const parseFilePaths = (value: unknown) =>
  Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter((item) => item && path.isAbsolute(item))
    : []

const parseFields = (value: unknown): DjFrkbWriteBackField[] =>
  Array.isArray(value)
    ? value.filter((item): item is DjFrkbWriteBackField => item === 'grid' || item === 'key')
    : []

export function registerDjFrkbAnalysisHandlers() {
  // 用户主动发起重新分析前调用：校验 U 盘可写并登记随盘分析上下文，分析结果才会落到 <U盘>/.frkb/analysis/。
  ipcMain.handle(
    'dj-frkb-analysis:prepare',
    async (_event, rawSource: unknown, rawPaths: unknown) => {
      const source = parseDjFrkbSource(rawSource)
      if (!source) return { ok: false, registered: 0, error: 'invalid-source' }
      const resolved = await resolveDjFrkbSource(source, { requireWritableDir: true })
      if (!resolved) return { ok: false, registered: 0, error: 'usb-unavailable' }
      const registered = registerDjFrkbContexts(resolved, parseFilePaths(rawPaths))
      return { ok: true, registered }
    }
  )

  ipcMain.handle('dj-frkb-analysis:summary', async (_event, rawSource: unknown) => {
    const source = parseDjFrkbSource(rawSource)
    return source ? summarizeDjFrkbSource(source) : { count: 0, bytes: 0 }
  })

  ipcMain.handle('dj-frkb-analysis:clear', async (event, rawSource: unknown) => {
    const source = parseDjFrkbSource(rawSource)
    if (!source) return { ok: false, removed: 0, error: 'invalid-source' }
    try {
      const { ok, removed, removedFilePaths, error } = await clearDjFrkbSource(source)
      if (ok && !event.sender.isDestroyed()) {
        for (const filePath of removedFilePaths) {
          event.sender.send('song-waveform-updated', { filePath })
        }
      }
      return { ok, removed, error }
    } catch (error) {
      return {
        ok: false,
        removed: 0,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  })

  ipcMain.handle('dj-frkb-analysis:verify', async (_event, rawSource: unknown) => {
    const source = parseDjFrkbSource(rawSource)
    if (source) scheduleDjFrkbSourceVerify(source, true)
    return { ok: Boolean(source) }
  })

  ipcMain.handle(
    'dj-frkb-analysis:drop-fields',
    async (_event, rawSource: unknown, filePath: unknown, rawFields: unknown) => {
      const source = parseDjFrkbSource(rawSource)
      const fields = parseFields(rawFields)
      if (!source || typeof filePath !== 'string' || !path.isAbsolute(filePath) || !fields.length)
        return { ok: false }
      return { ok: await dropDjFrkbFields(source, filePath, fields) }
    }
  )

  ipcMain.handle(
    'dj-frkb-analysis:restore-tracks',
    async (event, rawSource: unknown, rawPaths: unknown) => {
      const source = parseDjFrkbSource(rawSource)
      const paths = parseFilePaths(rawPaths)
      if (!source || !paths.length) return { ok: false, removed: 0 }
      try {
        const result = await restoreDjFrkbTracks(source, paths)
        if (result.ok && !event.sender.isDestroyed()) {
          for (const filePath of result.removedFilePaths) {
            event.sender.send('song-waveform-updated', { filePath })
          }
        }
        return { ok: result.ok, removed: result.removedFilePaths.length, error: result.error }
      } catch (error) {
        return {
          ok: false,
          removed: 0,
          error: error instanceof Error ? error.message : String(error)
        }
      }
    }
  )
}
