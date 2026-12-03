import { app, ipcMain } from 'electron'
import { autoUpdater, type UpdateInfo } from 'electron-updater'
import {
  EMPTY_APP_UPDATE_STATE,
  type AppUpdateState,
  type AppUpdateInstallMode
} from '@shared/appUpdate'
import { GITHUB_RELEASES_URL } from '@shared/productBrand'
import { resolveReleaseNotesChannel, type ReleaseNotesRangePayload } from '@shared/releaseNotes'
import { fetchReleaseNotesRange } from './releaseNotes'
import { logIfUnexpectedUpdateError } from './updateError'
import { isLibraryMergeActive } from './libraryMerge'
import { isLibraryRelocateActive } from './libraryRelocate'
import { installResumableAutoUpdaterDownload } from './resumableAutoUpdaterDownload'
import { installPublishedReleaseUpdateProvider } from './publishedReleaseUpdateProvider'
import { updateDownloadDiagnosticLogger } from './updateDownloadDiagnostic'
import { openSafeExternalUrl } from '../window/externalNavigation'
import { resolveMacUpdateStrategy } from './macInPlaceUpdate'

const DEFAULT_MANUAL_URL = `${GITHUB_RELEASES_URL}/latest`
const NOTES_TIMEOUT_MS = 15_000

let state: AppUpdateState = { ...EMPTY_APP_UPDATE_STATE }
let sendEvent: ((channel: string, payload: unknown) => void) | null = null
let listenersRegistered = false
let handlersRegistered = false
let startingDownload = false
let activeCheck: { silent: boolean; task: Promise<AppUpdateState> } | null = null
let activeNotes: AbortController | null = null

const resolveInstallMode = (): AppUpdateInstallMode =>
  process.platform === 'darwin' && resolveMacUpdateStrategy() === 'manual' ? 'manual' : 'auto'

const publish = (patch: Partial<AppUpdateState>) => {
  state = { ...state, ...patch, updatedAt: Math.max(Date.now(), state.updatedAt + 1) }
  sendEvent?.('app-update:state', state)
}

const freshState = () => ({
  ...EMPTY_APP_UPDATE_STATE,
  channel: resolveReleaseNotesChannel(app.getVersion()),
  installMode: resolveInstallMode(),
  revealRequest: state.revealRequest,
  updatedAt: state.updatedAt
})

export const setUpdateEventSender = (
  sender: ((channel: string, payload: unknown) => void) | null
) => {
  sendEvent = sender
  if (sender) sender('app-update:state', state)
}

const publishError = (error: unknown, phase: 'check' | 'download' | 'install', silent = false) => {
  const { kind, message } = logIfUnexpectedUpdateError(`[appUpdate] ${phase} failed`, error)
  if (silent) {
    publish(freshState())
    return
  }
  publish({
    status: phase === 'install' ? 'downloaded' : 'error',
    installMode: phase === 'install' && kind === 'signature' ? 'manual' : state.installMode,
    errorKind: phase === 'install' && kind === 'unknown' ? 'install' : kind,
    error: message,
    manualUrl: kind === 'gone' ? DEFAULT_MANUAL_URL : state.manualUrl || DEFAULT_MANUAL_URL,
    silent: false
  })
}

const notesFromManifest = (
  info: UpdateInfo,
  tag: string,
  manualUrl: string,
  currentVersion: string
): ReleaseNotesRangePayload | null => {
  const body = typeof info.releaseNotes === 'string' ? info.releaseNotes.trim() : ''
  if (!body) return null
  return {
    currentVersion,
    latestVersion: info.version,
    channel: resolveReleaseNotesChannel(currentVersion),
    releases: [
      {
        title: info.releaseName || tag,
        tagName: tag,
        version: info.version,
        publishedAt: info.releaseDate || '',
        htmlUrl: manualUrl,
        body
      }
    ]
  }
}

const fetchNotesForUpdate = async (fallback: ReleaseNotesRangePayload | null) => {
  const { version } = state
  const currentVersion = app.getVersion()
  const controller = new AbortController()
  activeNotes = controller
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller.abort()
        resolve(null)
      }, NOTES_TIMEOUT_MS)
    })
    const notes = await Promise.race([
      fetchReleaseNotesRange(currentVersion, version, controller.signal),
      timeout
    ])
    if (activeNotes === controller) {
      publish({
        releaseNotes: notes?.releases.length ? notes : fallback,
        releaseNotesLoading: false
      })
    }
  } catch (error) {
    if (activeNotes === controller) {
      publish({ releaseNotes: fallback, releaseNotesLoading: false })
      logIfUnexpectedUpdateError('[appUpdate] fetch release notes failed', error)
    }
  } finally {
    clearTimeout(timer)
    if (activeNotes === controller) activeNotes = null
  }
}

const rememberAvailable = (info: UpdateInfo & { tag?: string }) => {
  const tag = info.tag?.trim() || info.version
  const manualUrl = `${GITHUB_RELEASES_URL}/tag/${encodeURIComponent(tag)}`
  const fallback = notesFromManifest(info, tag, manualUrl, app.getVersion())
  publish({
    status: 'available',
    version: info.version,
    releaseDate: info.releaseDate || '',
    channel: resolveReleaseNotesChannel(info.version),
    manualUrl,
    releaseNotes: fallback,
    releaseNotesLoading: true,
    silent: false
  })
  void fetchNotesForUpdate(fallback)
}

