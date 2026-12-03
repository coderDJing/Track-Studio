import { app, ipcMain, type BrowserWindow } from 'electron'
import { is } from '@electron-toolkit/utils'
import { log } from '../log'
import store from '../store'
import whatsNewWindow from '../window/whatsNewWindow'
import { persistSettingConfig, queueSettingUpdate } from '../settingsPersistence'
import { fetchWithSystemProxy } from '../fetchWithSystemProxy'
import { GITHUB_RELEASES_LATEST_API_URL, buildProductUserAgent } from '../../shared/productBrand'
import { isLibrarySetupActive } from '../librarySetupState'
import type { WhatsNewRelease } from '../../shared/whatsNew'
import { normalizeReleaseVersion } from '../../shared/releaseNotes'

const REQUEST_TIMEOUT_MS = 12_000

type Lookup = {
  manualWindow?: BrowserWindow
  task: Promise<void>
}
let lookup: Lookup | undefined
let openedManually = false

const toSafeString = (value: unknown) => (typeof value === 'string' ? value : '')

const writeSeenVersion = (currentVersion: string) =>
  queueSettingUpdate(async () => {
    const current = store.settingConfig
    if (current.lastSeenWhatsNewVersion === currentVersion && !current.pendingWhatsNewForVersion)
      return
    const next = {
      ...current,
      lastSeenWhatsNewVersion: currentVersion,
      pendingWhatsNewForVersion: ''
    }
    await persistSettingConfig(next)
    store.settingConfig = next
  })

const writePendingVersion = (currentVersion: string) =>
  queueSettingUpdate(async () => {
    const current = store.settingConfig
    if (
      current.lastSeenWhatsNewVersion === currentVersion ||
      current.pendingWhatsNewForVersion === currentVersion
    )
      return
    const next = { ...current, pendingWhatsNewForVersion: currentVersion }
    await persistSettingConfig(next)
    store.settingConfig = next
  })

async function fetchLatestStableRelease(
  currentVersion: string,
  signal: AbortSignal
): Promise<WhatsNewRelease | null> {
  try {
    const response = await fetchWithSystemProxy(GITHUB_RELEASES_LATEST_API_URL, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': buildProductUserAgent(currentVersion)
      },
      signal
    })
    if (!response.ok) {
      log.error('[whats-new] 拉取正式版本日志失败', { status: response.status })
      return null
    }
    const data = await response.json()
    const tagName = toSafeString(data?.tag_name)
    if (
      !/^\d+\.\d+\.\d+$/.test(normalizeReleaseVersion(tagName)) ||
      data?.draft ||
      data?.prerelease
    ) {
      log.error('[whats-new] 发布记录缺少有效正式版本号')
      return null
    }
    return {
      title: toSafeString(data.name).trim() || tagName,
      tagName,
      body: toSafeString(data.body),
      publishedAt: toSafeString(data.published_at),
      htmlUrl: toSafeString(data.html_url),
      currentVersion
    }
  } catch (error) {
    if (!signal.aborted) log.error('[whats-new] 拉取正式版本日志异常', error)
    return null
  }
}

async function requestRelease(currentVersion: string): Promise<WhatsNewRelease | null> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort()
        log.error('[whats-new] 拉取发布日志超时')
        resolve(null)
      }, REQUEST_TIMEOUT_MS)
    })
    return await Promise.race([
      fetchLatestStableRelease(currentVersion, controller.signal),
      timeout
    ])
  } finally {
    clearTimeout(timer)
  }
}

function loadRelease(manualWindow?: BrowserWindow): Promise<void> {
  if (lookup) {
    if (manualWindow) lookup.manualWindow = manualWindow
    return lookup.task
  }
  const version = app.getVersion()
  const request: Lookup = {
    manualWindow,
    task: requestRelease(version)
      .then(async (release) => {
        const state = release ? { status: 'ready' as const, release } : { status: 'error' as const }
        if (request.manualWindow) {
          whatsNewWindow.setState(request.manualWindow, state)
        } else if (!openedManually && !isLibrarySetupActive()) {
          if (release) whatsNewWindow.open(state)
          else await writePendingVersion(version)
        }
      })
      .catch((error: unknown) => {
        log.error('[whats-new] 无法完成更新日志请求', error)
      })
      .finally(() => {
        lookup = undefined
      })
  }
  lookup = request
  return request.task
}

export async function maybeShowWhatsNew() {
  const currentVersion = app.getVersion()
  if (openedManually || isLibrarySetupActive() || is.dev || currentVersion.includes('-')) return
  const { lastSeenWhatsNewVersion, pendingWhatsNewForVersion } = store.settingConfig
  if (currentVersion === lastSeenWhatsNewVersion && currentVersion !== pendingWhatsNewForVersion)
    return
  await loadRelease()
}

export function registerWhatsNewHandlers() {
  whatsNewWindow.setOnSeen((release) => {
    void writeSeenVersion(release.currentVersion).catch((error: unknown) => {
      log.error('[whats-new] 记录已查看版本失败', error)
    })
  })
  ipcMain.on('showWhatsNew', () => {
    openedManually = true
    const target = whatsNewWindow.open()
    if (whatsNewWindow.status === 'loading') void loadRelease(target)
  })
  ipcMain.on('whatsNew-retry', (event) => {
    if (!whatsNewWindow.isSender(event.sender) || whatsNewWindow.status !== 'error') return
    const target = whatsNewWindow.instance
    if (!target) return
    whatsNewWindow.setState(target, { status: 'loading' })
    void loadRelease(target)
  })
  ipcMain.on('whatsNew-rendered', (event, tagName: unknown) => {
    whatsNewWindow.markRendered(event.sender, tagName)
  })
  const close = ({ sender }: Electron.IpcMainEvent) => {
    if (whatsNewWindow.isSender(sender)) whatsNewWindow.instance?.close()
  }
  ipcMain.on('whatsNew-acknowledge', close)
  ipcMain.on('whatsNew-toggle-close', close)
  ipcMain.on('whatsNew-toggle-minimize', (event) => {
    if (whatsNewWindow.isSender(event.sender)) whatsNewWindow.instance?.minimize()
  })
}
