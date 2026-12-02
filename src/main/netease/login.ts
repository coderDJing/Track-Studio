import { createHash, randomUUID } from 'node:crypto'
import type { BrowserWindow } from 'electron'
import {
  isNeteaseSocialMethod,
  neteaseLoginMethods,
  type NeteaseLoginMethod
} from '@shared/neteaseLogin'
import store from '../store'
import { NeteaseClient, neteaseClient, type NeteaseAccount } from './client'
import { createQrDataUrl } from './qr'
import { clearSession, saveSession } from './session'
import { openOfficialLogin } from './webLogin'

type Attempt = {
  id: string
  method: NeteaseLoginMethod
  client: NeteaseClient
  library: string
  qrKey?: string
  browser?: ReturnType<typeof openOfficialLogin>
  busy: boolean
  sentAt: number
}
let active: Attempt | undefined
let writes: Promise<void> = Promise.resolve()
function write(operation: () => Promise<void>) {
  const result = writes.then(operation)
  writes = result.catch(() => {})
  return result
}
function requireAttempt(id: unknown) {
  if (!active || active.id !== id || active.library !== store.databaseDir)
    throw new Error('登录方式已切换，请重新登录')
  return active
}
export function cancelLogin(id?: unknown) {
  if (!active || (id !== undefined && active.id !== id)) return
  active.browser?.dispose()
  active = undefined
}
export function logout() {
  cancelLogin()
  return write(clearSession)
}
export async function beginLogin(method: unknown) {
  if (!neteaseLoginMethods.some((v) => v === method)) throw new Error('未知登录方式')
  cancelLogin()
  const attempt: Attempt = {
    id: randomUUID(),
    method: method as NeteaseLoginMethod,
    client: new NeteaseClient(),
    library: store.databaseDir,
    busy: false,
    sentAt: 0
  }
  active = attempt
  if (method === 'app') {
    const qr = await attempt.client.createQrKey()
    requireAttempt(attempt.id)
    attempt.qrKey = qr.unikey
    return { unikey: attempt.id, url: qr.url, qrDataUrl: createQrDataUrl(qr.url, { scale: 8 }) }
  }
  return { unikey: attempt.id }
}
export function showWebLogin(id: unknown, parent: BrowserWindow) {
  const attempt = requireAttempt(id)
  if (attempt.method === 'app') throw new Error('请使用网易云音乐 App 扫码')
  if (attempt.busy) throw new Error('正在核对登录状态，请稍后再试')
  attempt.browser?.dispose()
  attempt.browser = openOfficialLogin(
    parent,
    isNeteaseSocialMethod(attempt.method) ? attempt.method : 'website'
  )
}

async function complete(attempt: Attempt, account: NeteaseAccount | null) {
  if (!attempt.client.isLoggedIn || !account || !/^[1-9]\d*$/.test(account.userId))
    throw new Error('无法确认登录的网易云音乐账号')
  await write(async () => {
    requireAttempt(attempt.id)
    const cookie = attempt.client.exportCookies()
    neteaseClient.clearCookies()
    neteaseClient.importCookies(cookie)
    await saveSession({ cookie, userId: account.userId, nickname: account.nickname })
    cancelLogin(attempt.id)
  })
  return { code: 803, account }
}
export async function pollLogin(id: unknown) {
  const attempt = requireAttempt(id)
  if (attempt.busy) return { code: 801 }
  attempt.busy = true
  try {
    if (attempt.browser) {
      const browser = attempt.browser
      let cookie: string
      try {
        cookie = await browser.credentials()
      } catch (error) {
        browser.dispose()
        attempt.browser = undefined
        throw error
      }
      if (!cookie) {
        if (!browser.closed()) return { code: 801 }
        browser.dispose()
        attempt.browser = undefined
        return { code: 804 }
      }
      requireAttempt(id)
      attempt.client.clearCookies()
      attempt.client.importCookies(cookie)
      try {
        return await complete(attempt, await attempt.client.fetchAccount())
      } catch (error) {
        browser.dispose()
        attempt.browser = undefined
        throw error
      }
    }
    if (!attempt.qrKey) return { code: 801 }
    const state = await attempt.client.checkQr(attempt.qrKey)
    return state.code === 803 ? await complete(attempt, state.account ?? null) : state
  } finally {
    attempt.busy = false
  }
}
function phone(fields: Record<string, unknown>) {
  const number = String(fields.phone ?? '').trim()
  const country = String(fields.country ?? '86')
    .trim()
    .replace(/^\+/, '')
  if (!/^\d{4,15}$/.test(number) || !/^[1-9]\d{0,2}$/.test(country))
    throw new Error('请检查区号和手机号')
  return { number, country }
}
export async function sendSms(id: unknown, fields: Record<string, unknown>) {
  const attempt = requireAttempt(id)
  if (attempt.method !== 'sms' || attempt.busy || Date.now() - attempt.sentAt < 60_000)
    throw new Error('请稍后再发送验证码')
  const { number, country } = phone(fields)
  attempt.busy = true
  try {
    await attempt.client.weapi(
      '/sms/captcha/sent',
      { ctcode: country, cellphone: number, secrete: 'music_middleuser_pclogin' },
      'once'
    )
    attempt.sentAt = Date.now()
  } finally {
    attempt.busy = false
  }
}

export async function submitLogin(id: unknown, fields: Record<string, unknown>) {
  const attempt = requireAttempt(id)
  if (attempt.busy || attempt.browser) throw new Error('请先完成当前登录操作')
  attempt.busy = true
  try {
    if (attempt.client.isLoggedIn) attempt.client.clearCookies()
    if (attempt.method === 'sms') {
      const { number, country } = phone(fields)
      const captcha = String(fields.code ?? '').trim()
      if (!/^\d{4,8}$/.test(captcha)) throw new Error('请检查短信验证码')
      await attempt.client.weapi(
        '/w/login/cellphone',
        {
          type: '1',
          phone: number,
          countrycode: country,
          captcha,
          remember: 'true',
          https: 'true'
        },
        'once'
      )
    } else if (attempt.method === 'email') {
      const username = String(fields.email ?? '').trim()
      if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username) ||
        typeof fields.password !== 'string' ||
        !fields.password
      )
        throw new Error('请输入邮箱和密码')
      const password = createHash('md5').update(fields.password, 'utf8').digest('hex')
      await attempt.client.weapi(
        '/w/login',
        { type: '0', username, password, rememberLogin: 'true', https: 'true' },
        'once'
      )
    } else throw new Error('请选择手机号或邮箱登录')
    requireAttempt(id)
    if (!attempt.client.isLoggedIn) throw new Error('网易云要求进一步验证，请使用官方网页登录')
    return await complete(attempt, await attempt.client.fetchAccount())
  } finally {
    attempt.busy = false
  }
}
