// Run: pnpm exec vitest run src/main/errorReport.spec.ts
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import errorReport from './errorReport'

const state = vi.hoisted(() => ({
  config: { settingConfigFileUrl: '' },
  file: '',
  store: {
    settingConfig: {
      enableErrorReport: true,
      errorReportUsageMsSinceLastSuccess: 0,
      errorReportRetryMsSinceLastFailure: -1,
      lastRunAppVersion: ''
    }
  },
  upload: vi.fn(),
  resolve: vi.fn(),
  error: vi.fn()
}))

vi.mock('./store', () => ({ default: state.store }))
vi.mock('./url', () => ({ default: state.config }))
vi.mock('./log', () => ({
  getLogPath: () => state.file,
  clearLogFileSync: () => fs.writeFileSync(state.file, ''),
  log: { error: state.error }
}))
vi.mock('./fetchWithSystemProxy', () => ({ fetchWithSystemProxy: state.upload }))
vi.mock('./serverDiscovery', () => ({ resolveBaseUrl: state.resolve }))

const hour = 3_600_000
const version = '2.0.2-rc.2'
const line = '[v2.0.2-rc.1] [ERROR] 上传前 🎵\n'
const accepted = { ok: true, status: 200, json: async () => ({ success: true }) }
const disk = () => JSON.parse(fs.readFileSync(state.config.settingConfigFileUrl, 'utf8'))
const logText = () => fs.readFileSync(state.file, 'utf8')
let dir: string

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frkb-report-'))
  state.config.settingConfigFileUrl = path.join(dir, 'settings.json')
  state.file = path.join(dir, 'log.txt')
  fs.writeFileSync(state.file, line)
  state.store.settingConfig = {
    lastRunAppVersion: '2.0.2-rc.1',
    enableErrorReport: true,
    errorReportUsageMsSinceLastSuccess: 100 * hour - 5000,
    errorReportRetryMsSinceLastFailure: -1
  }
  state.resolve.mockResolvedValue('https://report.invalid')
  state.upload.mockResolvedValue(accepted)
})

afterEach(() => {
  errorReport.stop()
  vi.restoreAllMocks()
  vi.useRealTimers()
  fs.rmSync(dir, { recursive: true, force: true })
})

function start() {
  const intervals = vi.spyOn(globalThis, 'setInterval')
  errorReport.setup(version)
  const tick = intervals.mock.calls[0][0]
  if (typeof tick !== 'function') throw new Error('No upload timer')
  return async () => {
    await tick()
  }
}

it('preserves usage and an outstanding retry across upgrades and normal exits', async () => {
  const before = state.store.settingConfig
  before.errorReportRetryMsSinceLastFailure = 30_000
  const tick = start()
  expect(disk()).toMatchObject({ ...before, lastRunAppVersion: version })
  expect(logText()).toBe(line)
  await tick()
  expect(state.upload).not.toHaveBeenCalled()
  errorReport.stop()
  expect(disk()).toMatchObject({
    errorReportUsageMsSinceLastSuccess: 100 * hour,
    errorReportRetryMsSinceLastFailure: 35_000
  })
})

it('checkpoints time before quitting, even when there are no other settings writes', async () => {
  state.store.settingConfig.errorReportUsageMsSinceLastSuccess = 0
  const tick = start()
  for (let i = 0; i < 60; ++i) await tick()
  expect(disk().errorReportUsageMsSinceLastSuccess).toBe(300_000)
  expect(state.upload).not.toHaveBeenCalled()
})

it('keeps the previous upgrade cleanup when reporting is disabled', async () => {
  state.store.settingConfig.enableErrorReport = false
  await start()()
  expect(logText()).toBe('')
  expect(disk().errorReportUsageMsSinceLastSuccess).toBe(0)
  expect(state.resolve).not.toHaveBeenCalled()
})

