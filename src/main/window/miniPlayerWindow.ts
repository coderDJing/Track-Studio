import { BrowserWindow, ipcMain, screen, app, type Rectangle, type WebContents } from 'electron'
import { is } from '@electron-toolkit/utils'
import path = require('path')
import icon from '../../../resources/icon.png?asset'
import { log } from '../log'
import { isPackagedRcBuild } from '../services/rcDiagnostics'
import { getMainProcessStallContext } from '../services/mainProcessActivityTrace'
import { createMiniPlayerForwardDiagnostics } from './miniPlayerForwardDiagnostics'
import { createMiniPlayerHandoff } from './miniPlayerHandoff'
import store from '../store'
import { mergeLayoutConfig, persistLayoutConfig, persistLayoutConfigSync } from '../layoutConfig'
import { restrictExternalNavigation } from './externalNavigation'
import { PRODUCT_DISPLAY_NAME } from '@shared/productBrand'
import {
  bindMiniPlayerCoverPopup,
  destroyCoverPopup,
  repositionCoverPopup
} from './miniPlayerCoverPopup'
import {
  bindMiniPlayerOverlay,
  destroyMiniPlayerOverlay,
  hideMiniPlayerTooltip,
  repositionMiniPlayerOverlay
} from './miniPlayerOverlay'
import { applyExactContentBounds } from './miniPlayerPopupLayout'
import {
  MINI_PLAYER_CHANNELS,
  MINI_PLAYER_CONTROLS_WIDTH,
  MINI_PLAYER_WINDOW_DEFAULT_WIDTH,
  MINI_PLAYER_WINDOW_HEIGHT,
  MINI_PLAYER_WINDOW_MIN_WIDTH,
  miniPlayerControlsWidth,
  type MiniPlayerCommand,
  type MiniPlayerHostState,
  type MiniPlayerHostPlayheadStallDiagnostic,
  type MiniPlayerPlayhead,
  type MiniPlayerPlayheadGapDiagnostic,
  type MiniPlayerSession
} from '../../shared/miniPlayerWindow'
import type { MiniPlayerTaskProgress } from '../../shared/miniPlayerTaskProgress'

let miniPlayerWindow: BrowserWindow | null = null
let handoff: ReturnType<typeof createMiniPlayerHandoff> | null = null
let miniPlayerControlsHidden = false
let preferredExpandedWidth = MINI_PLAYER_WINDOW_DEFAULT_WIDTH
let manualResizeStartWidth: number | null = null
let getMainWindow: () => BrowserWindow | null = () => null
let lastHostPlayheadReceivedAtMs: number | null = null
let lastHostPlayheadSenderId: number | null = null
let lastHostPlayheadSequence: number | null = null
let lastHostPlayheadPublishedAtMs: number | null = null
const playheadForwardDiagnostics = createMiniPlayerForwardDiagnostics()
let ipcBound = false
let mainListenersAttached = false
let appQuitListenerAttached = false
let appQuitting = false
let restoringMain = false
let allowDestroy = false
let persistTimer: ReturnType<typeof setTimeout> | null = null

const clampNumber = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const toNullableFiniteNumber = (value: unknown): number | null => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const isUsableWindow = (target: BrowserWindow | null): target is BrowserWindow =>
  !!target && !target.isDestroyed()

const isWindowSender = (target: BrowserWindow | null, sender: WebContents) =>
  isUsableWindow(target) && target.webContents === sender

const isFromMain = (sender: WebContents) => isWindowSender(getMainWindow(), sender)
const isFromMini = (sender: WebContents) => isWindowSender(miniPlayerWindow, sender)

const resolveAlwaysOnTop = () => store.layoutConfig.miniPlayerWindowAlwaysOnTop !== false

const controlsWidthReduction = (hidden: boolean) =>
  MINI_PLAYER_CONTROLS_WIDTH - miniPlayerControlsWidth(hidden)

const minimumContentWidth = (hidden: boolean) =>
  MINI_PLAYER_WINDOW_MIN_WIDTH - controlsWidthReduction(hidden)

