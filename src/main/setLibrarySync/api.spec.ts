import { beforeEach, expect, it, vi } from 'vitest'
import { emptySetSnapshot } from '../../shared/setLibrarySync'

const mocks = vi.hoisted(() => ({
  settings: { cloudSyncUserKey: 'key-a' },
  resolve: vi.fn(),
  fetch: vi.fn()
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../store', () => ({ default: { settingConfig: mocks.settings } }))
vi.mock('../serverDiscovery', () => ({ resolveBaseUrl: mocks.resolve }))
vi.mock('../fetchWithSystemProxy', () => ({ fetchWithSystemProxy: mocks.fetch }))

import { setSyncRequest } from './api'

const baseUrl = 'http://127.0.0.1:3001'
const signal = () => new AbortController().signal
beforeEach(() => {
  vi.resetAllMocks()
  mocks.settings.cloudSyncUserKey = 'key-a'
  mocks.resolve.mockResolvedValue(baseUrl)
})

it('captures the account before asynchronous discovery', async () => {
  let resolve!: (value: string) => void
  mocks.resolve.mockReturnValue(
    new Promise<string>((done) => {
      resolve = done
    })
  )
  mocks.fetch.mockResolvedValue(
    Response.json({ success: true, supportsAnalysisLocks: true, data: emptySetSnapshot() })
  )
  const response = setSyncRequest('pull', {}, signal())
  mocks.settings.cloudSyncUserKey = 'key-b'
  resolve(baseUrl)
  await response
  expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toEqual({
    userKey: 'key-a',
    supportsAnalysisLocks: true
  })
})

it('rechecks both cancellation and context after discovery before sending any request', async () => {
  const controller = new AbortController()
  mocks.resolve.mockImplementationOnce(async (discoverySignal: AbortSignal) => {
    controller.abort()
    expect(discoverySignal.aborted).toBe(true)
    return baseUrl
  })
  await expect(setSyncRequest('pull', {}, controller.signal)).rejects.toMatchObject({
    name: 'AbortError'
  })
  await expect(
    setSyncRequest('push', {}, signal(), 'key-a', () => {
      throw new Error('SET_SYNC_CONTEXT_CHANGED')
    })
  ).rejects.toThrow('SET_SYNC_CONTEXT_CHANGED')
  expect(mocks.fetch).not.toHaveBeenCalled()
})

it('stops before syncing against a server that cannot preserve analysis locks', async () => {
  mocks.fetch.mockResolvedValue(Response.json({ success: true, data: emptySetSnapshot() }))
  await expect(setSyncRequest('pull', {}, signal())).rejects.toThrow(
    'SET_SYNC_PROTOCOL_UNSUPPORTED'
  )
})

it('retains useful HTTP and protocol errors for HTML, malformed data and conflicts', async () => {
  mocks.fetch
    .mockResolvedValueOnce(new Response('<html>Not Found</html>', { status: 404 }))
    .mockResolvedValueOnce(
      Response.json({ success: true, data: emptySetSnapshot() }, { status: 500 })
    )
    .mockResolvedValueOnce(new Response('unavailable', { status: 429 }))
    .mockResolvedValueOnce(
      Response.json({ success: true, data: { ...emptySetSnapshot(), protocolVersion: 2 } })
    )
    .mockResolvedValueOnce(
      Response.json({ success: false, error: 'SET_SYNC_REVISION_CONFLICT' }, { status: 409 })
    )
  await expect(setSyncRequest('pull', {}, signal())).rejects.toMatchObject({
    message: 'SET_SYNC_HTTP_404',
    status: 404
  })
  await expect(setSyncRequest('push', {}, signal())).rejects.toMatchObject({
    message: 'SET_SYNC_HTTP_500',
    status: 500
  })
  await expect(setSyncRequest('pull', {}, signal())).rejects.toThrow('SET_SYNC_HTTP_429')
  await expect(setSyncRequest('pull', {}, signal())).rejects.toThrow(
    'SET_SYNC_PROTOCOL_UNSUPPORTED'
  )
  await expect(setSyncRequest('push', {}, signal())).rejects.toThrow('SET_SYNC_REVISION_CONFLICT')
})