it('only removes acknowledged bytes and updates the latest settings object', async () => {
  const appended = '[v2.0.2-rc.2] [ERROR] 上传期间的报错\n'
  state.upload.mockImplementationOnce(async () => {
    state.store.settingConfig = { ...state.store.settingConfig }
    fs.appendFileSync(state.file, appended)
    return accepted
  })
  await start()()
  expect(state.upload).toHaveBeenCalledWith(
    'https://report.invalid/frkbapi/v1/error-report/upload',
    expect.objectContaining({ body: line })
  )
  expect(logText()).toBe(appended)
  expect(disk().errorReportUsageMsSinceLastSuccess).toBe(0)
  expect(state.store.settingConfig.errorReportUsageMsSinceLastSuccess).toBe(0)
  expect(fs.readdirSync(dir).sort()).toEqual(['log.txt', 'settings.json'])
})

it('does not truncate a rotated file or allow an overlapping tick', async () => {
  const tick = start()
  state.upload.mockImplementationOnce(async () => {
    fs.writeFileSync(state.file, 'new content')
    await tick()
    return accepted
  })
  await tick()
  expect(state.upload).toHaveBeenCalledTimes(1)
  expect(logText()).toBe('new content')
})

it('does not send if the user disables reporting during server discovery', async () => {
  state.resolve.mockImplementationOnce(async () => {
    state.store.settingConfig.enableErrorReport = false
    return 'https://report.invalid'
  })
  await start()()
  expect(state.upload).not.toHaveBeenCalled()
  expect(logText()).toBe(line)
})

it('keeps unreadable logs on the one hour retry cycle instead of resetting usage', async () => {
  const read = vi.spyOn(fs.promises, 'readFile').mockRejectedValueOnce(new Error('EIO'))
  const tick = start()
  await tick()
  read.mockRestore()
  expect(state.error).toHaveBeenCalledWith('[errorReport] 读取日志失败', expect.any(Error))
  expect(disk().errorReportRetryMsSinceLastFailure).toBe(0)
  expect(disk().errorReportUsageMsSinceLastSuccess).toBe(100 * hour)
  await tick()
  expect(state.upload).not.toHaveBeenCalled()
  expect(logText()).toBe(line)
})

it('records server error codes without logging arbitrary response fields', async () => {
  state.upload.mockResolvedValueOnce({
    ok: false,
    status: 403,
    json: async () => ({ success: false, error: 'INVALID_CLIENT', message: 'private-fixture' })
  })
  await start()()
  expect(state.error).toHaveBeenCalledWith('[errorReport] 上报失败', {
    status: 403,
    code: 'INVALID_CLIENT'
  })
  expect(JSON.stringify(state.error.mock.calls)).not.toContain('private-fixture')
  expect(logText()).toBe(line)
  expect(disk().errorReportRetryMsSinceLastFailure).toBe(0)
})

it('retains the file on a negative ack, retries after an hour, then clears just that log', async () => {
  state.upload.mockResolvedValueOnce({ ok: true, json: async () => ({ success: false }) })
  const tick = start()
  await tick()
  expect(logText()).toBe(line)
  expect(disk().errorReportRetryMsSinceLastFailure).toBe(0)
  state.store.settingConfig.errorReportRetryMsSinceLastFailure = hour - 10_000
  await tick()
  expect(state.upload).toHaveBeenCalledTimes(1)
  await tick()
  expect(state.upload).toHaveBeenCalledTimes(2)
  expect(logText()).toBe('')
  expect(disk().errorReportRetryMsSinceLastFailure).toBe(-1)
})

it('stops retrying an empty log', async () => {
  state.store.settingConfig.errorReportRetryMsSinceLastFailure = hour - 5000
  fs.writeFileSync(state.file, '')
  await start()()
  expect(disk().errorReportRetryMsSinceLastFailure).toBe(-1)
  expect(disk().errorReportUsageMsSinceLastSuccess).toBe(0)
  expect(state.upload).not.toHaveBeenCalled()
})