const resolveContentWidth = (hidden: boolean, workAreaWidth: number) => {
  const minWidth = minimumContentWidth(hidden)
  return clampNumber(
    preferredExpandedWidth - controlsWidthReduction(hidden),
    minWidth,
    Math.max(minWidth, workAreaWidth)
  )
}

const rememberManualResize = (target: BrowserWindow) => {
  if (manualResizeStartWidth === null) return
  const width = target.getContentBounds().width
  if (width !== manualResizeStartWidth) {
    preferredExpandedWidth = Math.max(
      MINI_PLAYER_WINDOW_MIN_WIDTH,
      width + controlsWidthReduction(miniPlayerControlsHidden)
    )
  }
  manualResizeStartWidth = null
}

const notifySession = (target?: BrowserWindow | null) => {
  const payload: MiniPlayerSession = {
    open: handoff?.isPresented() === true && isOpen(),
    alwaysOnTop: resolveAlwaysOnTop()
  }
  const main = getMainWindow()
  if (isUsableWindow(main)) {
    try {
      main.webContents.send(MINI_PLAYER_CHANNELS.session, payload)
    } catch {}
  }
  const mini = target || miniPlayerWindow
  if (isUsableWindow(mini)) {
    try {
      mini.webContents.send(MINI_PLAYER_CHANNELS.session, payload)
    } catch {}
  }
}

const persistBounds = (closing = false) => {
  if (!isUsableWindow(miniPlayerWindow)) return
  const bounds = miniPlayerWindow.getBounds()
  const next = mergeLayoutConfig(store.layoutConfig, {
    miniPlayerWindowX: bounds.x,
    miniPlayerWindowY: bounds.y,
    // 自动切换时的屏幕限宽和 DPI 取整不能改写手动设置的宽度。
    miniPlayerWindowWidth: preferredExpandedWidth,
    miniPlayerWindowAlwaysOnTop: resolveAlwaysOnTop()
  })
  store.layoutConfig = next
  if (closing) {
    try {
      persistLayoutConfigSync(next)
    } catch (error) {
      log.error('[mini-player] 保存布局配置失败', error)
    }
    return
  }
  void persistLayoutConfig(next).catch((error) => {
    log.error('[mini-player] 保存布局配置失败', error)
  })
}

const cancelPendingBoundsSave = () => {
  if (persistTimer) clearTimeout(persistTimer)
  persistTimer = null
}

const schedulePersistBounds = () => {
  if (persistTimer) clearTimeout(persistTimer)
  persistTimer = setTimeout(() => {
    persistTimer = null
    persistBounds()
  }, 280)
}

const handleBoundsChanged = () => {
  schedulePersistBounds()
  hideMiniPlayerTooltip()
  repositionCoverPopup()
  repositionMiniPlayerOverlay()
}

const resolveWorkArea = (point?: { x: number; y: number }) => {
  const cursor = point || screen.getCursorScreenPoint()
  return screen.getDisplayNearestPoint(cursor).workArea
}

const readPreferredExpandedWidth = () => {
  const savedWidth = Number(store.layoutConfig.miniPlayerWindowWidth)
  return Math.max(
    MINI_PLAYER_WINDOW_MIN_WIDTH,
    Number.isFinite(savedWidth) && savedWidth > 0
      ? Math.round(savedWidth)
      : MINI_PLAYER_WINDOW_DEFAULT_WIDTH
  )
}

