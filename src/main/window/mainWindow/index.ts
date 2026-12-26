import { getFileManagerCopy } from '@shared/fileManagerLabels'
import { PRODUCT_DISPLAY_NAME } from '@shared/productBrand'
import {
  app,
  shell,
  BrowserWindow,
  dialog,
  ipcMain,
  globalShortcut,
  nativeImage,
  Notification
} from 'electron'
import { is } from '@electron-toolkit/utils'
import icon from '../../../../resources/icon.png?asset'
import path = require('path')
import fs = require('fs-extra')
import store from '../../store'
import { log } from '../../log'
import appUpdateService from '../../services/appUpdateService'
import { registerAudioDecodeHandlers } from './audioDecodeHandlers'
import { registerFingerprintHandlers } from './fingerprintHandlers'
import { registerImportHandlers } from './importHandlers'
import { registerAutoImportHandlers } from '../../ipc/autoImportHandlers'
import { registerMainWindowFilesystemHandlers } from './mainWindowFilesystemHandlers'
import { registerAudioConversionHandlers } from './audioConversionHandlers'
import { registerSetListHandlers } from '../../ipc/setListHandlers'
import { registerSetPackageHandlers } from '../../ipc/setPackageHandlers'
import { isLibraryMergeActive } from '../../services/libraryMerge'
import { createProgressSender } from './progress'
import { startLibraryTreeWatcher, stopLibraryTreeWatcher } from '../../libraryTreeWatcher'
import {
  notifyPlaybackStateChange,
  startKeyAnalysisBackground
} from '../../services/keyAnalysisQueue'
import { horizontalBrowseTransportBridge } from '../../ipc/horizontalBrowseTransportBridge'
import type { ISettingConfig, PlayerGlobalShortcutAction } from 'src/types/globals'
import {
  PLAYER_GLOBAL_SHORTCUT_ACTIONS,
  buildSeekPercentAccelerators,
  isPlayerGlobalShortcutAction,
  parseSeekPercentModifierInput,
  sanitizePlayerGlobalShortcuts,
  validateGlobalAccelerator,
  type PlayerGlobalShortcutIpcPayload,
  type ShortcutChangeResult
} from '../../../shared/playerGlobalShortcuts'
import {
  MAIN_WINDOW_MIN_HEIGHT,
  MAIN_WINDOW_MIN_WIDTH,
  mergeLayoutConfig,
  persistLayoutConfigSync
} from '../../layoutConfig'
import { persistSettingConfig, queueSettingUpdate } from '../../settingsPersistence'
import { createShortcutRegistration } from './shortcutRegistration'
import {
  WINDOW_SCREENSHOT_SHORTCUT,
  isWindowScreenshotFeatureAvailable
} from '../../../shared/windowScreenshotFeature'
import { restrictExternalNavigation } from '../externalNavigation'
import startupWindow from '../startupWindow'
import { attachMainWindowResponsivenessDiagnostics } from './responsivenessDiagnostics'
import miniPlayerWindow from '../miniPlayerWindow'
import { getLibrarySetupState, isLibrarySetupActive } from '../../librarySetupState'

let mainWindow: BrowserWindow | null = null
const getMainWindow = () => mainWindow
const sendProgress = createProgressSender(getMainWindow)
let sharedHandlersRegistered = false
let stopAutoImport: (() => void) | undefined

const stopHorizontalBrowseTransportForMainWindowClose = () => {
  try {
    horizontalBrowseTransportBridge.reset()
  } catch (error) {
    log.error('[main-window] close 时停止 native transport 失败', error)
  }
  notifyPlaybackStateChange(false)
}

const transparentDragIcon = nativeImage.createFromDataURL(
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQImWNgYGD4DwABBAEAHFqRSgAAAABJRU5ErkJggg=='
)
const externalDragFileIconCache = new Map<
  string,
  ReturnType<typeof nativeImage.createFromDataURL>
>()

const resolveExternalDragIconCacheKey = (filePath: string) => {
  const parsedPath = path.parse(filePath)
  const normalizedExt = parsedPath.ext.toLowerCase()
  if (normalizedExt) {
    return `${process.platform}:ext:${normalizedExt}`
  }
  return `${process.platform}:file:${parsedPath.base.toLowerCase()}`
}

