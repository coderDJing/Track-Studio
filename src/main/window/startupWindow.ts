import { app, BrowserWindow, nativeTheme } from 'electron'
import { is } from '@electron-toolkit/utils'
import path = require('path')
import { PRODUCT_DISPLAY_NAME } from '@shared/productBrand'
import store from '../store'
import { log } from '../log'

type StartupStage =
  | 'starting'
  | 'checking-library'
  | 'recovering-library'
  | 'preparing-library'
  | 'loading-fingerprints'
  | 'opening-main-window'
  | 'selecting-library'

type StartupState = {
  message: string
  theme: 'dark' | 'light'
  version: string
}

const startupMessages: Record<StartupStage, { zhCN: string; enUS: string }> = {
  starting: {
    zhCN: '正在启动 Track Studio…',
    enUS: 'Starting Track Studio…'
  },
  'checking-library': {
    zhCN: '正在检查音乐库…',
    enUS: 'Checking music library…'
  },
  'recovering-library': {
    zhCN: '正在检查并迁移音乐库数据…',
    enUS: 'Checking and migrating music library data…'
  },
  'preparing-library': {
    zhCN: '正在准备音乐库…',
    enUS: 'Preparing music library…'
  },
  'loading-fingerprints': {
    zhCN: '正在读取音乐库索引…',
    enUS: 'Loading music library index…'
  },
  'opening-main-window': {
    zhCN: '正在打开主界面…',
    enUS: 'Opening main window…'
  },
  'selecting-library': {
    zhCN: '正在打开音乐库设置…',
    enUS: 'Opening music library settings…'
  }
}

let startupWindow: BrowserWindow | null = null
let currentStage: StartupStage = 'starting'
let canSendState = false

const resolveState = (): StartupState => {
  const language = store.settingConfig?.language === 'enUS' ? 'enUS' : 'zhCN'
  const configuredTheme = store.settingConfig?.themeMode
  const theme =
    configuredTheme === 'light' || (configuredTheme !== 'dark' && !nativeTheme.shouldUseDarkColors)
      ? 'light'
      : 'dark'
  return {
    message: startupMessages[currentStage][language],
    theme,
    version: app.getVersion()
  }
}

const sendState = () => {
  if (!canSendState || !startupWindow || startupWindow.isDestroyed()) return
  startupWindow.webContents.send('startup:state', resolveState())
}

const createWindow = (): void => {
  if (startupWindow && !startupWindow.isDestroyed()) return

  currentStage = 'starting'
  canSendState = false
  const target = new BrowserWindow({
    width: 460,
    height: 160,
    resizable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    frame: false,
    show: false,
    backgroundColor: resolveState().theme === 'light' ? '#f7f7f7' : '#181818',
    title: PRODUCT_DISPLAY_NAME,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index'),
      sandbox: false,
      backgroundThrottling: false
    }
  })
  startupWindow = target
  let loadFailed = false
  const failed = (error: unknown) => {
    if (startupWindow !== target || loadFailed) return
    loadFailed = true
    canSendState = false
    log.error('[startup-window] 启动画面加载失败', error)
    target.hide()
  }
  target.webContents.on('render-process-gone', (_event, details) => failed(details))
  target.webContents.on('did-finish-load', () => {
    if (startupWindow !== target || loadFailed) return
    canSendState = true
    sendState()
  })
  target.once('ready-to-show', () => {
    if (startupWindow === target && !loadFailed) target.show()
  })
  target.once('closed', () => {
    if (startupWindow === target) {
      startupWindow = null
      canSendState = false
    }
  })
  const rendererUrl = process.env.ELECTRON_RENDERER_URL
  const load =
    is.dev && rendererUrl
      ? target.loadURL(`${rendererUrl}/startup.html`)
      : target.loadFile(path.join(__dirname, '../renderer/startup.html'))
  void load.catch(failed)
}

const setStage = (stage: StartupStage): void => {
  currentStage = stage
  sendState()
}

const closeWindow = (): void => {
  const target = startupWindow
  startupWindow = null
  canSendState = false
  if (!target || target.isDestroyed()) return
  target.hide()
  target.destroy()
}

export default {
  closeWindow,
  createWindow,
  setStage
}
