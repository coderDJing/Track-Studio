import { describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { MINI_PLAYER_CHANNELS, type MiniPlayerOverlayState } from '../../shared/miniPlayerWindow'
import { bindMiniPlayerOverlay, destroyMiniPlayerOverlay } from './miniPlayerOverlay'

const { handles, MockWindow } = vi.hoisted(() => {
  const handles = new Map<string, (event: { sender: unknown }, input: unknown) => unknown>()
  class MockWindow {
    static last: MockWindow
    static focused: MockWindow | undefined

    constructor() {
      MockWindow.last = this
    }

    private events = new Map<string, () => void>()
    getContentBounds = () => ({ x: 40, y: 50, width: 280, height: 372 })
    setContentBounds = vi.fn()
    setAlwaysOnTop = vi.fn()
    setMenu = vi.fn()
    setSkipTaskbar = vi.fn()
    isDestroyed = () => false
    isVisible = () => true
    isFocused = () => MockWindow.focused === this
    show = vi.fn()
    focus = vi.fn(() => {
      MockWindow.focused = this
    })
    hide = vi.fn()
    destroy = vi.fn()
    loadFile = vi.fn()
    webContents = { on: vi.fn(), send: vi.fn(), focus: vi.fn(), isLoading: () => false }
    on = (event: string, handler: () => void) => this.events.set(event, handler)
    once = this.on
    blurTo = (target: MockWindow) => {
      MockWindow.focused = target
      this.events.get('blur')?.()
    }
  }

  return { handles, MockWindow }
})

vi.mock('electron', () => ({
  BrowserWindow: MockWindow,
  ipcMain: {
    handle: (channel: string, handler: (event: { sender: unknown }, input: unknown) => unknown) =>
      handles.set(channel, handler),
    on: vi.fn()
  },
  screen: { getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 900, height: 700 } }) }
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../store', () => ({ default: {} }))
vi.mock('./externalNavigation', () => ({ restrictExternalNavigation: vi.fn() }))

describe('mini player menu focus', () => {
  const openMenu = () => {
    const mini = new MockWindow()
    mini.focus()
    mini.focus.mockClear()
    bindMiniPlayerOverlay({
      getMiniWindow: () => mini as unknown as BrowserWindow,
      resolveAlwaysOnTop: () => false
    })
    const result = handles.get(MINI_PLAYER_CHANNELS.showOverlay)!(
      { sender: mini.webContents },
      {
        kind: 'menu',
        payload: {},
        anchor: { x: 45, y: 20, width: 24, height: 24 }
      }
    )
    const popup = MockWindow.last
    const state = popup.webContents.send.mock.lastCall?.[1] as MiniPlayerOverlayState
    return { mini, popup, result, requestId: state.requestId }
  }

  it.each([{ type: 'dismiss' }, { type: 'menu', action: 'showInExplorer' }])(
    'restores focus after completion with $type',
    async (response) => {
      const { mini, popup, requestId, result } = openMenu()
      const complete = handles.get(MINI_PLAYER_CHANNELS.overlayComplete)!
      expect(complete({ sender: mini.webContents }, { requestId, result: response })).toBe(false)
      expect(complete({ sender: popup.webContents }, { requestId, result: response })).toBe(true)
      await expect(result).resolves.toEqual(response)
      expect(mini.focus).toHaveBeenCalledOnce()
      expect(mini.webContents.focus).toHaveBeenCalledOnce()
      destroyMiniPlayerOverlay()
    }
  )

  it('leaves focus with the window the user switched to', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(0)
    try {
      const { mini, popup, result } = openMenu()
      const other = new MockWindow()
      now.mockReturnValue(200)
      popup.blurTo(other)
      await expect(result).resolves.toEqual({ type: 'dismiss' })
      expect(MockWindow.focused).toBe(other)
      expect(mini.focus).not.toHaveBeenCalled()
    } finally {
      now.mockRestore()
      destroyMiniPlayerOverlay()
    }
  })
})