const resolveOpenBounds = (controlsHidden: boolean) => {
  const savedX = Number(store.layoutConfig.miniPlayerWindowX)
  const savedY = Number(store.layoutConfig.miniPlayerWindowY)
  const hasSavedPosition = Number.isFinite(savedX) && Number.isFinite(savedY)
  const workArea = resolveWorkArea(
    hasSavedPosition ? { x: savedX, y: savedY } : screen.getCursorScreenPoint()
  )
  const nextWidth = resolveContentWidth(controlsHidden, workArea.width)
  const nextX = hasSavedPosition
    ? clampNumber(Math.round(savedX), workArea.x, workArea.x + workArea.width - nextWidth)
    : Math.round(workArea.x + (workArea.width - nextWidth) / 2)
  const nextY = hasSavedPosition
    ? clampNumber(
        Math.round(savedY),
        workArea.y,
        workArea.y + workArea.height - MINI_PLAYER_WINDOW_HEIGHT
      )
    : Math.round(workArea.y + workArea.height - MINI_PLAYER_WINDOW_HEIGHT - 24)
  return {
    width: nextWidth,
    height: MINI_PLAYER_WINDOW_HEIGHT,
    x: nextX,
    y: nextY
  }
}

const applyMiniPlayerBounds = (target: BrowserWindow, bounds: Rectangle, minWidth: number) => {
  target.setMinimumSize(minWidth, MINI_PLAYER_WINDOW_HEIGHT)
  target.setMaximumSize(16384, MINI_PLAYER_WINDOW_HEIGHT)
  applyExactContentBounds(target, bounds)
}

const setControlsHidden = (target: BrowserWindow, hidden: boolean) => {
  if (hidden === miniPlayerControlsHidden) return
  rememberManualResize(target)
  const content = target.getContentBounds()
  const workArea = screen.getDisplayMatching(target.getBounds()).workArea
  const width = resolveContentWidth(hidden, workArea.width)
  miniPlayerControlsHidden = hidden
  applyMiniPlayerBounds(
    target,
    {
      x: clampNumber(content.x, workArea.x, workArea.x + workArea.width - width),
      y: content.y,
      width,
      height: MINI_PLAYER_WINDOW_HEIGHT
    },
    minimumContentWidth(hidden)
  )
  handleBoundsChanged()
}

const hideMainWindow = () => {
  hideMiniPlayerTooltip()
  const main = getMainWindow()
  if (!isUsableWindow(main) || !main.isVisible()) return
  try {
    if (process.platform === 'win32') {
      main.setSkipTaskbar(true)
    }
    main.hide()
  } catch (error) {
    log.error('[mini-player] hide main window failed', error)
  }
}

const restoreMainTaskbar = () => {
  const main = getMainWindow()
  if (!isUsableWindow(main) || process.platform !== 'win32') return
  try {
    main.setSkipTaskbar(false)
  } catch {}
}

const showMainWindow = () => {
  const main = getMainWindow()
  if (!isUsableWindow(main)) return
  restoringMain = true
  try {
    restoreMainTaskbar()
    if (main.isMinimized()) {
      main.restore()
    }
    main.show()
    main.focus()
  } catch (error) {
    log.error('[mini-player] show main window failed', error)
  } finally {
    setTimeout(() => {
      restoringMain = false
    }, 0)
  }
}

const destroyMiniWindow = (restoreMainWindow: boolean) => {
  cancelPendingBoundsSave()
  if (isUsableWindow(miniPlayerWindow)) rememberManualResize(miniPlayerWindow)
  persistBounds(true)
  destroyCoverPopup()
  destroyMiniPlayerOverlay()
  const target = miniPlayerWindow
  miniPlayerWindow = null
  handoff?.cancel()
  handoff = null
  lastHostPlayheadReceivedAtMs = null
  lastHostPlayheadSenderId = null
  lastHostPlayheadSequence = null
  lastHostPlayheadPublishedAtMs = null
  playheadForwardDiagnostics.clear()
  // 在主窗口恢复可见前先解除其快捷键禁用状态，避免首个按键被忽略。
  notifySession()
  if (restoreMainWindow) {
    showMainWindow()
  } else {
    restoreMainTaskbar()
  }
  if (isUsableWindow(target)) {
    allowDestroy = true
    try {
      if (!target.isDestroyed()) target.destroy()
    } catch {}
  }
  allowDestroy = false
}

const restorePinnedAlwaysOnTop = (target: BrowserWindow) => {
  if (!resolveAlwaysOnTop()) return
  try {
    target.setAlwaysOnTop(true, 'floating')
  } catch {
    target.setAlwaysOnTop(true)
  }
}

