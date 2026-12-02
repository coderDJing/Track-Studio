import type { BrowserWindow } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  beginLogin,
  cancelLogin,
  logout,
  pollLogin,
  sendSms,
  showWebLogin,
  submitLogin
} from './login'
import { neteaseClient } from './client'

const f = vi.hoisted(() => ({
  fetch: vi.fn(),
  save: vi.fn(),
  clear: vi.fn(),
  dispose: vi.fn(),
  credentials: vi.fn(),
  closed: vi.fn(),
  open: vi.fn(),
  store: { databaseDir: 'fixture' }
}))
vi.mock('../fetchWithSystemProxy', () => ({ fetchWithSystemProxy: f.fetch }))
vi.mock('../log', () => ({ log: { warn: vi.fn() } }))
vi.mock('../store', () => ({ default: f.store }))
vi.mock('./session', () => ({ saveSession: f.save, clearSession: f.clear }))
vi.mock('./webLogin', () => ({ openOfficialLogin: f.open }))

function reply(body: unknown, credential = false) {
  return new Response(JSON.stringify(body), {
    headers: credential ? { 'Set-Cookie': 'MUSIC_U=fixture; Path=/; Secure' } : {}
  })
}
const parent = {} as BrowserWindow
beforeEach(() => {
  cancelLogin()
  vi.resetAllMocks()
  neteaseClient.clearCookies()
  f.store.databaseDir = 'fixture'
  f.open.mockReturnValue({ credentials: f.credentials, closed: f.closed, dispose: f.dispose })
  f.fetch.mockImplementation(async (raw: string) => {
    const route = new URL(raw).pathname
    if (route.endsWith('/unikey')) return reply({ code: 200, unikey: 'fixture-key' })
    if (route.endsWith('/qrcode/client/login')) return reply({ code: 803 }, true)
    if (route.endsWith('/captcha/sent')) return reply({ code: 200 })
    if (route.endsWith('/w/login') || route.endsWith('/w/login/cellphone'))
      return reply({ code: 200 }, true)
    if (route.endsWith('/account/get'))
      return reply({ code: 200, profile: { userId: 123, nickname: 'fixture' } })
    throw Error(route)
  })
})
it.each(['wechat', 'qq', 'weibo'] as const)(
  'verifies the NetEase account after %s authorization',
  async (method) => {
    const { unikey } = await beginLogin(method)
    showWebLogin(unikey, parent)
    expect(f.open).toHaveBeenCalledWith(parent, method)
    f.credentials.mockResolvedValueOnce('').mockResolvedValueOnce('MUSIC_U=fixture')
    expect((await pollLogin(unikey)).code).toBe(801)
    expect((await pollLogin(unikey)).code).toBe(803)
    expect(f.save).toHaveBeenCalledWith(expect.objectContaining({ userId: '123' }))
    expect(f.dispose).toHaveBeenCalledOnce()
  }
)
it('keeps the App QR flow and validates the account before saving', async () => {
  const start = await beginLogin('app')
  expect(start.qrDataUrl).toMatch(/^data:image\/png/)
  expect((await pollLogin(start.unikey)).code).toBe(803)
})
it('sends SMS only on request and authenticates the submitted code', async () => {
  const { unikey } = await beginLogin('sms')
  expect(f.fetch).not.toHaveBeenCalled()
  const fields = { country: '+86', phone: '13800000000', code: '123456' }
  await sendSms(unikey, fields)
  await expect(sendSms(unikey, fields)).rejects.toThrow()
  expect(f.fetch).toHaveBeenCalledTimes(1)
  expect((await submitLogin(unikey, fields)).code).toBe(803)
})
it('never retries SMS delivery on an ambiguous network error', async () => {
  const { unikey } = await beginLogin('sms')
  f.fetch.mockRejectedValueOnce(new Error('timeout'))
  await expect(sendSms(unikey, { country: '86', phone: '13800000000' })).rejects.toThrow('timeout')
  expect(f.fetch).toHaveBeenCalledTimes(1)
})
it('lets an email user cancel the official window then submit in the app', async () => {
  const { unikey } = await beginLogin('email')
  showWebLogin(unikey, parent)
  f.credentials.mockResolvedValue('')
  f.closed.mockReturnValue(true)
  expect((await pollLogin(unikey)).code).toBe(804)
  expect(
    (await submitLogin(unikey, { email: 'sample@example.invalid', password: 'example' })).code
  ).toBe(803)
  expect(f.save.mock.calls[0][0].cookie).not.toContain('example')
})
it('discards delayed authorization after the user switches methods', async () => {
  const { unikey } = await beginLogin('wechat')
  showWebLogin(unikey, parent)
  let finish!: (cookie: string) => void
  f.credentials.mockReturnValue(
    new Promise<string>((r) => {
      finish = r
    })
  )
  const pending = pollLogin(unikey)
  await beginLogin('sms')
  finish('MUSIC_U=stale')
  await expect(pending).rejects.toThrow()
  expect(f.save).not.toHaveBeenCalled()
  expect(neteaseClient.isLoggedIn).toBe(false)
})
it('rejects an unverified account and invalidates open attempts on logout', async () => {
  const { unikey } = await beginLogin('qq')
  showWebLogin(unikey, parent)
  f.credentials.mockResolvedValue('MUSIC_U=fixture')
  f.fetch.mockResolvedValue(reply({ code: 200, profile: { userId: 0 } }))
  await expect(pollLogin(unikey)).rejects.toThrow()
  expect(f.save).not.toHaveBeenCalled()
  await logout()
  await expect(pollLogin(unikey)).rejects.toThrow()
})
