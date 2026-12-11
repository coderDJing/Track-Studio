import { afterEach, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { MINI_PLAYER_CHANNELS as channels } from '../../shared/miniPlayerWindow'
import { bindMiniPlayerWindow } from './miniPlayerWindow'

const { MockWindow, invokes, sends } = vi.hoisted(() => {
  type Handler = (event: { sender: unknown }, value?: unknown) => unknown
  const invokes = new Map<string, Handler>()
  const sends = new Map<string, Handler>()
  class MockWindow {
    static latest: MockWindow
    constructor() {
      MockWindow.latest = this
    }
    private listeners = new Map<string, (...args: unknown[]) => void>()
    private contentListeners = new Map<string, (...args: unknown[]) => void>()
    visible = false
    destroyed = false
    webContents = {
      send: vi.fn(),
      focus: vi.fn(),
      on: (event: string, handler: (...args: unknown[]) => void) =>
        this.contentListeners.set(event, handler)
    }
    getBounds = () => ({ x: 0, y: 0, width: 900, height: 62 })
    setSkipTaskbar = vi.fn()
    setMinimumSize = vi.fn()
    setMaximumSize = vi.fn()
    setAlwaysOnTop = vi.fn()
    restore = vi.fn()
    moveTop = vi.fn()
    focus = vi.fn()
    loadFile = vi.fn(async () => {})
    isVisible = () => this.visible
    isDestroyed = () => this.destroyed
    isFocused = () => this.visible
    isMinimized = () => false
    on = (event: string, handler: (...args: unknown[]) => void) =>
      this.listeners.set(event, handler)
    emit = (event: string) => this.listeners.get(event)?.()
    emitContents = (event: string, ...args: unknown[]) =>
      this.contentListeners.get(event)?.(...args)
    show = vi.fn(() => {
      this.visible = true
      this.emit('show')
    })
    hide = vi.fn(() => {
      this.visible = false
    })
    destroy = vi.fn(() => {
      this.destroyed = true
      this.visible = false
      this.emit('closed')
    })
  }
  return { MockWindow, invokes, sends }
})

vi.mock('electron', () => ({
  BrowserWindow: MockWindow,
  ipcMain: {
    handle: (name: string, fn: never) => invokes.set(name, fn),
    on: (name: string, fn: never) => sends.set(name, fn)
  },
  app: { focus: vi.fn() },
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1200, height: 700 } })
  }
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../store', () => ({ default: { layoutConfig: {} } }))
vi.mock('../layoutConfig', () => ({
  mergeLayoutConfig: (prev: object, next: object) => ({ ...prev, ...next }),
  persistLayoutConfig: vi.fn(async () => {}),
  persistLayoutConfigSync: vi.fn()
}))
vi.mock('../services/rcDiagnostics', () => ({ isPackagedRcBuild: () => false }))
vi.mock('../services/mainProcessActivityTrace', () => ({ getMainProcessStallContext: vi.fn() }))
vi.mock('./externalNavigation', () => ({ restrictExternalNavigation: vi.fn() }))
vi.mock('./miniPlayerPopupLayout', () => ({ applyExactContentBounds: vi.fn() }))
vi.mock('./miniPlayerCoverPopup', () => ({
  bindMiniPlayerCoverPopup: vi.fn(),
  destroyCoverPopup: vi.fn(),
  repositionCoverPopup: vi.fn()
}))
vi.mock('./miniPlayerOverlay', () => ({
  bindMiniPlayerOverlay: vi.fn(),
  destroyMiniPlayerOverlay: vi.fn(),
  hideMiniPlayerTooltip: vi.fn(),
  repositionMiniPlayerOverlay: vi.fn()
}))

afterEach(() => vi.useRealTimers())

it('keeps the main window until the current mini window has painted and applied playback state', async () => {
  vi.useFakeTimers()
  const main = new MockWindow()
  main.visible = true
  bindMiniPlayerWindow({ getMainWindow: () => main as unknown as BrowserWindow })
  const invoke = (channel: string, target: InstanceType<typeof MockWindow>, value?: unknown) =>
    invokes.get(channel)!({ sender: target.webContents }, value)
  const send = (channel: string, target: InstanceType<typeof MockWindow>, value?: unknown) =>
    sends.get(channel)!({ sender: target.webContents }, value)

  const opening = invoke(channels.open, main)
  const mini = MockWindow.latest
  mini.emit('ready-to-show')
  send(channels.rendererReady, main, 'state-applied')
  expect(main.visible).toBe(true)
  expect(mini.visible).toBe(false)
  send(channels.rendererReady, mini, 'listening')
  expect(main.webContents.send).toHaveBeenCalledWith(channels.rendererReady, null)
  send(channels.command, mini, { type: 'play' })
  expect(main.webContents.send).not.toHaveBeenCalledWith(channels.command, { type: 'play' })
  send(channels.hostState, mini, { rejected: true })
  send(channels.hostState, main, { currentSeconds: 17, isPlaying: false })
  expect(mini.webContents.send).toHaveBeenCalledWith(channels.hostState, {
    currentSeconds: 17,
    isPlaying: false
  })
  expect(mini.webContents.send).not.toHaveBeenCalledWith(channels.hostState, { rejected: true })
  send(channels.rendererReady, mini, 'state-applied')
  expect(await opening).toMatchObject({ open: true })
  expect(main.visible).toBe(false)
  expect(mini.visible).toBe(true)
  send(channels.command, mini, { type: 'play' })
  expect(main.webContents.send).toHaveBeenCalledWith(channels.command, { type: 'play' })
  mini.emitContents('render-process-gone', {}, { reason: 'crashed' })
  expect(main.visible).toBe(true)
  expect(mini.isDestroyed()).toBe(true)

  const reopening = invoke(channels.open, main)
  const replacement = MockWindow.latest
  replacement.emit('ready-to-show')
  send(channels.rendererReady, mini, 'state-applied')
  expect(replacement.visible).toBe(false)
  await vi.advanceTimersByTimeAsync(8000)
  expect(await reopening).toMatchObject({ open: false })
  expect(main.visible).toBe(true)
  expect(replacement.isDestroyed()).toBe(true)
})