const applyKeyboardFocus = (target: BrowserWindow) => {
  try {
    if (target.isMinimized()) target.restore()
    target.show()
    target.moveTop()
    const pinned = resolveAlwaysOnTop()
    if (process.platform === 'win32' && pinned) {
      try {
        target.setAlwaysOnTop(false)
      } catch {}
    }
    if (process.platform === 'darwin') {
      try {
        app.focus({ steal: true })
      } catch {}
    }
    target.focus()
    target.webContents.focus()
    if (process.platform === 'win32' && pinned) {
      restorePinnedAlwaysOnTop(target)
    }
    target.webContents.send(MINI_PLAYER_CHANNELS.requestKeyboardFocus)
    setTimeout(() => {
      if (!isUsableWindow(target)) return
      try {
        target.webContents.send(MINI_PLAYER_CHANNELS.requestKeyboardFocus)
      } catch {}
    }, 80)
  } catch (error) {
    log.error('[mini-player] focus failed', error)
  }
}

export const isOpen = () => isUsableWindow(miniPlayerWindow)

export const isVisible = () => isUsableWindow(miniPlayerWindow) && miniPlayerWindow.isVisible()

export const focusExisting = () => {
  if (!handoff?.isPresented() || !isUsableWindow(miniPlayerWindow)) return false
  applyKeyboardFocus(miniPlayerWindow)
  return true
}

export const isPinnedOpen = () =>
  handoff?.isPresented() === true && isOpen() && resolveAlwaysOnTop()

export const restoreMain = () => {
  if (!isOpen()) {
    showMainWindow()
    return
  }
  destroyMiniWindow(true)
}

const attachAppQuitListener = () => {
  if (appQuitListenerAttached || typeof app?.on !== 'function') return
  appQuitListenerAttached = true
  app.on('before-quit', () => {
    appQuitting = true
  })
}

const attachMainWindowListeners = () => {
  const main = getMainWindow()
  if (!isUsableWindow(main) || mainListenersAttached) return
  mainListenersAttached = true
  main.on('show', () => {
    if (restoringMain || !isOpen()) return
    destroyMiniWindow(false)
  })
  main.on('closed', () => {
    mainListenersAttached = false
    destroyMiniWindow(false)
  })
}