const resolveExternalDragIcon = async (filePath: string) => {
  const cacheKey = resolveExternalDragIconCacheKey(filePath)
  const cachedIcon = externalDragFileIconCache.get(cacheKey)
  if (cachedIcon && !cachedIcon.isEmpty()) {
    return cachedIcon
  }
  try {
    const fileIcon = await app.getFileIcon(filePath, { size: 'normal' })
    if (!fileIcon.isEmpty()) {
      externalDragFileIconCache.set(cacheKey, fileIcon)
      return fileIcon
    }
  } catch {}
  return transparentDragIcon
}

const normalizeExistingExternalDragPaths = (rawPaths: unknown): string[] => {
  const sourcePaths = Array.isArray(rawPaths) ? rawPaths : []
  const existingPaths: string[] = []
  for (const filePath of sourcePaths) {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      continue
    }
    const normalized = path.normalize(filePath)
    if (fs.existsSync(normalized)) {
      existingPaths.push(normalized)
    }
  }
  return existingPaths
}
const windowShortcut = createShortcutRegistration(globalShortcut, process.platform)
const playbackShortcuts = new Map(
  PLAYER_GLOBAL_SHORTCUT_ACTIONS.map((action) => [
    action,
    createShortcutRegistration(globalShortcut, process.platform)
  ])
)
const seekShortcuts = createShortcutRegistration(globalShortcut, process.platform)
const screenshotShortcuts = createShortcutRegistration(globalShortcut, process.platform)
const screenshotCss = `
  html,
  body,
  #app {
    background-color: var(--bg, #111111) !important;
  }
`
let screenshotInProgress = false

const toggleMainWindowVisibility = () => {
  if (!mainWindow) return
  if (!mainWindow.isFocused()) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore()
    }
    mainWindow.focus()
    return
  }
  mainWindow.minimize()
}

const handleGlobalCallShortcut = () => {
  if (miniPlayerWindow.isPinnedOpen()) {
    miniPlayerWindow.focusExisting()
    return
  }
  toggleMainWindowVisibility()
}

const isWindowScreenshotFeatureEnabledForBuild = () =>
  isWindowScreenshotFeatureAvailable({
    platform: process.platform,
    isDev: is.dev,
    version: app.getVersion()
  })

const getWindowScreenshotShortcut = () =>
  isWindowScreenshotFeatureEnabledForBuild() ? WINDOW_SCREENSHOT_SHORTCUT : ''

const isWindowScreenshotShortcutEnabled = () =>
  store.settingConfig.enableWindowScreenshotShortcut !== false

const sendPlayerGlobalShortcut = (payload: PlayerGlobalShortcutIpcPayload) => {
  try {
    mainWindow?.webContents.send('player/global-shortcut', payload)
  } catch {}
}

const stageWindowShortcut = (accelerator: string) =>
  windowShortcut.stage(accelerator ? [{ accelerator, onPress: handleGlobalCallShortcut }] : [])

const stagePlaybackShortcut = (action: PlayerGlobalShortcutAction, accelerator: string) =>
  playbackShortcuts
    .get(action)!
    .stage([{ accelerator, onPress: () => sendPlayerGlobalShortcut({ action }) }])

const stageSeekShortcuts = (modifier: string) =>
  seekShortcuts.stage(
    buildSeekPercentAccelerators(modifier).map(({ accelerator, percent, optional }) => ({
      accelerator,
      optional,
      onPress: () => sendPlayerGlobalShortcut({ action: 'seekPercent', percent })
    }))
  )

const syncGlobalShortcuts = (owner: BrowserWindow, includeWindow: boolean) =>
  queueSettingUpdate(() => {
    if (mainWindow !== owner || owner.isDestroyed()) return
    if (includeWindow) {
      const result = stageWindowShortcut(store.settingConfig.globalCallShortcut)
      if (result.success) result.commit()
    }
    if (!isLibrarySetupActive()) {
      const config = sanitizePlayerGlobalShortcuts(store.settingConfig.playerGlobalShortcuts)
      for (const action of PLAYER_GLOBAL_SHORTCUT_ACTIONS) {
        const result = stagePlaybackShortcut(action, config[action])
        if (result.success) result.commit()
      }
      const result = stageSeekShortcuts(config.seekPercentModifier)
      if (result.success) result.commit()
    }
    if (includeWindow) syncWindowScreenshotShortcut()
  })

type ShortcutSettings = Pick<ISettingConfig, 'globalCallShortcut' | 'playerGlobalShortcuts'>
type StagedShortcut = ReturnType<ReturnType<typeof createShortcutRegistration>['stage']>

