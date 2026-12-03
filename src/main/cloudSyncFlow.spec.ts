// Run: pnpm exec vitest run src/main/cloudSyncFlow.spec.ts
import { beforeEach, expect, it, vi } from 'vitest'
import type { ISettingConfig } from '../types/globals'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, payload?: unknown) => unknown>(),
  fetch: vi.fn(),
  snapshot: vi.fn(),
  merge: vi.fn(),
  artist: vi.fn(),
  send: vi.fn(),
  store: { databaseDir: '/library', settingConfig: {} as Partial<ISettingConfig> }
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (event: unknown, payload?: unknown) => unknown) =>
      mocks.handlers.set(channel, listener)
  }
}))
vi.mock('node:timers/promises', () => ({
  setTimeout: async (_ms: number, _value: unknown, options?: { signal?: AbortSignal }) =>
    options?.signal?.throwIfAborted()
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('./store', () => ({ default: mocks.store }))
vi.mock('./fingerprintStore', () => ({
  getCollectionHashForSync: mocks.snapshot,
  unionFingerprintListWithStats: mocks.merge
}))
vi.mock('./settingsPersistence', () => ({}))
vi.mock('./setLibrarySync/state', () => ({}))
vi.mock('./librarySettingsDb', () => ({}))
vi.mock('./curatedLibrarySync/joinPrompt', () => ({}))
vi.mock('./fetchWithSystemProxy', () => ({ fetchWithSystemProxy: mocks.fetch }))
vi.mock('./serverDiscovery', () => ({ resolveBaseUrl: async () => 'https://sync.test' }))
vi.mock('./cloudSyncScheduler', () => ({ bindCloudSyncScheduler: vi.fn() }))
vi.mock('./curatedLibrarySync/liveSync', () => ({}))
vi.mock('./curatedLibrarySync/engine', () => ({}))
vi.mock('./log', () => ({ log: { error: vi.fn() } }))
vi.mock('./curatedArtistCloudSync', () => ({
  syncCuratedArtistCloudSnapshot: mocks.artist,
  getCuratedArtistSyncErrorPayload: (error: { response?: unknown }) => error?.response,
  isCuratedArtistSyncUnsupportedServer: (payload: { error?: string } | undefined) =>
    payload?.error === 'API_ROUTE_NOT_FOUND'
}))
vi.mock('./window/mainWindow', () => ({
  default: {
    instance: {
      isDestroyed: () => false,
      webContents: { send: mocks.send, isDestroyed: () => false }
    }
  }
}))

const hash = (id: number) => id.toString(16).padStart(64, '0')
const localHash = hash(1)
const goodKey = { success: true, data: { isActive: true } }
const response = (body: unknown, status = 200) => Response.json(body, { status })
const latest = (serverCount = 1) => response({ success: true, needSync: false, serverCount })

type RouteHandler = (
  endpoint: string,
  body: Record<string, unknown>,
  signal: AbortSignal
) => Promise<Response> | Response
function route(handler: RouteHandler) {
  mocks.fetch.mockImplementation((url: string, init: RequestInit) => {
    const endpoint = new URL(url).pathname.split('/').at(-1)!
    if (endpoint === 'validate-user-key') return response(goodKey)
    return handler(endpoint, JSON.parse(String(init.body)), init.signal!)
  })
}
const posted = (endpoint: string) =>
  mocks.fetch.mock.calls
    .filter(([url]) => String(url).endsWith('/' + endpoint))
    .map(([, init]) => JSON.parse(init.body))
const packets = (channel: string) =>
  mocks.send.mock.calls.filter(([name]) => name === channel).map(([, payload]) => payload)
const cancel = () => mocks.handlers.get('cloudSync/cancel')!(null)

let runCloudSync: typeof import('./cloudSync').runCloudSync

beforeEach(async () => {
  vi.resetModules()
  vi.resetAllMocks()
  mocks.store.databaseDir = '/library'
  mocks.store.settingConfig = { cloudSyncUserKey: 'local-test-key', fingerprintMode: 'file' }
  mocks.snapshot.mockResolvedValue({ hash: 'snapshot-before', fingerprints: [localHash] })
  mocks.merge.mockImplementation(
    async (items: string[], _mode: string, beforeWrite: () => void) => {
      beforeWrite()
      mocks.snapshot.mockResolvedValue({
        hash: 'snapshot-after',
        fingerprints: [localHash, ...items]
      })
      return { addedCount: items.length, totalAfter: items.length + 1 }
    }
  )
  const artists = { count: 0, hash: 'artists', items: [] }
  mocks.artist.mockResolvedValue({
    localSnapshot: artists,
    mergedSnapshot: artists,
    response: { needSync: false }
  })
  ;({ runCloudSync } = await import('./cloudSync'))
})

it('restarts an expired pull with the original mode, a fresh list and the new page count', async () => {
  let checks = 0
  let analyzes = 0
  route((endpoint, body) => {
    switch (endpoint) {
      case 'check':
        checks++
        return checks === 1
          ? response({ success: true, needSync: true, serverCount: 3 })
          : latest(2)
      case 'bidirectional-diff':
        return response({ success: true, serverMissingFingerprints: [] })
      case 'analyze-diff':
        analyzes++
        return response({
          success: true,
          diffSessionId: analyzes === 1 ? 'old' : 'fresh',
          diffStats: { clientMissingCount: analyzes === 1 ? 2 : 1, pageSize: 1 }
        })
      case 'pull-diff-page':
        mocks.store.settingConfig.fingerprintMode = 'pcm'
        if (body.diffSessionId === 'old' && body.pageIndex === 1) {
          return response({ success: false, error: 'DIFF_SESSION_NOT_FOUND' }, 404)
        }
        return response({
          success: true,
          missingFingerprints: [hash(body.diffSessionId === 'old' ? 2 : 3)]
        })
    }
    throw new Error(`Unexpected endpoint ${endpoint}`)
  })

  await expect(runCloudSync()).resolves.toBe('success')
  expect(posted('analyze-diff').map((item) => item.mode)).toEqual(['file', 'file'])
  expect(
    posted('pull-diff-page').map((item) => [item.mode, item.diffSessionId, item.pageIndex])
  ).toEqual([
    ['file', 'old', 0],
    ['file', 'old', 1],
    ['file', 'fresh', 0]
  ])
  expect(mocks.merge).toHaveBeenCalledExactlyOnceWith([hash(3)], 'file', expect.any(Function))
  expect(packets('cloudSync/summary')).toEqual([
    expect.objectContaining({
      fingerprintMode: 'file',
      pulledToClientCount: 1,
      verifiedHashMatched: true
    })
  ])
})

it('stops after a second expired session without applying any diff', async () => {
  route((endpoint) => {
    switch (endpoint) {
      case 'check':
        return response({ success: true, needSync: true, serverCount: 2 })
      case 'bidirectional-diff':
        return response({ success: true, serverMissingFingerprints: [localHash] })
      case 'analyze-diff':
        return response({
          success: true,
          diffSessionId: 'expired',
          diffStats: { clientMissingCount: 1 }
        })
      case 'pull-diff-page':
        return response({ success: false, error: 'DIFF_SESSION_NOT_FOUND' }, 404)
    }
    throw new Error(`Unexpected endpoint ${endpoint}`)
  })
  await expect(runCloudSync()).resolves.toBe('failed')
  expect(posted('analyze-diff')).toHaveLength(2)
  expect(posted('add')).toEqual([])
  expect(mocks.merge).not.toHaveBeenCalled()
  expect(packets('cloudSync/error')[0]).toMatchObject({
    message: 'cloudSync.errors.sessionNotExist'
  })
})

it('rejects an incomplete diff page before uploading or changing the local library', async () => {
  route((endpoint) => {
    switch (endpoint) {
      case 'check':
        return response({ success: true, needSync: true, serverCount: 2 })
      case 'bidirectional-diff':
        return response({ success: true, serverMissingFingerprints: [localHash] })
      case 'analyze-diff':
        return response({
          success: true,
          diffSessionId: 'session',
          diffStats: { clientMissingCount: 2 }
        })
      case 'pull-diff-page':
        return response({ success: true, missingFingerprints: [hash(2)] })
    }
    throw new Error(`Unexpected endpoint ${endpoint}`)
  })
  await expect(runCloudSync()).resolves.toBe('failed')
  expect(posted('add')).toEqual([])
  expect(mocks.merge).not.toHaveBeenCalled()
  expect(packets('cloudSync/error')[0]).toMatchObject({
    message: 'cloudSync.errors.invalidSyncResponse'
  })
})

it('reports acknowledged uploads and leaves the next upload unconfirmed after a connection loss', async () => {
  const fingerprints = Array.from({ length: 1001 }, (_, index) => hash(index))
  mocks.snapshot.mockResolvedValue({ hash: 'snapshot', fingerprints })
  let adds = 0
  route((endpoint, body) => {
    switch (endpoint) {
      case 'check':
        return response({ success: true, needSync: true, serverCount: 0 })
      case 'bidirectional-diff':
        return response({ success: true, serverMissingFingerprints: body.clientFingerprints })
      case 'analyze-diff':
        return response({ success: true, diffStats: { clientMissingCount: 0 } })
      case 'add':
        expect(cancel()).toBe(false)
        adds++
        if (adds === 1) return response({ success: true, addedCount: 1000, serverCountAfter: 1000 })
        throw new TypeError('fetch failed')
    }
    throw new Error(`Unexpected endpoint ${endpoint}`)
  })
  await expect(runCloudSync()).resolves.toBe('partial')
  expect(mocks.merge).not.toHaveBeenCalled()
  expect(packets('cloudSync/summary')).toEqual([
    expect.objectContaining({
      partial: true,
      addedToServerCount: 1000,
      uploadUnconfirmed: true,
      totalServerCountAfter: 1000,
      fingerprintIssue: 'cloudSync.errors.cannotConnect'
    })
  ])
  expect(packets('cloudSync/state')).toEqual(['syncing', 'partial'])
})

it('shows a partial result when the final check disagrees despite successful writes', async () => {
  route((endpoint) => {
    switch (endpoint) {
      case 'check':
        return response({ success: true, needSync: true, serverCount: 2 })
      case 'bidirectional-diff':
        return response({ success: true, serverMissingFingerprints: [] })
      case 'analyze-diff':
        return response({
          success: true,
          diffSessionId: 'live',
          diffStats: { clientMissingCount: 1 }
        })
      case 'pull-diff-page':
        return response({ success: true, missingFingerprints: [hash(2)] })
    }
    throw new Error(`Unexpected endpoint ${endpoint}`)
  })
  await expect(runCloudSync()).resolves.toBe('partial')
  expect(mocks.merge).toHaveBeenCalled()
  expect(packets('cloudSync/summary')[0]).toMatchObject({
    pulledToClientCount: 1,
    verifiedHashMatched: false,
    fingerprintIssue: 'cloudSync.errors.verificationMismatch'
  })
  expect(packets('cloudSync/state')).toEqual(['syncing', 'partial'])
})

it('cancels an in-flight request before committing and rejects duplicate starts', async () => {
  let entered!: () => void
  const checking = new Promise<void>((resolve) => {
    entered = resolve
  })
  route(
    (_endpoint, _body, signal) =>
      new Promise<Response>((_resolve, reject) => {
        entered()
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
  )
  const task = runCloudSync()
  await checking
  await expect(runCloudSync()).resolves.toBe('already_running')
  expect(cancel()).toBe(true)
  await expect(task).resolves.toBe('cancelled')
  expect(packets('cloudSync/state')).toEqual(['syncing', 'cancelled'])
  expect(packets('cloudSync/error')).toEqual([])
  expect(mocks.merge).not.toHaveBeenCalled()
})

it('cancels a queued sync immediately so it can never run later', async () => {
  const { enqueueCloudWork } = await import('./curatedLibrarySync/queue')
  let finish!: () => void
  const otherWork = enqueueCloudWork(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  await Promise.resolve()
  try {
    const queued = runCloudSync()
    expect(cancel()).toBe(true)
    await expect(queued).resolves.toBe('cancelled')
    expect(mocks.fetch).not.toHaveBeenCalled()
  } finally {
    finish()
    await otherWork
    await enqueueCloudWork(async () => {})
  }
  expect(mocks.fetch).not.toHaveBeenCalled()
})