const loadMiniPlayerUrl = (target: BrowserWindow) => {
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    return target.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/miniPlayer.html`)
  }
  return target.loadFile(path.join(__dirname, '../renderer/miniPlayer.html'))
}

const failMiniPlayer = (target: BrowserWindow) => {
  if (miniPlayerWindow === target) {
    destroyMiniWindow(!appQuitting && handoff?.isPresented() === true)
  }
}

const createMiniPlayerWindow = (controlsHidden: boolean) => {
  const bounds = resolveOpenBounds(controlsHidden)
  const minWidth = minimumContentWidth(controlsHidden)
  const target = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    minWidth,
    minHeight: MINI_PLAYER_WINDOW_HEIGHT,
    x: bounds.x,
    y: bounds.y,
    useContentSize: true,
    frame: false,
    transparent: false,
    show: false,
    alwaysOnTop: resolveAlwaysOnTop(),
    skipTaskbar: false,
    title: PRODUCT_DISPLAY_NAME,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    backgroundColor: '#0c0c0c',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index'),
      sandbox: false,
      backgroundThrottling: false
    }
  })
  applyMiniPlayerBounds(target, bounds, minWidth)
  const rcDiagnosticsEnabled = isPackagedRcBuild()
  let rendererUnresponsiveAt: number | null = null
  const pushWindowFocus = (focused: boolean) => {
    if (!isUsableWindow(target)) return
    try {
      target.webContents.send(MINI_PLAYER_CHANNELS.windowFocus, focused)
    } catch {}
  }
  if (resolveAlwaysOnTop()) {
    try {
      target.setAlwaysOnTop(true, 'floating')
    } catch {
      target.setAlwaysOnTop(true)
    }
  }
  if (is.dev && process.env.FRKB_OPEN_DEVTOOLS === '1') {
    target.webContents.openDevTools()
  }
  restrictExternalNavigation(target.webContents)
  target.webContents.on('unresponsive', () => {
    if (!rcDiagnosticsEnabled || rendererUnresponsiveAt !== null) return
    rendererUnresponsiveAt = Date.now()
    log.error('[mini-player] renderer unresponsive', {
      windowId: target.id,
      webContentsId: target.webContents.id,
      visible: target.isVisible(),
      focused: target.isFocused()
    })
  })
  target.webContents.on('responsive', () => {
    if (!rcDiagnosticsEnabled || rendererUnresponsiveAt === null) return
    const durationMs = Math.max(0, Date.now() - rendererUnresponsiveAt)
    rendererUnresponsiveAt = null
    log.error('[mini-player] renderer recovered', {
      windowId: target.id,
      webContentsId: target.webContents.id,
      durationMs,
      visible: target.isVisible(),
      focused: target.isFocused()
    })
  })
  target.webContents.on('render-process-gone', (_event, details) => {
    const unresponsiveDurationMs =
      rendererUnresponsiveAt === null ? null : Math.max(0, Date.now() - rendererUnresponsiveAt)
    rendererUnresponsiveAt = null
    log.error('[mini-player] render-process-gone', { details, unresponsiveDurationMs })
    failMiniPlayer(target)
  })
  target.webContents.on('did-fail-load', (_event, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return
    log.error('[mini-player] did-fail-load', { code, desc, url })
    failMiniPlayer(target)
  })
  target.on('moved', handleBoundsChanged)
  target.on('will-move', (_event, newBounds) => {
    hideMiniPlayerTooltip()
    repositionCoverPopup(newBounds)
    repositionMiniPlayerOverlay(newBounds)
  })
  target.on('resized', () => {
    rememberManualResize(target)
    handleBoundsChanged()
  })
  target.on('will-resize', (_event, newBounds) => {
    manualResizeStartWidth ??= target.getContentBounds().width
    hideMiniPlayerTooltip()
    repositionCoverPopup(newBounds)
    repositionMiniPlayerOverlay(newBounds)
  })
  target.on('focus', () => {
    pushWindowFocus(true)
  })
  target.on('blur', () => {
    // 小窗失焦时锚点可能不会收到 mouseleave（例如切到主窗口或其他应用），
    // 不能让独立 tooltip 窗口继续悬挂在屏幕上。
    hideMiniPlayerTooltip()
    pushWindowFocus(false)
  })
  target.on('ready-to-show', () => {
    if (miniPlayerWindow === target) handoff?.paint()
  })
  target.on('close', (event) => {
    if (allowDestroy) return
    if (appQuitting) {
      if (miniPlayerWindow === target) {
        cancelPendingBoundsSave()
        if (isUsableWindow(target)) rememberManualResize(target)
        persistBounds(true)
        destroyCoverPopup()
        destroyMiniPlayerOverlay()
        miniPlayerWindow = null
        handoff?.cancel()
        handoff = null
        restoreMainTaskbar()
      }
      return
    }
    event.preventDefault()
    restoreMain()
  })
  target.on('closed', () => {
    failMiniPlayer(target)
  })
  return target
}

const open = (controlsHidden = false) => {
  attachAppQuitListener()
  attachMainWindowListeners()
  if (isUsableWindow(miniPlayerWindow)) {
    if (handoff?.isPresented()) {
      applyKeyboardFocus(miniPlayerWindow)
      hideMainWindow()
      notifySession(miniPlayerWindow)
    }
    return miniPlayerWindow
  }
  miniPlayerControlsHidden = controlsHidden
  preferredExpandedWidth = readPreferredExpandedWidth()
  manualResizeStartWidth = null
  const target = createMiniPlayerWindow(controlsHidden)
  miniPlayerWindow = target
  handoff = createMiniPlayerHandoff(
    () => {
      if (miniPlayerWindow !== target || !isUsableWindow(target)) return
      applyKeyboardFocus(target)
      if (!target.isVisible()) {
        failMiniPlayer(target)
        return
      }
      hideMainWindow()
      notifySession(target)
      forwardToMini(MINI_PLAYER_CHANNELS.windowFocus, target.isFocused())
    },
    () => {
      log.error('[mini-player] timed out waiting for the initial playback state')
      failMiniPlayer(target)
    }
  )
  void loadMiniPlayerUrl(target).catch(() => failMiniPlayer(target))
  return target
}

const setAlwaysOnTop = (next: boolean) => {
  const enabled = !!next
  store.layoutConfig = mergeLayoutConfig(store.layoutConfig, {
    miniPlayerWindowAlwaysOnTop: enabled
  })
  void persistLayoutConfig(store.layoutConfig).catch((error) => {
    log.error('[mini-player] 保存布局配置失败', error)
  })
  if (!isUsableWindow(miniPlayerWindow)) {
    notifySession()
    return enabled
  }
  try {
    if (enabled) {
      miniPlayerWindow.setAlwaysOnTop(true, 'floating')
    } else {
      miniPlayerWindow.setAlwaysOnTop(false)
    }
  } catch {
    miniPlayerWindow.setAlwaysOnTop(enabled)
  }
  notifySession(miniPlayerWindow)
  repositionCoverPopup()
  repositionMiniPlayerOverlay()
  return enabled
}

const forwardToMini = (channel: string, payload: unknown) => {
  const tracePlayhead = channel === MINI_PLAYER_CHANNELS.playhead && isPackagedRcBuild()
  const receivedAtMs = lastHostPlayheadReceivedAtMs ?? Date.now()
  const record = (outcome: 'sent' | 'window-unavailable' | 'send-failed', error?: unknown) => {
    if (!tracePlayhead) return
    playheadForwardDiagnostics.record({
      sequence: lastHostPlayheadSequence,
      publishedAtMs: lastHostPlayheadPublishedAtMs,
      receivedAtMs,
      forwardedAtMs: Date.now(),
      targetWindowId: miniPlayerWindow?.id ?? null,
      outcome,
      error:
        error instanceof Error ? error.message : error === undefined ? undefined : String(error)
    })
  }
  if (!isUsableWindow(miniPlayerWindow)) {
    record('window-unavailable')
    return
  }
  try {
    miniPlayerWindow.webContents.send(channel, payload)
    record('sent')
  } catch (error) {
    record('send-failed', error)
  }
}

const forwardToMain = (channel: string, payload: unknown) => {
  const main = getMainWindow()
  if (!isUsableWindow(main)) return
  try {
    main.webContents.send(channel, payload)
  } catch {}
}

const ensureIpcHandlers = () => {
  if (ipcBound) return
  ipcBound = true
  ipcMain.handle(MINI_PLAYER_CHANNELS.open, async (event, controlsHidden: unknown) => {
    if (!isFromMain(event.sender)) return { open: false, alwaysOnTop: resolveAlwaysOnTop() }
    const target = open(controlsHidden === true)
    const opened = await handoff?.opened
    return {
      open: opened === true && miniPlayerWindow === target && isOpen(),
      alwaysOnTop: resolveAlwaysOnTop()
    } satisfies MiniPlayerSession
  })
  ipcMain.handle(MINI_PLAYER_CHANNELS.close, (event) => {
    if (!isFromMain(event.sender) && !isFromMini(event.sender)) return
    restoreMain()
    return { open: false, alwaysOnTop: resolveAlwaysOnTop() } satisfies MiniPlayerSession
  })
  ipcMain.handle(MINI_PLAYER_CHANNELS.toggle, async (event, controlsHidden: unknown) => {
    if (!isFromMain(event.sender)) return
    if (isOpen()) {
      restoreMain()
    } else {
      open(controlsHidden === true)
      await handoff?.opened
    }
    return {
      open: handoff?.isPresented() === true && isOpen(),
      alwaysOnTop: resolveAlwaysOnTop()
    } satisfies MiniPlayerSession
  })
  ipcMain.handle(MINI_PLAYER_CHANNELS.isOpen, () => isOpen())
  ipcMain.handle(MINI_PLAYER_CHANNELS.setAlwaysOnTop, (event, next: unknown) => {
    if (!isFromMini(event.sender) || typeof next !== 'boolean') return resolveAlwaysOnTop()
    return setAlwaysOnTop(!!next)
  })
  ipcMain.on(MINI_PLAYER_CHANNELS.setControlsHidden, (event, hidden: unknown) => {
    if (!isUsableWindow(miniPlayerWindow) || event.sender !== miniPlayerWindow.webContents) return
    if (typeof hidden === 'boolean') setControlsHidden(miniPlayerWindow, hidden)
  })
  ipcMain.handle(MINI_PLAYER_CHANNELS.setPopupHeight, () => {
    return 0
  })
  ipcMain.on(MINI_PLAYER_CHANNELS.hostState, (event, payload: MiniPlayerHostState) => {
    if (!isFromMain(event.sender)) return
    forwardToMini(MINI_PLAYER_CHANNELS.hostState, payload)
  })
  ipcMain.on(MINI_PLAYER_CHANNELS.playhead, (_event, payload: MiniPlayerPlayhead) => {
    if (!isFromMain(_event.sender)) return
    const receivedAtMs = Date.now()
    lastHostPlayheadReceivedAtMs = receivedAtMs
    lastHostPlayheadSenderId = _event.sender.id
    lastHostPlayheadSequence = toNullableFiniteNumber(payload?.sequence)
    lastHostPlayheadPublishedAtMs = toNullableFiniteNumber(payload?.publishedAtMs)
    forwardToMini(MINI_PLAYER_CHANNELS.playhead, payload)
  })
  ipcMain.on(
    MINI_PLAYER_CHANNELS.playheadGap,
    (_event, payload: MiniPlayerPlayheadGapDiagnostic) => {
      if (!isPackagedRcBuild() || !isVisible()) return
      if (!isFromMini(_event.sender)) return
      const delayedMs = Number(payload?.delayedMs)
      if (!Number.isFinite(delayedMs) || delayedMs < 1500) return
      const now = Date.now()
      const lastUpdateReceivedAtMs = toNullableFiniteNumber(payload?.lastUpdateReceivedAtMs)
      log.error('[mini-player] playback progress delayed', {
        delayedMs: Math.round(delayedMs),
        currentSeconds: Math.max(0, Number(payload?.currentSeconds) || 0),
        durationSeconds: Math.max(0, Number(payload?.durationSeconds) || 0),
        detectedAtMs: toNullableFiniteNumber(payload?.detectedAtMs) ?? now,
        reportDeliveryLagMs: Math.max(
          0,
          now - (toNullableFiniteNumber(payload?.detectedAtMs) ?? now)
        ),
        reportTrigger: payload?.reportTrigger,
        incomingSequence: payload?.incomingSequence,
        incomingPublishedAtMs: payload?.incomingPublishedAtMs,
        forwarding: playheadForwardDiagnostics.snapshot(
          payload?.lastUpdateSequence,
          payload?.incomingSequence
        ),
        mainProcessContext: getMainProcessStallContext(
          toNullableFiniteNumber(payload?.detectedAtMs) ?? now - 5000
        ),
        lastUpdateSource: payload?.lastUpdateSource || null,
        lastUpdateSequence: toNullableFiniteNumber(payload?.lastUpdateSequence),
        lastUpdatePublishedAtMs: toNullableFiniteNumber(payload?.lastUpdatePublishedAtMs),
        lastUpdateReceivedAtMs,
        lastUpdateAgeMs:
          lastUpdateReceivedAtMs === null ? null : Math.max(0, now - lastUpdateReceivedAtMs),
        mainProcessReceivedGapMs:
          lastHostPlayheadReceivedAtMs === null
            ? null
            : Math.max(0, now - lastHostPlayheadReceivedAtMs),
        mainLastPlayheadReceivedAtMs: lastHostPlayheadReceivedAtMs,
        mainLastPlayheadSequence: lastHostPlayheadSequence,
        mainLastPlayheadPublishedAtMs: lastHostPlayheadPublishedAtMs,
        hostWebContentsId: lastHostPlayheadSenderId,
        focused: miniPlayerWindow?.isFocused() === true,
        visible: true,
        visibilityState:
          typeof payload?.visibilityState === 'string' ? payload.visibilityState : null,
        documentHidden: payload?.documentHidden === true,
        documentHasFocus: payload?.documentHasFocus === true,
        watchLateMs: Math.max(0, Math.round(Number(payload?.watchLateMs) || 0))
      })
    }
  )
  ipcMain.on(
    MINI_PLAYER_CHANNELS.hostPlayheadStall,
    (_event, payload: MiniPlayerHostPlayheadStallDiagnostic) => {
      if (!isPackagedRcBuild() || !isVisible()) return
      if (!isFromMain(_event.sender)) return
      const stalledMs = Number(payload?.stalledMs)
      if (!Number.isFinite(stalledMs) || stalledMs < 1500) return
      const now = Date.now()
      log.error('[mini-player] host playhead stalled', {
        stalledMs: Math.round(stalledMs),
        intervalLateMs: Math.max(0, Math.round(Number(payload?.intervalLateMs) || 0)),
        currentSeconds: Math.max(0, Number(payload?.currentSeconds) || 0),
        detectedAtMs: toNullableFiniteNumber(payload?.detectedAtMs) ?? now,
        lastPublishAtMs: toNullableFiniteNumber(payload?.lastPublishAtMs),
        visibilityState:
          typeof payload?.visibilityState === 'string' ? payload.visibilityState : null,
        documentHidden: payload?.documentHidden === true,
        documentHasFocus: payload?.documentHasFocus === true,
        mainProcessReceivedGapMs:
          lastHostPlayheadReceivedAtMs === null
            ? null
            : Math.max(0, now - lastHostPlayheadReceivedAtMs),
        mainLastPlayheadSequence: lastHostPlayheadSequence,
        focused: miniPlayerWindow?.isFocused() === true,
        visible: true
      })
    }
  )
  ipcMain.on(MINI_PLAYER_CHANNELS.taskProgress, (event, payload: MiniPlayerTaskProgress) => {
    if (!isFromMain(event.sender)) return
    forwardToMini(MINI_PLAYER_CHANNELS.taskProgress, payload)
  })
  ipcMain.on(MINI_PLAYER_CHANNELS.command, (event, payload: MiniPlayerCommand) => {
    if (!isFromMini(event.sender) || !handoff?.isPresented()) return
    forwardToMain(MINI_PLAYER_CHANNELS.command, payload)
  })
  ipcMain.on(MINI_PLAYER_CHANNELS.rendererReady, (event, stage: unknown) => {
    if (!isFromMini(event.sender)) return
    if (stage === 'listening') {
      forwardToMain(MINI_PLAYER_CHANNELS.rendererReady, null)
      notifySession(miniPlayerWindow)
    } else if (stage === 'state-applied') {
      handoff?.hydrate()
    }
  })
}

export const bindMiniPlayerWindow = (params: { getMainWindow: () => BrowserWindow | null }) => {
  getMainWindow = params.getMainWindow
  attachAppQuitListener()
  bindMiniPlayerCoverPopup({
    getMiniWindow: () => miniPlayerWindow,
    resolveAlwaysOnTop
  })
  bindMiniPlayerOverlay({
    getMiniWindow: () => miniPlayerWindow,
    resolveAlwaysOnTop
  })
  ensureIpcHandlers()
}

export default {
  bind: bindMiniPlayerWindow,
  open,
  restoreMain,
  isOpen,
  isVisible,
  isPinnedOpen,
  focusExisting,
  notifySession
}
