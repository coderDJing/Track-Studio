import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUpdateState } from '../../shared/appUpdate'
import type { ReleaseNotesRangePayload } from '../../shared/releaseNotes'

const fixtures = vi.hoisted(() => ({
  check: vi.fn(),
  download: vi.fn(),
  quitAndInstall: vi.fn(),
  notes: vi.fn(),
  isLibraryMergeActive: vi.fn(),
  isLibraryRelocateActive: vi.fn(),
  log: vi.fn()
}))

const updater = new EventEmitter()
vi.mock('electron-updater', () => ({
  autoUpdater: Object.assign(updater, {
    checkForUpdates: fixtures.check,
    downloadUpdate: fixtures.download,
    quitAndInstall: fixtures.quitAndInstall
  })
}))
vi.mock('electron', () => ({
  app: { getVersion: () => '1.3.0' },
  ipcMain: { handle: vi.fn() }
}))
vi.mock('../log', () => ({ log: { error: fixtures.log } }))
vi.mock('./releaseNotes', () => ({ fetchReleaseNotesRange: fixtures.notes }))
vi.mock('./libraryMerge', () => ({ isLibraryMergeActive: fixtures.isLibraryMergeActive }))
vi.mock('./libraryRelocate', () => ({ isLibraryRelocateActive: fixtures.isLibraryRelocateActive }))
vi.mock('./resumableAutoUpdaterDownload', () => ({ installResumableAutoUpdaterDownload: vi.fn() }))
vi.mock('./publishedReleaseUpdateProvider', () => ({
  installPublishedReleaseUpdateProvider: vi.fn()
}))
vi.mock('./updateDownloadDiagnostic', () => ({ updateDownloadDiagnosticLogger: {} }))
vi.mock('../window/externalNavigation', () => ({ openSafeExternalUrl: vi.fn() }))
vi.mock('./macInPlaceUpdate', () => ({ resolveMacUpdateStrategy: () => 'in-place' }))

const defer = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((fulfill, fail) => {
    resolve = fulfill
    reject = fail
  })
  return { promise, resolve, reject }
}

const checkResult = (version: string, available = true) => ({
  isUpdateAvailable: available,
  updateInfo: { version, tag: 'v' + version, releaseNotes: 'Notes ' + version, releaseDate: '' }
})

