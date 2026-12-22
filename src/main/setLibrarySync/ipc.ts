import { app, ipcMain } from 'electron'
import type { SetSyncEnableResult } from '../../shared/setLibrarySync'
import {
  cancelSetLibrarySync,
  clearSetLibrarySyncConflicts,
  enqueueSetLibrarySync,
  getSetLibrarySyncStatus,
  startSetLibrarySync
} from './engine'
import { isSetLibrarySyncEnabled, setSetLibrarySyncEnabled } from './state'
import { setSyncUserKey } from './api'

export function registerSetLibrarySyncIpc(): void {
  ipcMain.handle('setLibrarySync/getState', () => ({
    enabled: isSetLibrarySyncEnabled(),
    status: getSetLibrarySyncStatus()
  }))
  ipcMain.handle('setLibrarySync/setEnabled', (_event, value: unknown): SetSyncEnableResult => {
    if (typeof value !== 'boolean') throw new Error('SET_SYNC_INVALID_ENABLED')
    if (value && !setSyncUserKey()) {
      return { enabled: isSetLibrarySyncEnabled(), error: 'SET_SYNC_USER_KEY_REQUIRED' }
    }
    setSetLibrarySyncEnabled(value)
    if (value) void enqueueSetLibrarySync()
    else {
      cancelSetLibrarySync()
      clearSetLibrarySyncConflicts()
    }
    return { enabled: value }
  })
  ipcMain.handle('setLibrarySync/start', (_event, decision?: unknown) => {
    if (decision === undefined) return enqueueSetLibrarySync()
    if (!decision || typeof decision !== 'object' || Array.isArray(decision))
      throw new Error('SET_SYNC_INVALID_RESOLUTION')
    const { resolution, conflictToken, choices } = decision as Record<string, unknown>
    if (
      (resolution !== 'local' && resolution !== 'cloud') ||
      typeof conflictToken !== 'string' ||
      !/^[a-f0-9]{64}$/.test(conflictToken)
    )
      throw new Error('SET_SYNC_INVALID_RESOLUTION')
    if (
      choices !== undefined &&
      (!choices ||
        typeof choices !== 'object' ||
        Array.isArray(choices) ||
        Object.entries(choices).some(
          ([key, side]) =>
            !/^[a-f0-9-]{36}\/hotCue\.[0-7]$/i.test(key) || (side !== 'local' && side !== 'cloud')
        ))
    )
      throw new Error('SET_SYNC_INVALID_RESOLUTION')
    return enqueueSetLibrarySync({
      resolution,
      conflictToken,
      choices: choices as Record<string, 'local' | 'cloud'> | undefined
    })
  })
  ipcMain.handle('setLibrarySync/cancel', () => cancelSetLibrarySync())
  void app.whenReady().then(startSetLibrarySync)
}
