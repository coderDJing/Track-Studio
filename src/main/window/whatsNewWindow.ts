import { BrowserWindow, nativeTheme, type WebContents } from 'electron'
import { is } from '@electron-toolkit/utils'
import path from 'node:path'
import type { WhatsNewRelease, WhatsNewState } from '@shared/whatsNew'
import { log } from '../log'
import { restrictExternalNavigation } from './externalNavigation'

type ReleaseWindow = {
  target: BrowserWindow
  state: WhatsNewState
  loaded: boolean
  presented: boolean
  rendered: boolean
}

let current: ReleaseWindow | null = null
let onSeen: ((release: WhatsNewRelease) => void) | undefined

const sendState = (view: ReleaseWindow) => {
  if (view === current && view.loaded && !view.target.isDestroyed()) {
    view.target.webContents.send('whatsNew-data', view.state)
  }
}

const createWindow = (state: WhatsNewState): ReleaseWindow => {
  const target = new BrowserWindow({
    resizable: true,
    width: 650,
    height: 400,
    minWidth: 480,
    minHeight: 300,
    frame: process.platform === 'darwin',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : undefined,
    transparent: false,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#181818' : '#f7f7f7',
    maximizable: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index'),
      sandbox: false,
      backgroundThrottling: false
    }
  })
  const view: ReleaseWindow = { target, state, loaded: false, presented: false, rendered: false }
  current = view
  if (process.platform === 'darwin') {
    try {
      target.setVibrancy('under-window')
    } catch {}
    try {
      const setter = Reflect.get(target, 'setVisualEffectMaterial')
      if (typeof setter === 'function') Reflect.apply(setter, target, ['under-window'])
    } catch {}
  }
  restrictExternalNavigation(target.webContents)

  const handleFailure = (error: unknown) => {
    if (current !== view) return
    log.error('[whats-new] 更新日志窗口加载失败', error)
    view.rendered = false
    target.destroy()
  }
  const timer = setTimeout(() => handleFailure(new Error('Window did not become ready')), 15_000)
  target.webContents.on('did-finish-load', () => {
    view.loaded = true
    sendState(view)
  })
  target.webContents.on('render-process-gone', (_event, details) => handleFailure(details))
  target.once('ready-to-show', () => {
    if (current !== view) return
    clearTimeout(timer)
    view.presented = true
    target.show()
  })
  target.once('closed', () => {
    clearTimeout(timer)
    if (current !== view) return
    current = null
    if (view.presented && view.rendered && view.state.status === 'ready')
      onSeen?.(view.state.release)
  })

  const rendererUrl = process.env.ELECTRON_RENDERER_URL
  const load =
    is.dev && rendererUrl
      ? target.loadURL(`${rendererUrl}/whatsNew.html`)
      : target.loadFile(path.join(__dirname, '../renderer/whatsNew.html'))
  void load.catch(handleFailure)
  return view
}

function open(state: WhatsNewState = { status: 'loading' }): BrowserWindow {
  if (!current) return createWindow(state).target
  const { target } = current
  if (target.isMinimized()) target.restore()
  if (current.presented) target.focus()
  return target
}

function setState(target: BrowserWindow, state: WhatsNewState) {
  if (current?.target !== target || current.state === state) return
  current.state = state
  current.rendered = false
  sendState(current)
}

const isSender = (sender: WebContents) => current?.target.webContents === sender

function markRendered(sender: WebContents, tagName: unknown) {
  if (
    current?.state.status === 'ready' &&
    isSender(sender) &&
    current.state.release.tagName === tagName
  ) {
    current.rendered = true
  }
}

export default {
  get instance() {
    return current?.target ?? null
  },
  get status() {
    return current?.state.status
  },
  setOnSeen(handler: NonNullable<typeof onSeen>) {
    onSeen = handler
  },
  open,
  setState,
  isSender,
  markRendered
}
