import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { MessagePort } from 'node:worker_threads'

const fixture = vi.hoisted(() => ({ dir: '', code: 801, authenticatedCalls: 0 }))
vi.mock('electron', () => ({
  app: { getPath: () => fixture.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString()
  }
}))
vi.mock('../utils', () => ({ getSystemProxy: async () => '' }))
vi.mock('node:worker_threads', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:worker_threads')>()
  const { EventEmitter } = await import('node:events')
  class Worker extends EventEmitter {
    unref() {}
    postMessage({ path, token, port }: { path: string; token: string; port: MessagePort }) {
      const route = new URL(path, 'https://local.invalid').pathname
      if (token === 'fixture-token') fixture.authenticatedCalls++
      const bodies: Record<string, unknown> = {
        '/login/qr/key': { data: { unikey: 'upstream-key' } },
        '/login/qr/create': { data: { qrimg: 'data:image/png;base64,AA==' } },
        '/login/qr/check': {
          code: fixture.code,
          cookie: fixture.code === 803 ? 'qqmusic_session=fixture-token' : ''
        },
        '/login/refresh': { data: { token: 'fixture-token' } },
        '/user/playlist': { playlist: [] }
      }
      port.postMessage({ status: 200, body: bodies[route] })
      port.close()
    }
  }
  return { ...original, Worker }
})
beforeEach(async () => {
  vi.resetModules()
  fixture.dir = await mkdtemp(path.join(tmpdir(), 'frkb-qq-session-test-'))
  fixture.code = 801
  fixture.authenticatedCalls = 0
})
afterEach(() => rm(fixture.dir, { force: true, recursive: true }))
it('cancels stale QR codes, persists only confirmed sessions and clears them on logout', async () => {
  const session = await import('./session')
  const stale = await session.startLogin('qqmusic')
  const active = await session.startLogin('wechat')
  session.cancelLogin(stale.unikey)
  fixture.code = 803
  expect((await session.pollLogin(stale.unikey)).code).toBe(800)
  expect(session.loggedIn()).toBe(false)
  fixture.code = 802
  expect((await session.pollLogin(active.unikey)).code).toBe(802)
  expect(session.loggedIn()).toBe(false)
  fixture.code = 803
  expect((await session.pollLogin(active.unikey)).code).toBe(803)
  expect(session.loggedIn()).toBe(true)
  vi.resetModules()
  const restarted = await import('./session')
  expect(restarted.loggedIn()).toBe(true)
  await restarted.api('/user/playlist')
  expect(fixture.authenticatedCalls).toBe(2)
  restarted.logout()
  expect(restarted.loggedIn()).toBe(false)
  vi.resetModules()
  expect((await import('./session')).loggedIn()).toBe(false)
})
