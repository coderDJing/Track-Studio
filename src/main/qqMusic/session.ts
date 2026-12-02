import { app, safeStorage } from 'electron'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { Worker, MessageChannel } from 'node:worker_threads'
import { resolveMainWorkerPath } from '../workerPath'
import { getSystemProxy } from '../utils'
import type { QqChannel } from '@shared/qqMusic'
import { QqDownloadError } from './downloadIssue'

export function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

type Session = { secret: string; token: string }
let saved: Session | undefined
let version = 0
let ticket: { id: string; key: string; channel: QqChannel } | undefined
let workerPromise: Promise<Worker> | undefined
let refresh: Promise<void> | undefined
let lastRefresh = 0

const file = () => path.join(app.getPath('userData'), 'qq-music-session.bin')
function session(): Session {
  if (saved) return saved
  if (existsSync(file()) && safeStorage.isEncryptionAvailable()) {
    const state = object(JSON.parse(safeStorage.decryptString(readFileSync(file()))))
    if (typeof state.secret === 'string' && typeof state.token === 'string') {
      return (saved = { secret: state.secret, token: state.token })
    }
  }
  const state = { secret: randomBytes(32).toString('hex'), token: '' }
  persist(state)
  saved = state
  return state
}
function persist(state: Session) {
  if (safeStorage.isEncryptionAvailable()) {
    const tmp = file() + '.' + randomUUID()
    try {
      writeFileSync(tmp, safeStorage.encryptString(JSON.stringify(state)), { mode: 0o600 })
      renameSync(tmp, file())
    } finally {
      rmSync(tmp, { force: true })
    }
  }
}
function saveToken(token: string) {
  const state = { ...session(), token }
  persist(state)
  saved = state
}
async function worker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = getSystemProxy()
      .then((proxy) => {
        const instance = new Worker(resolveMainWorkerPath(__dirname, 'qqMusicWorker.js'), {
          workerData: { proxy },
          env: { ...process.env, LOG_LEVEL: 'error' }
        })
        instance.on('error', () => {})
        instance.once('exit', () => {
          workerPromise = undefined
        })
        instance.unref()
        return instance
      })
      .catch((error) => {
        workerPromise = undefined
        throw error
      })
  }
  return workerPromise
}
async function call(route: string, method = 'GET', appQr = false, body?: Record<string, unknown>) {
  const { secret, token } = session()
  const process = await worker()
  return await new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    const finish = () => {
      clearTimeout(timeout)
      process.off('exit', stopped)
      port1.close()
    }
    const stopped = () => {
      finish()
      reject(new Error('QQ 音乐服务未响应'))
    }
    const timeout = setTimeout(stopped, 60_000)
    process.once('exit', stopped)
    port1.once('message', (reply) => {
      finish()
      resolve(reply)
    })
    process.postMessage({ port: port2, path: route, method, secret, token, appQr, body }, [port2])
  })
}
export const sessionVersion = () => version
export const loggedIn = () => Boolean(session().token)
export function assertSession(expected: number) {
  if (version !== expected || !loggedIn())
    throw new QqDownloadError('login', '请重新扫码登录 QQ 音乐')
}
export async function api(
  route: string,
  authenticated = true,
  appQr = false,
  body?: Record<string, unknown>
) {
  const before = version
  if (authenticated && loggedIn() && Date.now() - lastRefresh > 60 * 60_000) {
    if (!refresh)
      refresh = (async () => {
        const result = await call('/login/refresh', 'POST')
        assertSession(before)
        const token = object(result.body.data).token
        if (typeof token !== 'string' || !token) {
          if (result.status === 401) {
            logout()
            throw new QqDownloadError('login', 'QQ 音乐登录已过期，请重新扫码')
          }
          throw new Error('QQ 音乐会话续期失败，请稍后重试')
        }
        if (token !== session().token) saveToken(token)
        lastRefresh = Date.now()
      })().finally(() => {
        refresh = undefined
      })
    await refresh
    assertSession(before)
  }
  if (authenticated) assertSession(before)
  const reply = await call(route, body ? 'POST' : 'GET', appQr, body)
  if (before !== version) throw new Error('QQ 音乐账号已切换')
  if (authenticated && reply.status === 401) {
    logout()
    throw new QqDownloadError('login', 'QQ 音乐登录已过期，请重新扫码')
  }
  if (reply.status >= 400) throw new Error('QQ 音乐请求失败（' + reply.status + '）')
  return reply.body
}
export async function startLogin(channel: QqChannel) {
  const id = randomUUID()
  ticket = { id, key: '', channel }
  const data = object(
    (await api('/login/qr/key?channel=' + channel, false, channel === 'qqmusic')).data
  )
  if (ticket?.id !== id || typeof data.unikey !== 'string') throw new Error('二维码已失效')
  const key = data.unikey
  ticket.key = key
  const qr = object(
    (await api('/login/qr/create?key=' + encodeURIComponent(key), false, channel === 'qqmusic'))
      .data
  )
  if (ticket?.id !== id || typeof qr.qrimg !== 'string' || !qr.qrimg.startsWith('data:image/')) {
    throw new Error('无法获取 QQ 音乐二维码')
  }
  return { unikey: id, qrDataUrl: qr.qrimg }
}
export function cancelLogin(id: string) {
  if (ticket?.id === id) ticket = undefined
}
export async function pollLogin(id: string) {
  const active = ticket
  if (!active || id !== active.id || !active.key) return { code: 800 }
  const body = await api(
    '/login/qr/check?key=' + encodeURIComponent(active.key),
    false,
    active.channel === 'qqmusic'
  )
  if (ticket !== active) return { code: 800 }
  const code = Number(body.code)
  if (code === 803) {
    const token = String(body.cookie || '').match(/(?:^|;\s*)qqmusic_session=([^;]+)/)?.[1]
    if (!token) throw new Error('QQ 音乐登录未返回会话')
    saveToken(token)
    lastRefresh = Date.now()
    version++
    ticket = undefined
  }
  return { code }
}
export function logout() {
  ticket = undefined
  version++
  saveToken('')
}