const updateGlobalShortcut = (
  owner: BrowserWindow | null,
  stage: () => StagedShortcut,
  update: () => Partial<ShortcutSettings>
): Promise<ShortcutChangeResult> =>
  queueSettingUpdate(async () => {
    if (!owner || mainWindow !== owner || owner.isDestroyed()) {
      return { success: false, reason: 'unavailable' }
    }
    const result = stage()
    if (!result.success) return result
    try {
      const changes = update()
      await persistSettingConfig({ ...store.settingConfig, ...changes })
      Object.assign(store.settingConfig, changes)
      result.commit()
      return { success: true }
    } catch (error) {
      result.rollback()
      log.error('[shortcut] could not save global shortcut', error)
      return { success: false, reason: 'save' }
    }
  })

const formatScreenshotTimestamp = () => {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

const getScreenshotOutputDir = () => {
  return app.getPath('desktop')
}

const showWindowScreenshotNotification = (params: {
  kind: 'success' | 'error'
  outputPath?: string
  errorMessage?: string
}) => {
  if (!Notification.isSupported()) return
  const isEnglish = store.settingConfig?.language === 'enUS'
  const outputPath = String(params.outputPath || '').trim()
  const errorMessage = String(params.errorMessage || '').trim()
  const title =
    params.kind === 'success'
      ? isEnglish
        ? 'Window screenshot saved'
        : '窗口截图已保存'
      : isEnglish
        ? 'Window screenshot failed'
        : '窗口截图失败'
  const body =
    params.kind === 'success'
      ? isEnglish
        ? outputPath
          ? getFileManagerCopy('en-US', process.platform).screenshotSaved.replace(
              '{path}',
              () => outputPath
            )
          : 'Saved successfully.'
        : outputPath
          ? getFileManagerCopy('zh-CN', process.platform).screenshotSaved.replace(
              '{path}',
              () => outputPath
            )
          : '截图已保存。'
      : isEnglish
        ? errorMessage || 'Unknown error.'
        : errorMessage || '未知错误。'
  try {
    const notification = new Notification({
      title,
      body,
      silent: false
    })
    if (params.kind === 'success' && outputPath) {
      notification.on('click', () => {
        try {
          shell.showItemInFolder(outputPath)
        } catch {}
      })
    }
    notification.show()
  } catch {}
}

const captureFocusedWindowScreenshot = async () => {
  if (!isWindowScreenshotFeatureEnabledForBuild() || screenshotInProgress) return
  const targetWindow = BrowserWindow.getFocusedWindow()
  if (!targetWindow || targetWindow.isDestroyed()) return
  screenshotInProgress = true
  let cssKey: string | null = null
  try {
    cssKey = await targetWindow.webContents.insertCSS(screenshotCss)
  } catch {}
  try {
    await targetWindow.webContents.executeJavaScript(
      'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
      true
    )
  } catch {}
  try {
    const image = await targetWindow.webContents.capturePage()
    const outputDir = getScreenshotOutputDir()
    await fs.ensureDir(outputDir)
    const outputPath = path.join(outputDir, `frkb-${formatScreenshotTimestamp()}.png`)
    await fs.outputFile(outputPath, image.toPNG())
    showWindowScreenshotNotification({
      kind: 'success',
      outputPath
    })
  } catch (error) {
    log.error('[screenshot] failed', error)
    showWindowScreenshotNotification({
      kind: 'error',
      errorMessage: error instanceof Error ? error.message : String(error || '')
    })
  } finally {
    if (cssKey) {
      try {
        await targetWindow.webContents.removeInsertedCSS(cssKey)
      } catch {}
    }
    screenshotInProgress = false
  }
}

export const syncWindowScreenshotShortcut = () => {
  const accelerator = getWindowScreenshotShortcut()
  const enabled =
    mainWindow && !mainWindow.isDestroyed() && accelerator && isWindowScreenshotShortcutEnabled()
  const result = screenshotShortcuts.stage(
    enabled ? [{ accelerator, onPress: () => void captureFocusedWindowScreenshot() }] : []
  )
  if (result.success) result.commit()
}

function ensureSharedHandlersRegistered() {
  if (sharedHandlersRegistered) return
  miniPlayerWindow.bind({ getMainWindow })
  registerAudioDecodeHandlers(getMainWindow)
  registerFingerprintHandlers({ sendProgress, getWindow: getMainWindow })
  const runAutoImport = registerImportHandlers(sendProgress, getMainWindow)
  stopAutoImport = registerAutoImportHandlers(runAutoImport, getMainWindow)
  registerMainWindowFilesystemHandlers(getMainWindow)
  registerAudioConversionHandlers(getMainWindow)
  registerSetListHandlers()
  registerSetPackageHandlers(getMainWindow)
  sharedHandlersRegistered = true
}

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return
  ensureSharedHandlersRegistered()

  mainWindow = new BrowserWindow({
    width: store.layoutConfig.mainWindowWidth,
    height: store.layoutConfig.mainWindowHeight,
    minWidth: MAIN_WINDOW_MIN_WIDTH,
    minHeight: MAIN_WINDOW_MIN_HEIGHT,
    frame: process.platform === 'darwin' ? true : false,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : undefined,
    transparent: false,
    show: false,
    backgroundColor: '#000000',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index'),
      sandbox: false,
      backgroundThrottling: false
    }
  })

  if (process.platform === 'darwin') {
    try {
      mainWindow.setVibrancy('under-window')
    } catch {}
  }

  if (is.dev && process.env.FRKB_OPEN_DEVTOOLS === '1') {
    mainWindow.webContents.openDevTools()
  }
  startLibraryTreeWatcher(mainWindow)

  // 统一下载卡片的更新状态只推主窗口，避免再为更新单开窗口。
  appUpdateService.setUpdateEventSender((channel, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send(channel, payload)
    }
  })

  let mainWindowReady = false
  let mainWindowLoadFailed = false
  let backgroundAnalysisTimer: ReturnType<typeof setTimeout> | null = null
  const handleMainWindowFailure = (reason: string, detail: unknown) => {
    log.error(`[main-window] ${reason}`, detail)
    if (mainWindowReady || mainWindowLoadFailed) return
    mainWindowLoadFailed = true
    startupWindow.closeWindow()
    try {
      dialog.showErrorBox(
        PRODUCT_DISPLAY_NAME,
        `${PRODUCT_DISPLAY_NAME} 界面加载失败，请重启应用。\n${
          detail instanceof Error ? detail.message : String(detail || reason)
        }`
      )
    } catch {}
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.destroy()
      } catch {}
    }
  }

  mainWindow.on('ready-to-show', () => {
    mainWindowReady = true
    if (store.layoutConfig.isMaxMainWin) {
      mainWindow?.maximize()
    }
    mainWindow?.show()
    startupWindow.closeWindow()
    if (mainWindow) void syncGlobalShortcuts(mainWindow, true)
  })

  restrictExternalNavigation(mainWindow.webContents)
  attachMainWindowResponsivenessDiagnostics(mainWindow, {
    isAuxiliaryWindowVisible: () => miniPlayerWindow.isVisible()
  })

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if ((input.control || input.meta) && input.key.toLowerCase() === 'w') {
      event.preventDefault()
    }
  })

  ipcMain.on('startExternalSongDrag', (event, payload: { filePaths?: string[] }) => {
    const rawPaths = Array.isArray(payload?.filePaths) ? payload.filePaths : []
    void (async () => {
      if (rawPaths.length === 0) {
        return
      }
      const existingPaths = normalizeExistingExternalDragPaths(payload?.filePaths)
      if (existingPaths.length === 0) {
        return
      }
      try {
        const dragIcon = await resolveExternalDragIcon(existingPaths[0])
        if (event.sender.isDestroyed()) {
          return
        }
        event.sender.startDrag({
          file: existingPaths[0],
          files: existingPaths,
          icon: dragIcon
        })
      } catch (error) {
        log.error('[startExternalSongDrag] failed', error)
      }
    })()
  })

  mainWindow.webContents.on('did-fail-load', (_event, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return
    handleMainWindowFailure('did-fail-load', `${code}: ${desc} (${url})`)
  })
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    handleMainWindowFailure('render-process-gone', details?.reason || details)
  })

  const loadPromise =
    is.dev && process.env['ELECTRON_RENDERER_URL']
      ? mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
      : mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  void loadPromise.catch((error) => handleMainWindowFailure('load-failed', error))

  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow?.webContents.send('mainWin-max', !!mainWindow?.isMaximized())
    mainWindow?.webContents.send('layoutConfigReaded', store.layoutConfig)
    mainWindow?.webContents.send('library-setup:state', getLibrarySetupState())
    if (mainWindow) void syncGlobalShortcuts(mainWindow, false)
    // 启动后台分析和清理任务
    // 延迟启动，避免影响初始加载性能
    if (backgroundAnalysisTimer) clearTimeout(backgroundAnalysisTimer)
    backgroundAnalysisTimer = setTimeout(() => {
      backgroundAnalysisTimer = null
      if (!mainWindow || mainWindow.isDestroyed() || isLibrarySetupActive()) return
      startKeyAnalysisBackground()
    }, 5000)
  })

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('mainWin-max', true)
  })
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('mainWin-max', false)
  })

  mainWindow.on('blur', () => {
    mainWindow?.webContents.send('mainWindowBlur')
  })

  mainWindow.on('close', (event) => {
    if (isLibraryMergeActive()) {
      event.preventDefault()
      try {
        mainWindow?.focus()
      } catch {}
      return
    }
    if (mainWindow) {
      const { width, height } = mainWindow.getNormalBounds()
      store.layoutConfig = mergeLayoutConfig(store.layoutConfig, {
        isMaxMainWin: mainWindow.isMaximized(),
        mainWindowWidth: width,
        mainWindowHeight: height
      })
      try {
        persistLayoutConfigSync(store.layoutConfig)
      } catch (error) {
        log.error('[layoutConfig] 保存主窗口布局失败', error)
      }
    }
    stopHorizontalBrowseTransportForMainWindowClose()
  })

  ipcMain.on('toggle-maximize', () => {
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize()
    } else {
      mainWindow?.maximize()
    }
  })

  ipcMain.on('toggle-minimize', () => {
    mainWindow?.minimize()
  })

  ipcMain.on('toggle-close', () => {
    if (isLibraryMergeActive()) return
    mainWindow?.close()
  })

  ipcMain.handle('changeGlobalShortcut', (_event, value: unknown) => {
    const accelerator = typeof value === 'string' ? value.trim() : ''
    if (!accelerator || !validateGlobalAccelerator(accelerator).ok) {
      return { success: false, reason: 'invalid' }
    }
    return updateGlobalShortcut(
      mainWindow,
      () => stageWindowShortcut(accelerator),
      () => ({ globalCallShortcut: accelerator })
    )
  })

  ipcMain.handle(
    'playerGlobalShortcut:update',
    (_event, payload?: { action?: unknown; accelerator?: unknown }) => {
      const action = payload?.action
      const accelerator = typeof payload?.accelerator === 'string' ? payload.accelerator.trim() : ''
      if (
        !isPlayerGlobalShortcutAction(action) ||
        !accelerator ||
        !validateGlobalAccelerator(accelerator).ok
      ) {
        return { success: false, reason: 'invalid' }
      }
      return updateGlobalShortcut(
        mainWindow,
        () => stagePlaybackShortcut(action, accelerator),
        () => ({
          playerGlobalShortcuts: {
            ...sanitizePlayerGlobalShortcuts(store.settingConfig.playerGlobalShortcuts),
            [action]: accelerator
          }
        })
      )
    }
  )

  ipcMain.handle(
    'playerGlobalShortcut:updateSeekPercentModifier',
    (_event, payload?: { modifier?: unknown }) => {
      if (typeof payload?.modifier !== 'string') return { success: false, reason: 'invalid' }
      const parsed = parseSeekPercentModifierInput(payload.modifier)
      if (!parsed.ok) return { success: false, reason: 'invalid' }
      return updateGlobalShortcut(
        mainWindow,
        () => stageSeekShortcuts(parsed.modifier),
        () => ({
          playerGlobalShortcuts: {
            ...sanitizePlayerGlobalShortcuts(store.settingConfig.playerGlobalShortcuts),
            seekPercentModifier: parsed.modifier
          }
        })
      )
    }
  )

  ipcMain.on('checkForUpdates', () => {
    // 检查结果进右下角下载卡片，Windows 与 macOS 一致。
    void appUpdateService.checkForUpdates()
  })

  mainWindow.on('closed', () => {
    if (backgroundAnalysisTimer) {
      clearTimeout(backgroundAnalysisTimer)
      backgroundAnalysisTimer = null
    }
    stopLibraryTreeWatcher()
    stopAutoImport?.()
    appUpdateService.setUpdateEventSender(null)
    ipcMain.removeAllListeners('toggle-maximize')
    ipcMain.removeAllListeners('toggle-minimize')
    ipcMain.removeAllListeners('toggle-close')
    ipcMain.removeAllListeners('checkForUpdates')
    ipcMain.removeHandler('changeGlobalShortcut')
    ipcMain.removeHandler('playerGlobalShortcut:update')
    ipcMain.removeHandler('playerGlobalShortcut:updateSeekPercentModifier')
    ipcMain.removeAllListeners('startExternalSongDrag')
    windowShortcut.clear()
    for (const registration of playbackShortcuts.values()) registration.clear()
    seekShortcuts.clear()
    screenshotShortcuts.clear()
    mainWindow = null
  })
}

export default {
  get instance() {
    return mainWindow
  },
  createWindow
}
