import { ipcMain } from 'electron'
import store from '../store'
import mainWindow from '../window/mainWindow'
import {
  initializeLibraryAtPath,
  type InitializeLibraryOptions
} from '../services/initializeLibrary'
import {
  beginLibrarySetup,
  clearLibrarySetup,
  clearLibrarySetupErrorHint,
  getLibrarySetupState,
  sendLibrarySetupState
} from '../librarySetupState'
import { isLibraryRelocateActive, hasLibraryRelocateJournalSync } from '../services/libraryRelocate'
import { persistLayoutConfig, mergeLayoutConfig } from '../layoutConfig'
import {
  stopCuratedLibraryLiveSync,
  syncCuratedLibraryLiveSync
} from '../curatedLibrarySync/liveSync'
import { cancelCuratedLibrarySync } from '../curatedLibrarySync/engine'

const persistMainWindowLayout = async () => {
  const win = mainWindow.instance
  if (!win || win.isDestroyed()) return
  const { width, height } = win.getNormalBounds()
  const next = mergeLayoutConfig(store.layoutConfig, {
    isMaxMainWin: !!win.isMaximized(),
    mainWindowWidth: width,
    mainWindowHeight: height
  })
  store.layoutConfig = next
  await persistLayoutConfig(next)
}

export const registerLibrarySetupHandlers = (): void => {
  let initializing = false
  ipcMain.handle('library-setup:getState', () => getLibrarySetupState())

  ipcMain.handle('library-setup:clearErrorHint', () => clearLibrarySetupErrorHint())

  ipcMain.handle('library-setup:cancel', () => {
    const current = getLibrarySetupState()
    if (initializing || !current.active || current.mode !== 'reselect') {
      return { ok: false as const }
    }
    const next = clearLibrarySetup()
    syncCuratedLibraryLiveSync()
    sendLibrarySetupState(mainWindow.instance)
    return { ok: true as const, state: next }
  })

  ipcMain.handle(
    'library-setup:init',
    async (_event, dirPath: string, options?: InitializeLibraryOptions) => {
      if (initializing) return { status: 'canceled' }
      initializing = true
      try {
        return await initializeLibraryAtPath(String(dirPath || '').trim(), options)
      } finally {
        initializing = false
      }
    }
  )

  ipcMain.handle('reSelectLibrary', async () => {
    if (isLibraryRelocateActive() || hasLibraryRelocateJournalSync()) return { ok: false }
    await persistMainWindowLayout()
    try {
      stopCuratedLibraryLiveSync()
      await cancelCuratedLibrarySync()
    } catch {}
    beginLibrarySetup({ mode: 'reselect' })
    sendLibrarySetupState(mainWindow.instance)
    return { ok: true }
  })
}
