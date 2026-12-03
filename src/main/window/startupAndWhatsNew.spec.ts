import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WhatsNewState } from '../../shared/whatsNew'

const fixture = vi.hoisted(() => ({
  handlers: new Map<string, (event: { sender: unknown }, payload?: unknown) => void>(),
  store: {
    settingConfig: {
      lastSeenWhatsNewVersion: '',
      pendingWhatsNewForVersion: '',
      themeMode: 'light',
      language: 'enUS'
    }
  },
  persist: vi.fn(async (_setting: unknown) => {}),
  fetch: vi.fn<(url: string, options?: RequestInit) => Promise<Response>>(),
  log: vi.fn(),
  isLibrarySetupActive: vi.fn(() => false)
}))

class FakeWindow extends EventEmitter {
  static windows: FakeWindow[] = []
  static load = vi.fn(async () => {})
  visible = false
  destroyed = false
  webContents = Object.assign(new EventEmitter(), { send: vi.fn(), setWindowOpenHandler: vi.fn() })
  show = vi.fn(() => {
    this.visible = true
  })
  hide = vi.fn(() => {
    this.visible = false
  })
  focus = vi.fn()
  minimize = vi.fn()
  restore = vi.fn()
  loadFile = FakeWindow.load
  loadURL = FakeWindow.load

  constructor() {
    super()
    FakeWindow.windows.push(this)
  }

  isDestroyed() {
    return this.destroyed
  }
  isMinimized() {
    return false
  }
  setVibrancy() {}
  close() {
    this.emit('close')
    this.destroy()
  }
  destroy() {
    this.destroyed = true
    this.visible = false
    this.emit('closed')
  }

  paint() {
    this.webContents.emit('did-finish-load')
    this.emit('ready-to-show')
  }
}

vi.mock('electron', () => ({
  app: { getVersion: () => '1.3.0' },
  ipcMain: {
    on: (name: string, handler: (event: { sender: unknown }, payload?: unknown) => void) =>
      fixture.handlers.set(name, handler)
  },
  BrowserWindow: FakeWindow,
  nativeTheme: { shouldUseDarkColors: false }
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('./externalNavigation', () => ({ restrictExternalNavigation: vi.fn() }))
vi.mock('../store', () => ({ default: fixture.store }))
vi.mock('../log', () => ({ log: { error: fixture.log } }))
vi.mock('../fetchWithSystemProxy', () => ({ fetchWithSystemProxy: fixture.fetch }))
vi.mock('../settingsPersistence', () => ({
  persistSettingConfig: fixture.persist,
  queueSettingUpdate: (update: () => Promise<unknown>) => update()
}))
vi.mock('../librarySetupState', () => ({ isLibrarySetupActive: fixture.isLibrarySetupActive }))

const rendererEvent = (name: string, sender: unknown = {}, payload?: unknown) => {
  fixture.handlers.get(name)!({ sender }, payload)
}

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((fulfill, fail) => {
    resolve = fulfill
    reject = fail
  })
  return { promise, resolve, reject }
}

const latestState = (win: FakeWindow) => win.webContents.send.mock.lastCall?.[1] as WhatsNewState

const releaseResponse = () =>
  Response.json({
    tag_name: 'v1.3.0',
    name: 'Version 1.3.0',
    body: '## Fixes',
    published_at: '2026-10-01T00:00:00Z'
  })

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  fixture.handlers.clear()
  FakeWindow.windows = []
  fixture.store.settingConfig.lastSeenWhatsNewVersion = ''
  fixture.store.settingConfig.pendingWhatsNewForVersion = ''
})

afterEach(() => {
  for (const window of FakeWindow.windows) {
    if (!window.isDestroyed()) window.destroy()
  }
  vi.useRealTimers()
})

it('启动画面加载失败不会阻塞，旧窗口回调也不会显示新窗口', async () => {
  const { default: startup } = await import('./startupWindow')
  const load = deferred<void>()
  FakeWindow.load.mockReturnValueOnce(load.promise)
  expect(startup.createWindow()).toBeUndefined()
  const old = FakeWindow.windows[0]
  startup.setStage('checking-library')
  expect(old.webContents.send).not.toHaveBeenCalled()
  load.reject(new Error('Missing startup page'))
  await vi.waitFor(() => expect(fixture.log).toHaveBeenCalledOnce())
  old.paint()
  expect(old.show).not.toHaveBeenCalled()
  startup.closeWindow()
  startup.createWindow()
  const fresh = FakeWindow.windows[1]
  startup.setStage('opening-main-window')
  fresh.paint()
  expect(fresh.webContents.send).toHaveBeenCalledWith(
    'startup:state',
    expect.objectContaining({
      message: 'Opening main window…'
    })
  )
  expect(fresh.show).toHaveBeenCalledOnce()
  startup.closeWindow()
})

