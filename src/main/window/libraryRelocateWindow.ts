import { app, BrowserWindow } from 'electron'
import { is } from '@electron-toolkit/utils'
import path from 'node:path'
import { log } from '../log'
import { restrictExternalNavigation } from './externalNavigation'
import { PRODUCT_DISPLAY_NAME } from '@shared/productBrand'
import type { LibraryRelocateProgress } from '../services/libraryRelocate'

type BrowserWindowWithVisualEffect = BrowserWindow & {
  setVisualEffectMaterial?: (material: string) => void
}

const READY_TIMEOUT_MS = 15_000

let relocateWindow: BrowserWindow | null = null
let latestProgress: LibraryRelocateProgress | null = null
let canClose = false

const sendProgress = () => {
  if (!relocateWindow || relocateWindow.isDestroyed()) return
  relocateWindow.webContents.send('library-relocate:progress', latestProgress)
}

const createWindow = async (): Promise<BrowserWindow> => {
  if (relocateWindow && !relocateWindow.isDestroyed()) {
    if (relocateWindow.isMinimized()) relocateWindow.restore()
    relocateWindow.focus()
    sendProgress()
    return relocateWindow
  }

  canClose = false
  const target = new BrowserWindow({
    resizable: false,
    width: 640,
    height: 430,
    frame: process.platform === 'darwin' ? true : false,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : undefined,
    transparent: false,
    show: false,
    title: PRODUCT_DISPLAY_NAME,
    backgroundColor: '#000000',
    maximizable: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index'),
      sandbox: false,
      backgroundThrottling: false
    }
  })
  relocateWindow = target

  if (process.platform === 'darwin') {
    try {
      target.setVibrancy('under-window')
    } catch {}
    try {
      ;(target as BrowserWindowWithVisualEffect).setVisualEffectMaterial?.('under-window')
    } catch {}
  }

  if (!app.isPackaged && process.env.FRKB_OPEN_DEVTOOLS === '1') {
    target.webContents.openDevTools()
  }
  restrictExternalNavigation(target.webContents)

  target.on('close', (event) => {
    if (!canClose) event.preventDefault()
  })
  target.on('closed', () => {
    if (relocateWindow === target) {
      relocateWindow = null
      canClose = true
    }
  })
  target.webContents.on('did-finish-load', () => {
    if (relocateWindow === target) sendProgress()
  })

  await new Promise<void>((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null

    const cleanupWaitListeners = () => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      target.off('ready-to-show', handleReady)
      target.off('closed', handleClosedBeforeReady)
      if (!target.isDestroyed()) {
        target.webContents.off('did-fail-load', handleDidFailLoad)
      }
    }

    const failBeforeReady = (error: unknown) => {
      if (settled) return
      settled = true
      cleanupWaitListeners()
      log.error('[library-relocate] 移动进度窗口加载失败', error)
      if (relocateWindow === target) {
        relocateWindow = null
        canClose = true
      }
      try {
        if (!target.isDestroyed()) target.destroy()
      } catch {}
      reject(error instanceof Error ? error : new Error(String(error || '移动进度窗口加载失败')))
    }

    const handleReady = () => {
      if (settled) return
      settled = true
      cleanupWaitListeners()
      if (relocateWindow !== target || target.isDestroyed()) {
        reject(new Error('移动进度窗口在就绪前已关闭'))
        return
      }
      target.show()
      sendProgress()
      resolve()
    }

    const handleDidFailLoad = (
      _event: unknown,
      code: number,
      desc: string,
      url: string,
      isMainFrame: boolean
    ) => {
      if (!isMainFrame || code === -3) return
      failBeforeReady(new Error(`did-fail-load (${code}): ${desc} (${url})`))
    }

    const handleClosedBeforeReady = () => {
      failBeforeReady(new Error('移动进度窗口在就绪前已关闭'))
    }

    target.webContents.on('render-process-gone', (_event, details) => {
      log.error('[library-relocate] render-process-gone', details)
      if (!settled) {
        failBeforeReady(new Error(`render-process-gone: ${details?.reason || 'unknown'}`))
        return
      }
      if (relocateWindow === target) {
        relocateWindow = null
        canClose = true
        try {
          if (!target.isDestroyed()) target.destroy()
        } catch {}
      }
    })

    target.once('ready-to-show', handleReady)
    target.once('closed', handleClosedBeforeReady)
    target.webContents.on('did-fail-load', handleDidFailLoad)
    timer = setTimeout(() => {
      failBeforeReady(new Error('移动进度窗口加载超时'))
    }, READY_TIMEOUT_MS)

    const loadPromise =
      is.dev && process.env.ELECTRON_RENDERER_URL
        ? target.loadURL(`${process.env.ELECTRON_RENDERER_URL}/libraryRelocate.html`)
        : target.loadFile(path.join(__dirname, '../renderer/libraryRelocate.html'))
    void loadPromise.catch(failBeforeReady)

    if (target.isVisible()) {
      handleReady()
    }
  })

  return target
}

const setProgress = (progress: LibraryRelocateProgress | null) => {
  latestProgress = progress
  sendProgress()
}

const closeWindow = () => {
  const target = relocateWindow
  relocateWindow = null
  latestProgress = null
  canClose = true
  if (!target || target.isDestroyed()) return
  try {
    target.setClosable(true)
  } catch {}
  try {
    target.hide()
    target.destroy()
  } catch {}
}

export default {
  get instance() {
    return relocateWindow
  },
  get progress() {
    return latestProgress
  },
  createWindow,
  setProgress,
  closeWindow
}