const notesFor = (version: string): ReleaseNotesRangePayload => ({
  currentVersion: '1.3.0',
  latestVersion: version,
  channel: 'stable',
  releases: [
    {
      tagName: 'v' + version,
      version,
      title: version,
      body: 'Range ' + version,
      publishedAt: '',
      htmlUrl: ''
    }
  ]
})

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  updater.removeAllListeners()
  fixtures.notes.mockResolvedValue(null)
  fixtures.isLibraryMergeActive.mockReturnValue(false)
  fixtures.isLibraryRelocateActive.mockReturnValue(false)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('应用更新状态', () => {
  it('手动点击接管正在运行的静默检查，当前构建不支持时会结束检查', async () => {
    const update = await import('./appUpdateService')
    const result = defer<null>()
    fixtures.check.mockReturnValueOnce(result.promise)
    const silent = update.checkForUpdates({ silent: true })
    expect(update.getState()).toMatchObject({ status: 'checking', silent: true })
    expect(update.checkForUpdates()).toBe(silent)
    expect(update.getState()).toMatchObject({ status: 'checking', silent: false, revealRequest: 1 })
    result.resolve(null)
    await expect(silent).resolves.toMatchObject({ status: 'error', errorKind: 'unsupported' })
    expect(fixtures.check).toHaveBeenCalledOnce()
  })

  it('检查错误只发布一次，无可用版本时清理上一轮数据并显示实际安装版本', async () => {
    const update = await import('./appUpdateService')
    const events: AppUpdateState[] = []
    update.setUpdateEventSender((_channel, data) => events.push(data as AppUpdateState))
    fixtures.check.mockResolvedValueOnce(checkResult('1.4.0'))
    await update.checkForUpdates()
    fixtures.check.mockImplementationOnce(async () => {
      const error = Object.assign(new Error('Timed out'), { code: 'ETIMEDOUT' })
      updater.emit('error', error)
      throw error
    })
    await update.checkForUpdates()
    expect(events.filter((event) => event.status === 'error')).toHaveLength(1)
    fixtures.check.mockResolvedValueOnce(checkResult('1.5.0-rc.20261202', false))
    await expect(update.checkForUpdates()).resolves.toMatchObject({
      status: 'latest',
      version: '1.3.0',
      manualUrl: '',
      releaseNotes: null,
      releaseNotesLoading: false
    })
  })

  it('下载和待安装期间检查只展开卡片，等待安装包准备完成', async () => {
    const update = await import('./appUpdateService')
    fixtures.check.mockResolvedValueOnce(checkResult('1.4.0'))
    const download = defer<string[]>()
    fixtures.download.mockReturnValueOnce(download.promise)
    await update.checkForUpdates()
    expect((await update.startDownload()).status).toBe('downloading')
    updater.emit('download-progress', { total: 1024, transferred: 512, percent: 50 })
    updater.emit('update-downloaded', { version: '1.4.0' })
    expect(await update.checkForUpdates()).toMatchObject({
      status: 'downloading',
      version: '1.4.0',
      percent: 50,
      revealRequest: 2
    })
    download.resolve(['/update.zip'])
    await vi.waitFor(() => expect(update.getState().status).toBe('downloaded'))
    expect(await update.checkForUpdates()).toMatchObject({ status: 'downloaded', revealRequest: 3 })
    expect(fixtures.download).toHaveBeenCalledOnce()
    expect(fixtures.check).toHaveBeenCalledOnce()
  })

  it('旧说明返回时保留当前版本，超时后保留当前发布记录自带的说明', async () => {
    vi.useFakeTimers()
    const update = await import('./appUpdateService')
    fixtures.check
      .mockResolvedValueOnce(checkResult('1.4.0'))
      .mockResolvedValueOnce(checkResult('1.5.0'))
    const oldNotes = defer<ReleaseNotesRangePayload>()
    const newNotes = defer<ReleaseNotesRangePayload>()
    fixtures.notes.mockReturnValueOnce(oldNotes.promise).mockReturnValueOnce(newNotes.promise)
    await update.checkForUpdates()
    const oldSignal = fixtures.notes.mock.lastCall?.[2] as AbortSignal
    await update.checkForUpdates()
    expect(oldSignal.aborted).toBe(true)
    oldNotes.resolve(notesFor('1.4.0'))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(update.getState()).toMatchObject({
      version: '1.5.0',
      releaseNotesLoading: false,
      releaseNotes: { latestVersion: '1.5.0', releases: [{ body: 'Notes 1.5.0' }] }
    })
    newNotes.resolve(notesFor('1.5.0'))
  })

  it('音乐库忙时保留已下载的包，安装失败后能用同一份包重试', async () => {
    const update = await import('./appUpdateService')
    fixtures.check.mockResolvedValueOnce(checkResult('1.4.0'))
    fixtures.download.mockResolvedValueOnce(['/update.zip'])
    await update.checkForUpdates()
    await update.startDownload()
    await vi.waitFor(() => expect(update.getState().status).toBe('downloaded'))
    fixtures.isLibraryRelocateActive.mockReturnValueOnce(true)
    expect(update.installAndRestart()).toMatchObject({ status: 'downloaded', errorKind: 'busy' })
    expect(fixtures.quitAndInstall).not.toHaveBeenCalled()

    fixtures.quitAndInstall.mockImplementationOnce(() => {
      updater.emit('error', new Error('Failed to install'))
    })
    expect(update.installAndRestart()).toMatchObject({ status: 'downloaded', errorKind: 'install' })
    expect(update.installAndRestart()).toMatchObject({ status: 'installing', errorKind: '' })
    update.installAndRestart()
    expect(fixtures.quitAndInstall).toHaveBeenCalledTimes(2)
    expect(fixtures.download).toHaveBeenCalledOnce()
  })
})
