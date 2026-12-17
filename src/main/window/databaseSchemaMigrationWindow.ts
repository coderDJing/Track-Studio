import { app, BrowserWindow, dialog, ipcMain, type IpcMainEvent } from 'electron'
import { is } from '@electron-toolkit/utils'
import path from 'node:path'
import { log } from '../log'
import { type LibrarySchemaV36MigrationProgress } from '../librarySchemaV36Migration'
import { restrictExternalNavigation } from './externalNavigation'
import { PRODUCT_DISPLAY_NAME } from '@shared/productBrand'

let databaseSchemaMigrationWindow: BrowserWindow | null = null
let schemaMigrationProgress: LibrarySchemaV36MigrationProgress | null = null
let canClose = false

const sendProgress = () => {
  if (!databaseSchemaMigrationWindow || databaseSchemaMigrationWindow.isDestroyed()) return
  databaseSchemaMigrationWindow.webContents.send(
    'databaseInitWindow-schemaMigrationProgress',
    schemaMigrationProgress
  )
}

const createWindow = () => {
  if (databaseSchemaMigrationWindow && !databaseSchemaMigrationWindow.isDestroyed()) {
    if (databaseSchemaMigrationWindow.isMinimized()) databaseSchemaMigrationWindow.restore()
    databaseSchemaMigrationWindow.focus()
    sendProgress()
    return
  }

  canClose = schemaMigrationProgress?.phase === 'failed'
  const target = new BrowserWindow({
    width: 500,
    height: 300,
    minWidth: 500,
    minHeight: 300,
    useContentSize: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    frame: process.platform === 'darwin' ? true : false,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : undefined,
    transparent: false,
    show: false,
    title: PRODUCT_DISPLAY_NAME,
    backgroundColor: '#000000',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index'),
      sandbox: false,
      backgroundThrottling: false
    }
  })
  databaseSchemaMigrationWindow = target

  if (!app.isPackaged && process.env.FRKB_OPEN_DEVTOOLS === '1') {
    target.webContents.openDevTools()
  }
  restrictExternalNavigation(target.webContents)

  const handleLoadFailure = (reason: string, detail: unknown) => {
    log.error(`[schema-migration-window] ${reason}`, detail)
    if (databaseSchemaMigrationWindow !== target) return
    const failedProgress =
      schemaMigrationProgress?.phase === 'failed' ? schemaMigrationProgress : null
    canClose = true
    databaseSchemaMigrationWindow = null
    ipcMain.removeListener('databaseSchemaMigrationWindow-close', closeFailedMigration)
    try {
      if (!target.isDestroyed()) target.destroy()
    } catch {}
    if (failedProgress) {
      try {
        dialog.showErrorBox(
          PRODUCT_DISPLAY_NAME,
          failedProgress.message || '数据库升级失败，请检查日志后重试。'
        )
      } catch {}
    }
  }

  target.webContents.on('did-fail-load', (_event, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return
    handleLoadFailure('did-fail-load', `${code}: ${desc} (${url})`)
  })
  target.webContents.on('render-process-gone', (_event, details) => {
    handleLoadFailure('render-process-gone', details?.reason || details)
  })

  const loadPromise =
    is.dev && process.env.ELECTRON_RENDERER_URL
      ? target.loadURL(
          `${process.env.ELECTRON_RENDERER_URL}/databaseInit.html?mode=schema-migration`
        )
      : target.loadFile(path.join(__dirname, '../renderer/databaseInit.html'), {
          query: { mode: 'schema-migration' }
        })
  void loadPromise.catch((error) => handleLoadFailure('load-failed', error))

  target.on('ready-to-show', () => {
    if (databaseSchemaMigrationWindow !== target) return
    target.show()
    sendProgress()
  })
  target.on('close', (event) => {
    if (!canClose) event.preventDefault()
  })
  ipcMain.on('databaseSchemaMigrationWindow-close', closeFailedMigration)
  target.on('closed', () => {
    ipcMain.removeListener('databaseSchemaMigrationWindow-close', closeFailedMigration)
    if (databaseSchemaMigrationWindow === target) {
      databaseSchemaMigrationWindow = null
      schemaMigrationProgress = null
      canClose = false
    }
  })
}

const setSchemaMigrationProgress = (progress: LibrarySchemaV36MigrationProgress | null) => {
  schemaMigrationProgress = progress
  if (progress?.phase === 'failed') canClose = true
  sendProgress()
}

const close = () => {
  if (!databaseSchemaMigrationWindow || databaseSchemaMigrationWindow.isDestroyed()) return
  canClose = true
  databaseSchemaMigrationWindow.close()
}

const hasFailedMigration = () => schemaMigrationProgress?.phase === 'failed'

const closeFailedMigration = (event: IpcMainEvent) => {
  if (event.sender === databaseSchemaMigrationWindow?.webContents && hasFailedMigration()) close()
}

export default {
  get instance() {
    return databaseSchemaMigrationWindow
  },
  createWindow,
  setSchemaMigrationProgress,
  hasFailedMigration,
  close
}