describe('release notes', () => {
  it('自动检查和手动打开共享请求，只记录实际渲染过的版本一次', async () => {
    const { maybeShowWhatsNew, registerWhatsNewHandlers } = await import('../services/whatsNew')
    registerWhatsNewHandlers()
    const response = deferred<Response>()
    fixture.fetch.mockReturnValueOnce(response.promise)
    const automatic = maybeShowWhatsNew()
    rendererEvent('showWhatsNew')
    rendererEvent('showWhatsNew')
    const win = FakeWindow.windows[0]
    win.paint()
    expect(latestState(win)).toEqual({ status: 'loading' })
    expect(fixture.fetch).toHaveBeenCalledOnce()
    expect(FakeWindow.windows).toHaveLength(1)

    response.resolve(releaseResponse())
    await automatic
    expect(latestState(win)).toMatchObject({ status: 'ready', release: { tagName: 'v1.3.0' } })
    rendererEvent('whatsNew-rendered', {}, 'v1.3.0')
    rendererEvent('whatsNew-acknowledge', {})
    expect(win.destroyed).toBe(false)
    expect(fixture.persist).not.toHaveBeenCalled()

    rendererEvent('whatsNew-rendered', win.webContents, 'v1.3.0')
    rendererEvent('whatsNew-acknowledge', win.webContents)
    rendererEvent('whatsNew-toggle-close', win.webContents)
    expect(win.destroyed).toBe(true)
    await vi.waitFor(() =>
      expect(fixture.persist).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ lastSeenWhatsNewVersion: '1.3.0', pendingWhatsNewForVersion: '' })
      )
    )
  })

  it('请求超时后可以重试，失败窗口关闭不会写入已读', async () => {
    vi.useFakeTimers()
    const { registerWhatsNewHandlers } = await import('../services/whatsNew')
    registerWhatsNewHandlers()
    const delayed = deferred<Response>()
    fixture.fetch.mockReturnValueOnce(delayed.promise)
    rendererEvent('showWhatsNew')
    const win = FakeWindow.windows[0]
    win.paint()
    await vi.advanceTimersByTimeAsync(12_000)
    expect(latestState(win)).toEqual({ status: 'error' })
    expect(fixture.fetch.mock.lastCall?.[1]?.signal?.aborted).toBe(true)
    expect(fixture.persist).not.toHaveBeenCalled()
    rendererEvent('whatsNew-retry', {})
    expect(fixture.fetch).toHaveBeenCalledOnce()
    fixture.fetch.mockResolvedValueOnce(releaseResponse())
    rendererEvent('whatsNew-retry', win.webContents)
    expect(latestState(win)).toEqual({ status: 'loading' })
    await vi.advanceTimersByTimeAsync(0)
    expect(latestState(win)).toMatchObject({ status: 'ready' })
    win.close()
    await vi.advanceTimersByTimeAsync(0)
    expect(fixture.persist).not.toHaveBeenCalled()
    delayed.resolve(releaseResponse())
  })

  it('等请求时关闭的窗口不会被旧结果重新打开', async () => {
    const { maybeShowWhatsNew, registerWhatsNewHandlers } = await import('../services/whatsNew')
    registerWhatsNewHandlers()
    const response = deferred<Response>()
    fixture.fetch.mockReturnValueOnce(response.promise)
    const automatic = maybeShowWhatsNew()
    rendererEvent('showWhatsNew')
    const win = FakeWindow.windows[0]
    win.paint()
    win.close()
    response.resolve(releaseResponse())
    await automatic
    expect(FakeWindow.windows).toHaveLength(1)
    expect(fixture.persist).not.toHaveBeenCalled()
  })

  it('窗口资源加载失败后可重新打开', async () => {
    const { registerWhatsNewHandlers } = await import('../services/whatsNew')
    registerWhatsNewHandlers()
    FakeWindow.load.mockRejectedValueOnce(new Error('Missing release notes page'))
    fixture.fetch.mockImplementation(async () => releaseResponse())
    rendererEvent('showWhatsNew')
    await vi.waitFor(() => expect(FakeWindow.windows[0].destroyed).toBe(true))
    rendererEvent('showWhatsNew')
    const win = FakeWindow.windows[1]
    win.paint()
    await vi.waitFor(() => expect(latestState(win)).toMatchObject({ status: 'ready' }))
    expect(fixture.persist).not.toHaveBeenCalled()
  })
})
