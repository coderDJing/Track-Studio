import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import store from './store'
import { clearLogFileSync, getLogPath, log } from './log'
import {
  persistSettingConfig,
  persistSettingConfigSync,
  queueSettingUpdate
} from './settingsPersistence'
import { fetchWithSystemProxy } from './fetchWithSystemProxy'
import { resolveBaseUrl } from './serverDiscovery'

const USAGE_UPLOAD_THRESHOLD_MS = 100 * 60 * 60 * 1000
const RETRY_THRESHOLD_MS = 60 * 60 * 1000
const CHECKPOINT_MS = 5 * 60 * 1000
const TICK_MS = 5000

const ERROR_API = {
  PATH: '/frkbapi/v1/error-report/upload',
  API_SECRET_KEY: process.env.CLOUD_SYNC_API_SECRET_KEY || ''
}

let timer: NodeJS.Timeout | null = null
let tickInFlight = false
let unsavedMs = 0

// 上传期间还会有新日志。只移除服务端已确认的字节前缀，若文件已轮转则保留现有内容。
// 本进程的日志追加是同步的，检查与原子替换之间不能让出事件循环。
function acknowledgeUpload(file: string, uploaded: Buffer) {
  const current = fs.readFileSync(file)
  if (!current.subarray(0, uploaded.length).equals(uploaded)) return
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(temporary, current.subarray(uploaded.length), { flag: 'wx', mode: 0o600 })
    fs.renameSync(temporary, file)
  } finally {
    fs.rmSync(temporary, { force: true })
  }
}

async function uploadLogText(text: string): Promise<boolean> {
  try {
    const baseUrl = await resolveBaseUrl()
    if (!timer || !store.settingConfig.enableErrorReport) return false
    const res = await fetchWithSystemProxy(`${baseUrl}${ERROR_API.PATH}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ERROR_API.API_SECRET_KEY}`,
        'Content-Type': 'text/plain'
      },
      body: text,
      signal: AbortSignal.timeout(60_000)
    })
    const json = (await res.json().catch(() => null)) as {
      success?: boolean
      error?: unknown
    } | null
    const ok = res.ok && json?.success === true
    if (!ok) {
      // 只记录服务端错误码，不把代理返回的整段响应写进下一次上报。
      const code =
        typeof json?.error === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(json.error)
          ? json.error
          : 'INVALID_RESPONSE'
      log.error('[errorReport] 上报失败', { status: res.status, code })
    }
    return ok
  } catch (e) {
    log.error('[errorReport] 上报异常', e)
    return false
  }
}

async function uploadPendingLog(): Promise<boolean> {
  const file = getLogPath()
  let pending: Buffer
  try {
    pending = await fs.promises.readFile(file)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return true
    log.error('[errorReport] 读取日志失败', error)
    return false
  }
  const text = pending.toString('utf8')
  if (!text.trim()) return true
  if (!(await uploadLogText(text))) return false
  try {
    acknowledgeUpload(file, pending)
  } catch (error) {
    log.error('[errorReport] 清理已上传日志失败', error)
  }
  return true
}

async function checkpoint() {
  await persistSettingConfig()
  unsavedMs = 0
}

async function advanceClock() {
  const setting = store.settingConfig
  if (!timer || !setting.enableErrorReport) return false
  if (!Number.isFinite(setting.errorReportUsageMsSinceLastSuccess)) {
    setting.errorReportUsageMsSinceLastSuccess = 0
  }
  if (!Number.isFinite(setting.errorReportRetryMsSinceLastFailure)) {
    setting.errorReportRetryMsSinceLastFailure = -1
  }
  setting.errorReportUsageMsSinceLastSuccess += TICK_MS
  unsavedMs += TICK_MS
  const retrying = setting.errorReportRetryMsSinceLastFailure >= 0
  if (retrying) setting.errorReportRetryMsSinceLastFailure += TICK_MS
  const due = retrying
    ? setting.errorReportRetryMsSinceLastFailure >= RETRY_THRESHOLD_MS
    : setting.errorReportUsageMsSinceLastSuccess >= USAGE_UPLOAD_THRESHOLD_MS
  if (!due && unsavedMs % CHECKPOINT_MS === 0) await checkpoint()
  return due
}

async function onTick() {
  if (tickInFlight) return
  tickInFlight = true
  try {
    if (!(await queueSettingUpdate(advanceClock))) return
    // 上传期间允许保存设置。完成后从主进程重新取当前配置，避免修改过期对象。
    const success = await uploadPendingLog()
    await queueSettingUpdate(async () => {
      if (!timer || !store.settingConfig.enableErrorReport) return
      const setting = store.settingConfig
      if (success) setting.errorReportUsageMsSinceLastSuccess = 0
      setting.errorReportRetryMsSinceLastFailure = success ? -1 : 0
      await checkpoint()
    })
  } catch (error) {
    log.error('[errorReport] 更新上报进度失败', error)
  } finally {
    tickInFlight = false
  }
}

function saveProgressSync() {
  try {
    persistSettingConfigSync()
    unsavedMs = 0
  } catch (error) {
    log.error('[errorReport] 保存上报进度失败', error)
  }
}

function setup(packagedVersion?: string) {
  const setting = store.settingConfig
  if (packagedVersion && packagedVersion !== setting.lastRunAppVersion) {
    // 每行已记录版本。开启上报时，即使频繁升级 RC 也保留待上传日志及重试进度。
    if (!setting.enableErrorReport) {
      clearLogFileSync()
      setting.errorReportUsageMsSinceLastSuccess = 0
      setting.errorReportRetryMsSinceLastFailure = -1
    }
    setting.lastRunAppVersion = packagedVersion
    saveProgressSync()
  }
  if (!timer) timer = setInterval(onTick, TICK_MS)
}

function stop() {
  if (!timer) return
  clearInterval(timer)
  timer = null
  if (unsavedMs > 0) saveProgressSync()
}

export default { setup, stop }
