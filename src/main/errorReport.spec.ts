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
      errorReportCooldownUntil: 0,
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

const cooldown = 600_000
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
    errorReportCooldownUntil: 0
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

function start(appVersion = version) {
  const intervals = vi.spyOn(globalThis, 'setInterval')
  errorReport.setup(appVersion)
  const [tick, period] = intervals.mock.calls.at(-1)!
  expect(period).toBe(5000)
  if (typeof tick !== 'function') throw new Error('No upload timer')
  return async () => {
    await tick()
  }
}

it('uploads the first error on the next check without a usage threshold', async () => {
  fs.writeFileSync(state.file, '')
  const tick = start()
  await tick()
  expect(state.resolve).not.toHaveBeenCalled()
  expect(disk().errorReportCooldownUntil).toBe(0)
  fs.appendFileSync(state.file, line)
  await tick()
  expect(state.upload).toHaveBeenCalledTimes(1)
  expect(disk().errorReportCooldownUntil).toBe(Date.now() + cooldown)
})

it('batches errors until the same deadline across restarts and upgrades', async () => {
  const tick = start()
  await tick()
  const deadline = Date.now() + cooldown
  fs.appendFileSync(state.file, line)
  await tick()
  errorReport.stop()
  state.store.settingConfig = disk()
  vi.setSystemTime(deadline - 5000)
  const restarted = start('2.0.2-rc.3')
  fs.appendFileSync(state.file, line)
  await restarted()
  expect(state.upload).toHaveBeenCalledTimes(1)
  expect(disk().errorReportCooldownUntil).toBe(deadline)
  vi.setSystemTime(deadline)
  await restarted()
  expect(state.upload).toHaveBeenCalledTimes(2)
  expect(state.upload.mock.calls[1][1].body).toBe(line + line)
  expect(logText()).toBe('')
})

it('ignores diagnostics, keeps them locally and uploads every error stack line', async () => {
  const header = '2026-12-24T00:00:00.000Z [v2.0.2-rc.2] '
  const info = header + '[INFO] a message containing [ERROR] text\n'
  const warn = header + '[WARN] diagnostic\n'
  const stack = header + '[ERROR] exception\n' + header + '[ERROR]     at method()\n'
  fs.writeFileSync(state.file, info)
  const tick = start()
  const read = vi.spyOn(fs.promises, 'readFile')
  await tick()
  await tick()
  expect(read).toHaveBeenCalledTimes(1)
  expect(state.resolve).not.toHaveBeenCalled()
  fs.appendFileSync(state.file, line + warn + stack)
  await tick()
  expect(state.upload.mock.calls[0][1].body).toBe(line + stack)
  expect(logText()).toBe(info + warn)
})

it('does not send while disabled and checks pending errors when enabled', async () => {
  state.store.settingConfig.lastRunAppVersion = version
  state.store.settingConfig.enableErrorReport = false
  const tick = start()
  await tick()
  expect(state.resolve).not.toHaveBeenCalled()
  expect(logText()).toBe(line)
  state.store.settingConfig.enableErrorReport = true
  await tick()
  expect(state.upload).toHaveBeenCalledTimes(1)
})

it('keeps the previous upgrade cleanup when reporting is disabled', async () => {
  state.store.settingConfig.enableErrorReport = false
  await start()()
  expect(logText()).toBe('')
  expect(disk().errorReportCooldownUntil).toBe(0)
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
  expect(disk().errorReportCooldownUntil).toBe(Date.now() + cooldown)
  expect(state.store.settingConfig.errorReportCooldownUntil).toBe(Date.now() + cooldown)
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

it('applies the cooldown to read failures', async () => {
  const read = vi.spyOn(fs.promises, 'readFile').mockRejectedValueOnce(new Error('EIO'))
  const tick = start()
  await tick()
  read.mockRestore()
  expect(state.error).toHaveBeenCalledWith('[errorReport] 读取日志失败', expect.any(Error))
  expect(disk().errorReportCooldownUntil).toBe(Date.now() + cooldown)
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
  expect(disk().errorReportCooldownUntil).toBe(Date.now() + cooldown)
})

it('keeps failed reports and retries with new errors after the cooldown', async () => {
  state.upload.mockResolvedValueOnce({ ok: true, json: async () => ({ success: false }) })
  const tick = start()
  await tick()
  expect(logText()).toBe(line)
  const deadline = Date.now() + cooldown
  expect(disk().errorReportCooldownUntil).toBe(deadline)
  fs.appendFileSync(state.file, line)
  vi.setSystemTime(deadline - 5000)
  await tick()
  expect(state.upload).toHaveBeenCalledTimes(1)
  vi.setSystemTime(deadline)
  await tick()
  expect(state.upload).toHaveBeenCalledTimes(2)
  expect(state.upload.mock.calls[1][1].body).toBe(line + line)
  expect(logText()).toBe('')
  expect(disk().errorReportCooldownUntil).toBe(deadline + cooldown)
})

it('does not block errors indefinitely when the system clock moves back', async () => {
  state.store.settingConfig.errorReportCooldownUntil = Date.now() + 2 * cooldown
  await start()()
  expect(state.upload).toHaveBeenCalledTimes(1)
})
