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

const COOLDOWN_MS = 10 * 60 * 1000
const TICK_MS = 5000
// log.ts 会为堆栈的每一行写入级别。只匹配行首日志头，避免误传正文提到 ERROR 的诊断。
const ERROR_LINE = /^(?:\d{4}-\d\d-\d\dT\S+ )?\[v[^\]\r\n]+\] \[ERROR\] [^\n]*(?:\n|$)/gm

const ERROR_API = {
  PATH: '/frkbapi/v1/error-report/upload',
  API_SECRET_KEY: process.env.CLOUD_SYNC_API_SECRET_KEY || ''
}

let timer: NodeJS.Timeout | null = null
let tickInFlight = false
let checkedLog: fs.Stats | undefined

// 只从已确认的快照中移除错误行，保留普通日志和上传期间追加的内容。文件轮转后不改写。
// 本进程的日志追加是同步的，检查与原子替换之间不能让出事件循环。
function acknowledgeUpload(file: string, snapshot: Buffer, retained: string) {
  const current = fs.readFileSync(file)
  if (!current.subarray(0, snapshot.length).equals(snapshot)) return
  const remaining = Buffer.concat([Buffer.from(retained), current.subarray(snapshot.length)])
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    fs.writeFileSync(temporary, remaining, { flag: 'wx', mode: 0o600 })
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

async function uploadPendingLog(): Promise<'idle' | 'attempted'> {
  const file = getLogPath()
  let pending: Buffer
  let stat: fs.Stats
  try {
    stat = await fs.promises.stat(file)
    if (
      !stat.size ||
      (checkedLog?.size === stat.size &&
        checkedLog.mtimeMs === stat.mtimeMs &&
        checkedLog.ino === stat.ino)
    ) {
      return 'idle'
    }
    pending = await fs.promises.readFile(file)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 'idle'
    log.error('[errorReport] 读取日志失败', error)
    return 'attempted'
  }
  const text = pending.toString('utf8')
  const errors = text.match(ERROR_LINE)
  if (!errors) {
    checkedLog = stat
    return 'idle'
  }
  checkedLog = undefined
  if (!timer || !store.settingConfig.enableErrorReport) return 'idle'
  if (!(await uploadLogText(errors.join('')))) return 'attempted'
  try {
    acknowledgeUpload(file, pending, text.replace(ERROR_LINE, ''))
  } catch (error) {
    log.error('[errorReport] 清理已上传日志失败', error)
  }
  return 'attempted'
}

async function onTick() {
  const setting = store.settingConfig
  if (!timer || tickInFlight || !setting.enableErrorReport) return
  const remaining = setting.errorReportCooldownUntil - Date.now()
  // 时钟拨回或旧配置异常时不能无限推迟上报。
  if (remaining > 0 && remaining <= COOLDOWN_MS) return
  tickInFlight = true
  try {
    if ((await uploadPendingLog()) === 'idle') return
    // 成功和失败共用冷却期。上传期间允许保存设置，完成后再取最新配置。
    await queueSettingUpdate(async () => {
      if (!timer || !store.settingConfig.enableErrorReport) return
      store.settingConfig.errorReportCooldownUntil = Date.now() + COOLDOWN_MS
      await persistSettingConfig()
    })
  } catch (error) {
    log.error('[errorReport] 更新上报进度失败', error)
  } finally {
    tickInFlight = false
  }
}

function setup(packagedVersion: string) {
  const setting = store.settingConfig
  if (packagedVersion !== setting.lastRunAppVersion) {
    // 每行已记录版本。开启上报时，即使频繁升级 RC 也保留待上传日志及冷却期。
    if (!setting.enableErrorReport) {
      clearLogFileSync()
      setting.errorReportCooldownUntil = 0
    }
    setting.lastRunAppVersion = packagedVersion
    try {
      persistSettingConfigSync()
    } catch (error) {
      log.error('[errorReport] 保存上报进度失败', error)
    }
  }
  if (!timer) timer = setInterval(onTick, TICK_MS)
}

function stop() {
  if (!timer) return
  clearInterval(timer)
  timer = null
  checkedLog = undefined
}

export default { setup, stop }