const registerListeners = () => {
  if (listenersRegistered) return
  listenersRegistered = true
  autoUpdater.logger = updateDownloadDiagnosticLogger
  installResumableAutoUpdaterDownload(autoUpdater)
  installPublishedReleaseUpdateProvider(autoUpdater)

  autoUpdater.on('download-progress', (progress) => {
    if (state.status !== 'downloading') return
    const totalBytes = Math.max(0, Number(progress.total) || 0)
    const transferredBytes = Math.max(0, Number(progress.transferred) || 0)
    const percent = Math.max(0, Math.min(100, Number(progress.percent) || 0))
    publish({ totalBytes, transferredBytes, percent })
  })

  autoUpdater.on('error', (error) => {
    // 检查和下载的 Promise 会拒绝并报告同一个错误。
    if (activeCheck || state.status === 'downloading') return
    if (state.status === 'installing' || state.status === 'downloaded') {
      publishError(error, 'install')
    } else {
      logIfUnexpectedUpdateError('[appUpdate] autoUpdater error', error)
    }
  })
}

const applyChannelConfig = () => {
  const isPrerelease = resolveReleaseNotesChannel(app.getVersion()) === 'rc'
  autoUpdater.allowPrerelease = isPrerelease
  if (isPrerelease && /-rc[.-]/i.test(app.getVersion())) autoUpdater.channel = 'rc'
}

const canRevealWithoutChecking = () =>
  state.status === 'downloading' || state.status === 'downloaded' || state.status === 'installing'

export const checkForUpdates = (options?: { silent?: boolean }): Promise<AppUpdateState> => {
  init()
  const silent = options?.silent === true
  const revealRequest = silent ? state.revealRequest : state.revealRequest + 1
  if (activeCheck) {
    if (!silent) {
      activeCheck.silent = false
      publish({ silent: false, revealRequest })
    }
    return activeCheck.task
  }
  if (canRevealWithoutChecking()) {
    if (!silent) publish({ revealRequest })
    return Promise.resolve(state)
  }

  activeNotes?.abort()
  activeNotes = null
  const check = {
    silent,
    task: Promise.resolve().then(async () => {
      try {
        const result = await autoUpdater.checkForUpdates()
        const currentVersion = app.getVersion()
        if (!result) {
          if (check.silent) publish(freshState())
          else publish({ status: 'error', errorKind: 'unsupported', manualUrl: DEFAULT_MANUAL_URL })
        } else if (
          result.isUpdateAvailable &&
          result.updateInfo.version &&
          resolveReleaseNotesChannel(result.updateInfo.version) ===
            resolveReleaseNotesChannel(currentVersion)
        ) {
          rememberAvailable(result.updateInfo)
        } else {
          publish({ status: 'latest', version: currentVersion, silent: check.silent })
        }
      } catch (error) {
        publishError(error, 'check', check.silent)
      } finally {
        activeCheck = null
      }
      return state
    })
  }
  activeCheck = check
  publish({ ...freshState(), status: 'checking', silent, revealRequest })
  return check.task
}

export const startDownload = async () => {
  init()
  if (startingDownload || activeCheck || !['available', 'error'].includes(state.status))
    return state
  startingDownload = true
  try {
    if (state.status === 'error') await checkForUpdates()
    if (state.status !== 'available') return state
    const installMode = resolveInstallMode()
    if (installMode === 'manual') {
      if (state.installMode !== installMode) publish({ installMode })
      return state
    }

    publish({
      status: 'downloading',
      percent: 0,
      transferredBytes: 0,
      totalBytes: 0,
      errorKind: '',
      error: '',
      silent: false
    })
    void Promise.resolve()
      .then(() => autoUpdater.downloadUpdate())
      .then(() => publish({ status: 'downloaded', percent: 100 }))
      .catch((error) => publishError(error, 'download'))
    return state
  } finally {
    startingDownload = false
  }
}

export const installAndRestart = () => {
  if (state.status !== 'downloaded') return state
  if (isLibraryMergeActive() || isLibraryRelocateActive()) {
    publish({ errorKind: 'busy', error: '' })
    return state
  }
  const installMode = resolveInstallMode()
  if (installMode === 'manual') {
    publish({ installMode, errorKind: '', error: '' })
    return state
  }
  publish({ status: 'installing', errorKind: '', error: '' })
  try {
    autoUpdater.quitAndInstall()
  } catch (error) {
    publishError(error, 'install')
  }
  return state
}

export const openManualDownload = () => {
  openSafeExternalUrl(state.manualUrl || DEFAULT_MANUAL_URL)
}

export const getState = () => state

export const registerHandlers = () => {
  if (handlersRegistered) return
  handlersRegistered = true
  ipcMain.handle('app-update:get-state', () => state)
  ipcMain.handle('app-update:check', () => {
    void checkForUpdates()
    return state
  })
  ipcMain.handle('app-update:download', () => startDownload())
  ipcMain.handle('app-update:install', () => installAndRestart())
  ipcMain.handle('app-update:open-manual-download', () => {
    openManualDownload()
    return true
  })
}

export const init = () => {
  registerHandlers()
  registerListeners()
  autoUpdater.autoDownload = false
  applyChannelConfig()
}

export default {
  init,
  setUpdateEventSender,
  checkForUpdates,
  startDownload,
  installAndRestart,
  openManualDownload,
  getState,
  registerHandlers
}
