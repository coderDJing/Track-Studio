import { app, ipcMain } from 'electron'
import path from 'node:path'
import type { PlayHistorySourceKind } from '../../shared/playHistory'
import { storedPlayHistoryTracks, syncPlayHistory } from '../services/playHistory/sync'

const storeFile = () => path.join(app.getPath('userData'), 'play-history.json')

const sourceKind = (value: unknown): PlayHistorySourceKind | null =>
  value === 'rekordbox' || value === 'serato' || value === 'traktor' || value === 'pioneerUsb'
    ? value
    : null

export const registerPlayHistoryHandlers = () => {
  ipcMain.handle('play-history:sync', async (_event, request: unknown) => {
    const body = request && typeof request === 'object' ? (request as Record<string, unknown>) : {}
    const kind = sourceKind(body.sourceKind)
    if (!kind) return { available: false, sourceId: '', imported: 0, skipped: 0, sessions: [] }
    const libraryType = body.libraryType === 'oneLibrary' ? 'oneLibrary' : 'deviceLibrary'
    return syncPlayHistory(
      {
        sourceKind: kind,
        sourcePath: String(body.sourcePath || ''),
        ...(kind === 'pioneerUsb' ? { libraryType } : {})
      },
      storeFile()
    )
  })

  ipcMain.handle('play-history:tracks', async (_event, request: unknown) => {
    const body = request && typeof request === 'object' ? (request as Record<string, unknown>) : {}
    return { tracks: await storedPlayHistoryTracks(storeFile(), String(body.key || '')) }
  })
}
