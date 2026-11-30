import { BrowserWindow, dialog, ipcMain, type OpenDialogOptions } from 'electron'
import path from 'node:path'
import { TRACK_VERSION_STEM_IDS, type TrackVersionStemId } from '../../shared/trackVersions'
import {
  enqueueLibraryStemJob,
  getLibraryStemStatusSnapshot,
  cancelLibraryStemJob,
  type LibraryStemStatusSnapshot
} from '../services/libraryStemSeparationService'
import { readLibraryStemPreviewWaveform } from '../services/libraryStemPreviewWaveform'
import { exportLibraryStems } from '../services/libraryStemExport'
import { getStoreTrackDisplayName } from '../netease/library'

const normalizeText = (value: unknown, maxLen = 4000) => {
  if (typeof value !== 'string') return ''
  const normalized = value.trim()
  return normalized ? normalized.slice(0, maxLen) : ''
}

const toSafeFileName = (value: string) =>
  normalizeText(value, 160)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .trim() || 'stem'

const resolveStemPaths = (snapshot: LibraryStemStatusSnapshot) => ({
  vocal: snapshot.vocalPath,
  inst: snapshot.instPath,
  bass: snapshot.bassPath,
  drums: snapshot.drumsPath
})

export function registerLibraryStemHandlers() {
  ipcMain.handle(
    'library-stem:get-status',
    async (_event, payload?: { filePath?: unknown; model?: unknown }) => {
      return await getLibraryStemStatusSnapshot(normalizeText(payload?.filePath), payload?.model)
    }
  )

  ipcMain.handle(
    'library-stem:start',
    async (_event, payload?: { filePath?: unknown; model?: unknown }) => {
      return await enqueueLibraryStemJob({
        filePath: normalizeText(payload?.filePath),
        model: payload?.model
      })
    }
  )

  ipcMain.handle(
    'library-stem:cancel',
    async (_event, payload?: { filePath?: unknown; model?: unknown }) => {
      return await cancelLibraryStemJob({
        filePath: normalizeText(payload?.filePath),
        model: payload?.model
      })
    }
  )

  ipcMain.handle(
    'library-stem:preview-waveforms',
    async (_event, payload?: { filePath?: unknown; model?: unknown }) => {
      const snapshot = await getLibraryStemStatusSnapshot(
        normalizeText(payload?.filePath),
        payload?.model
      )
      if (snapshot.status !== 'ready') return { stems: {} }

      const stemPaths = resolveStemPaths(snapshot)
      const stems: Partial<Record<TrackVersionStemId, { peaks: number[] }>> = {}
      for (const stemId of TRACK_VERSION_STEM_IDS) {
        const stemPath = stemPaths[stemId]
        if (!stemPath) continue
        const waveform = await readLibraryStemPreviewWaveform(stemPath).catch(() => null)
        if (waveform) stems[stemId] = waveform
      }
      return { stems }
    }
  )

  ipcMain.handle(
    'library-stem:export',
    async (event, payload?: { filePath?: unknown; model?: unknown; stem?: unknown }) => {
      const filePath = normalizeText(payload?.filePath)
      const selectedStem = normalizeText(payload?.stem, 16)
      const selectedIds =
        selectedStem === 'all'
          ? TRACK_VERSION_STEM_IDS
          : TRACK_VERSION_STEM_IDS.filter((stemId) => stemId === selectedStem)
      if (!selectedIds.length) {
        throw new Error('STEM_EXPORT_INVALID_SELECTION')
      }

      const owner = BrowserWindow.fromWebContents(event.sender) || undefined
      const dialogOptions: OpenDialogOptions = {
        properties: ['openDirectory', 'createDirectory']
      }
      const selection = owner
        ? await dialog.showOpenDialog(owner, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions)
      if (selection.canceled || !selection.filePaths[0]) {
        return { canceled: true, exportedPaths: [] as string[] }
      }

      const snapshot = await getLibraryStemStatusSnapshot(filePath, payload?.model)
      if (snapshot.status !== 'ready') {
        throw new Error('STEM_EXPORT_NOT_READY')
      }
      const stemPaths = resolveStemPaths(snapshot)
      const stems = selectedIds.map((id) => {
        const filePath = stemPaths[id]
        if (!filePath) throw new Error('STEM_EXPORT_ASSET_MISSING')
        return { id, filePath }
      })

      // `.store` 里是 `<songId>.<ext>`，直接拿去命名只会得到一串数字；
      // 网易云曲目优先用「艺人 - 标题」，其他来源仍用原文件名。
      const sourceName = toSafeFileName(
        getStoreTrackDisplayName(snapshot.filePath) || path.parse(snapshot.filePath).name
      )
      const exportedPaths = await exportLibraryStems({
        sourceFilePath: snapshot.filePath,
        sourceName,
        destinationRoot: selection.filePaths[0],
        stems,
        separateFolder: selectedStem === 'all'
      })
      return { canceled: false, exportedPaths }
    }
  )
}
