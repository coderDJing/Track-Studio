import { beforeEach, expect, it, vi } from 'vitest'
import { emptySetSnapshot, SET_SYNC_ROOT } from '../../shared/setLibrarySync'

const mocks = vi.hoisted(() => ({
  enabled: true,
  userKey: 'key',
  gate: null as Promise<void> | null,
  guard: 'same',
  libraryLocked: false,
  hasRelocateJournal: false,
  readEnabled: vi.fn(),
  scan: vi.fn(),
  request: vi.fn(),
  apply: vi.fn(),
  base: vi.fn(),
  upload: vi.fn(),
  lock: vi.fn(),
  disk: vi.fn(),
  unlock: vi.fn(),
  cacheLock: vi.fn(),
  clearDownloads: vi.fn()
}))
vi.mock('./scanStorage', () => ({
  ensureCacheRoot: async () => 'cache',
  lockSetCache: mocks.cacheLock
}))
vi.mock('./scanCleanup', () => ({
  discardUnpublishedScan: vi.fn(),
  scheduleSetScanCleanup: vi.fn()
}))
vi.mock('./scanManifest', () => ({
  restoreSetScan: async () => null,
  publishSetScan: vi.fn(),
  isPublishedScan: () => true
}))
vi.mock('./downloadCache', () => ({ clearSetDownloads: mocks.clearDownloads }))
vi.mock('electron', () => ({ powerMonitor: { on: vi.fn() } }))
vi.mock('../store', () => ({ default: { databaseDir: 'test-library', settingConfig: {} } }))
vi.mock('../window/mainWindow', () => ({ default: { instance: null } }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../curatedLibrarySync/queue', () => ({
  enqueueCloudWork: (fn: () => Promise<unknown>) => (mocks.gate || Promise.resolve()).then(fn)
}))
vi.mock('../curatedLibrarySync/blobTransfer', () => ({ uploadBlobWithResume: mocks.upload }))
vi.mock('../services/libraryMerge/mutationGate', () => ({
  isLibraryMergeMutationLocked: () => mocks.libraryLocked,
  tryBeginLibraryMaintenanceMutation: mocks.lock
}))
vi.mock('../services/libraryRelocate/journal', () => ({
  hasLibraryRelocateJournalSync: () => mocks.hasRelocateJournal
}))
vi.mock('./scan', () => ({
  scanSetLibrary: mocks.scan,
  setDiskSignature: () => 'signature',
  setLocalGuard: () => mocks.guard,
  assertSetDiskUnchanged: mocks.disk
}))
vi.mock('./api', () => ({ setSyncRequest: mocks.request, setSyncUserKey: () => mocks.userKey }))
vi.mock('./state', () => ({
  isSetLibrarySyncEnabled: mocks.readEnabled,
  readSetSyncBase: mocks.base
}))
vi.mock('./apply', () => ({ applySetSnapshot: mocks.apply }))
vi.mock('./treeTransaction', () => ({ recoverSetTreeTransaction: vi.fn() }))

const node = {
  id: '11111111-1111-4111-8111-111111111111',
  parentId: SET_SYNC_ROOT,
  name: 'SET',
  type: 'setList' as const,
  order: 1
}
const content = (order = 1, revision = 0, name = 'SET') => ({
  ...emptySetSnapshot(),
  revision,
  nodes: [{ ...node, order, name }]
})
const scanned = (snapshot = content()) => ({
  snapshot,
  directory: 'scan',
  files: new Map<string, string>(),
  disk: new Map<string, string>(),
  guard: 'same'
})
beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  mocks.enabled = true
  mocks.hasRelocateJournal = false
  mocks.readEnabled.mockImplementation(() => mocks.enabled)
  mocks.userKey = 'key'
  mocks.gate = null
  mocks.guard = 'same'
  mocks.libraryLocked = false
  mocks.disk.mockImplementation(() => {})
  mocks.lock.mockImplementation(() => vi.fn())
  mocks.cacheLock.mockImplementation(() => mocks.unlock)
  mocks.scan.mockResolvedValue(scanned())
  mocks.base.mockReturnValue(emptySetSnapshot())
  mocks.request.mockImplementation(async (endpoint, body) =>
    endpoint === 'pull' ? emptySetSnapshot() : { ...body, revision: 1 }
  )
  mocks.apply.mockResolvedValue(undefined)
})

it('coalesces concurrent starts and returns the terminal state after releasing maintenance', async () => {
  const engine = await import('./engine')
  const a = engine.enqueueSetLibrarySync()
  expect(engine.enqueueSetLibrarySync()).toBe(a)
  expect(await a).toMatchObject({ result: 'success', running: false, phase: 'idle' })
  expect(mocks.scan).toHaveBeenCalledTimes(1)
  expect(mocks.apply).toHaveBeenCalledTimes(1)
  expect(mocks.lock.mock.results[0].value).toHaveBeenCalledTimes(1)
  expect(mocks.cacheLock).toHaveBeenCalledOnce()
  expect(mocks.unlock).toHaveBeenCalledOnce()
  expect(mocks.clearDownloads).toHaveBeenCalledWith('scan', 'key')
})
it('holds the cache lock through apply and keeps downloads when cancelled', async () => {
  const engine = await import('./engine')
  mocks.apply.mockImplementationOnce(async () => {
    expect(mocks.unlock).not.toHaveBeenCalled()
    engine.cancelSetLibrarySync()
    throw new Error('interrupted')
  })
  expect((await engine.enqueueSetLibrarySync()).result).toBe('cancelled')
  expect(mocks.unlock).toHaveBeenCalledOnce()
  expect(mocks.clearDownloads).not.toHaveBeenCalled()
})
it('does no work while another instance owns the library cache', async () => {
  mocks.cacheLock.mockImplementationOnce(() => {
    throw new Error('SET_SYNC_BUSY_LIBRARY')
  })
  const engine = await import('./engine')
  expect((await engine.enqueueSetLibrarySync()).error).toBe('SET_SYNC_BUSY_LIBRARY')
  expect(mocks.scan).not.toHaveBeenCalled()
  expect(mocks.request).not.toHaveBeenCalled()
  expect(mocks.unlock).not.toHaveBeenCalled()
})
it('pauses on concurrent order edits before uploading or changing local data', async () => {
  mocks.base.mockReturnValue(content(1, 1))
  mocks.scan.mockResolvedValue(scanned(content(2)))
  mocks.request.mockResolvedValue(content(3, 2))
  const engine = await import('./engine')
  expect(await engine.enqueueSetLibrarySync()).toMatchObject({
    result: 'conflicts',
    running: false
  })
  expect(mocks.request).toHaveBeenCalledTimes(1)
  expect(mocks.apply).not.toHaveBeenCalled()
  expect(mocks.upload).not.toHaveBeenCalled()
  await engine.enqueueSetLibrarySync(undefined, true)
  expect(mocks.request).toHaveBeenCalledTimes(1)
})
it('re-pulls and re-merges a revision race rather than overwriting another device', async () => {
  mocks.base.mockReturnValue(content(1, 1))
  mocks.scan.mockResolvedValue(scanned(content(2)))
  let pulls = 0
  let pushes = 0
  mocks.request.mockImplementation(async (endpoint, body) => {
    if (endpoint === 'pull')
      return ++pulls === 1 ? content(1, 1) : content(1, 2, 'Renamed elsewhere')
    if (++pushes === 1) throw new Error('SET_SYNC_REVISION_CONFLICT')
    return { ...body, revision: 3 }
  })
  const engine = await import('./engine')
  expect((await engine.enqueueSetLibrarySync()).result).toBe('success')
  expect(mocks.request).toHaveBeenLastCalledWith(
    'push',
    expect.objectContaining({
      baseRevision: 2,
      nodes: [expect.objectContaining({ order: 2, name: 'Renamed elsewhere' })]
    }),
    expect.any(AbortSignal),
    'key',
    expect.any(Function)
  )
  expect(mocks.apply).toHaveBeenCalledTimes(1)
})
it('refuses a regressed cloud history and preserves local data', async () => {
  mocks.base.mockReturnValue(content(1, 2))
  mocks.request.mockResolvedValue(emptySetSnapshot())
  const engine = await import('./engine')
  expect(await engine.enqueueSetLibrarySync()).toMatchObject({
    result: 'failed',
    error: 'SET_SYNC_CLOUD_HISTORY_CHANGED'
  })
  expect(mocks.apply).not.toHaveBeenCalled()
})
it('does not run when disabled', async () => {
  mocks.enabled = false
  const engine = await import('./engine')
  expect((await engine.enqueueSetLibrarySync()).running).toBe(false)
  expect(mocks.scan).not.toHaveBeenCalled()
  expect(mocks.request).not.toHaveBeenCalled()
})

it('移动和启动恢复期间不为检查 SET 开关而重开数据库，结束后允许再次同步', async () => {
  const engine = await import('./engine')
  const activity = await import('../services/libraryRelocate/activity')
  activity.setLibraryRelocateActive(true)
  await engine.enqueueSetLibrarySync(undefined, true)
  expect(await engine.enqueueSetLibrarySync()).toMatchObject({ error: 'SET_SYNC_BUSY_LIBRARY' })
  activity.setLibraryRelocateActive(false)
  mocks.hasRelocateJournal = true
  mocks.enabled = false
  await engine.enqueueSetLibrarySync(undefined, true)
  expect(mocks.readEnabled).not.toHaveBeenCalled()
  expect(mocks.scan).not.toHaveBeenCalled()
  mocks.hasRelocateJournal = false
  mocks.enabled = true
  expect((await engine.enqueueSetLibrarySync(undefined, true)).result).toBe('success')
})

it('cancels a queued SET sync immediately and does no work when the queue reaches it', async () => {
  let open!: () => void
  mocks.gate = new Promise<void>((resolve) => {
    open = resolve
  })
  const engine = await import('./engine')
  const pending = engine.enqueueSetLibrarySync()
  expect(engine.getSetLibrarySyncStatus()).toMatchObject({ running: true, phase: 'queued' })
  engine.cancelSetLibrarySync()
  await expect(pending).resolves.toMatchObject({ running: false, result: 'cancelled' })
  open()
  await mocks.gate
  expect(mocks.scan).not.toHaveBeenCalled()
  expect(mocks.request).not.toHaveBeenCalled()
})

it('never runs a queued request using a newly selected sync key', async () => {
  let open!: () => void
  mocks.gate = new Promise<void>((resolve) => {
    open = resolve
  })
  const engine = await import('./engine')
  const pending = engine.enqueueSetLibrarySync()
  mocks.userKey = 'new-key'
  open()
  await expect(pending).resolves.toMatchObject({
    running: false,
    error: 'SET_SYNC_CONTEXT_CHANGED'
  })
  expect(mocks.scan).not.toHaveBeenCalled()
  expect(mocks.request).not.toHaveBeenCalled()
})

it('requires a new confirmation when the conflicts change while awaiting the decision', async () => {
  mocks.base.mockReturnValue(content(1, 1))
  mocks.scan.mockResolvedValue(scanned(content(2)))
  let cloud = content(3, 2)
  mocks.request.mockImplementation(async (endpoint, body) =>
    endpoint === 'pull' ? cloud : { ...body, revision: 4 }
  )
  const engine = await import('./engine')
  const first = await engine.enqueueSetLibrarySync()
  expect(first.conflictToken).toMatch(/^[a-f0-9]{64}$/)
  cloud = content(4, 3)

  const changed = await engine.enqueueSetLibrarySync({
    resolution: 'local',
    conflictToken: first.conflictToken!
  })
  expect(changed).toMatchObject({
    result: 'conflicts',
    error: 'SET_SYNC_CONFLICTS_CHANGED',
    conflicts: [
      expect.objectContaining({
        local: { location: '', value: { kind: 'number', value: 2 } },
        cloud: { location: '', value: { kind: 'number', value: 4 } }
      })
    ]
  })
  expect(changed.conflictToken).not.toBe(first.conflictToken)
  expect(mocks.request.mock.calls.every(([method]) => method === 'pull')).toBe(true)
  expect(mocks.apply).not.toHaveBeenCalled()

  expect(
    (
      await engine.enqueueSetLibrarySync({
        resolution: 'local',
        conflictToken: changed.conflictToken!
      })
    ).result
  ).toBe('success')
  expect(mocks.apply.mock.calls[0][1].nodes[0].order).toBe(2)
})

it('asks for a new conflict decision if a server revision race changes the conflicts', async () => {
  mocks.base.mockReturnValue(content(1, 1))
  mocks.scan.mockResolvedValue(scanned(content(2)))
  let cloud = content(3, 2)
  mocks.request.mockImplementation(async (endpoint) => {
    if (endpoint === 'pull') return cloud
    cloud = content(5, 3)
    throw new Error('SET_SYNC_REVISION_CONFLICT')
  })
  const engine = await import('./engine')
  const first = await engine.enqueueSetLibrarySync()
  const next = await engine.enqueueSetLibrarySync({
    resolution: 'local',
    conflictToken: first.conflictToken!
  })

  expect(next).toMatchObject({
    result: 'conflicts',
    error: 'SET_SYNC_CONFLICTS_CHANGED',
    conflicts: [
      expect.objectContaining({
        cloud: { location: '', value: { kind: 'number', value: 5 } }
      })
    ]
  })
  expect(next.conflictToken).not.toBe(first.conflictToken)
  expect(mocks.request.mock.calls.map(([method]) => method)).toEqual([
    'pull',
    'pull',
    'push',
    'pull'
  ])
  expect(mocks.apply).not.toHaveBeenCalled()
})

it('preserves a displayed conflict when rechecking fails or gets cancelled', async () => {
  mocks.base.mockReturnValue(content(1, 1))
  mocks.scan.mockResolvedValue(scanned(content(2)))
  mocks.request.mockResolvedValue(content(3, 2))
  const engine = await import('./engine')
  const original = await engine.enqueueSetLibrarySync()
  expect(original.result).toBe('conflicts')

  mocks.request.mockRejectedValueOnce(new Error('offline'))
  expect(await engine.enqueueSetLibrarySync()).toMatchObject({
    result: 'failed',
    conflictToken: original.conflictToken,
    conflicts: original.conflicts
  })
  await engine.enqueueSetLibrarySync(undefined, true)
  expect(mocks.request).toHaveBeenCalledTimes(2)

  let open!: () => void
  mocks.gate = new Promise<void>((resolve) => {
    open = resolve
  })
  const pending = engine.enqueueSetLibrarySync()
  expect(engine.getSetLibrarySyncStatus()).toMatchObject({
    running: true,
    conflictToken: null,
    conflicts: []
  })
  engine.cancelSetLibrarySync()
  expect(await pending).toMatchObject({
    result: 'cancelled',
    conflictToken: original.conflictToken,
    conflicts: original.conflicts
  })
  open()
  await mocks.gate

  mocks.request.mockResolvedValue(content(2, 3))
  expect(await engine.enqueueSetLibrarySync()).toMatchObject({
    result: 'unchanged',
    conflictToken: null,
    conflicts: []
  })
})

it('reports a locked library on manual retry without clearing conflicts or starting I/O', async () => {
  mocks.base.mockReturnValue(content(1, 1))
  mocks.scan.mockResolvedValue(scanned(content(2)))
  mocks.request.mockResolvedValue(content(3, 2))
  const engine = await import('./engine')
  const original = await engine.enqueueSetLibrarySync()
  mocks.libraryLocked = true

  expect(await engine.enqueueSetLibrarySync()).toMatchObject({
    result: 'failed',
    error: 'SET_SYNC_BUSY_LIBRARY',
    conflictToken: original.conflictToken
  })
  expect(mocks.request).toHaveBeenCalledTimes(1)
})

it('does not expose last library state while another context has a queued sync', async () => {
  let open!: () => void
  mocks.gate = new Promise<void>((resolve) => {
    open = resolve
  })
  const engine = await import('./engine')
  const pending = engine.enqueueSetLibrarySync()
  mocks.userKey = 'next-key'
  expect(engine.getSetLibrarySyncStatus()).toMatchObject({ running: false, result: 'idle' })
  open()
  await pending
})

it('reports timeout and throttling as specific, retryable sync failures', async () => {
  const engine = await import('./engine')
  mocks.request.mockRejectedValueOnce(
    new DOMException('Request exceeded its deadline', 'TimeoutError')
  )
  expect(await engine.enqueueSetLibrarySync()).toMatchObject({
    result: 'failed',
    error: 'SET_SYNC_TIMEOUT'
  })
  mocks.request.mockRejectedValueOnce(
    Object.assign(new Error('Remote throttled'), { httpStatus: 429 })
  )
  expect(await engine.enqueueSetLibrarySync()).toMatchObject({
    result: 'failed',
    error: 'SET_SYNC_HTTP_429'
  })
})

it('rescans and re-merges fresh local and remote edits after the apply guard changes', async () => {
  mocks.base.mockReturnValue(content(1, 1))
  mocks.scan.mockResolvedValueOnce(scanned(content(1))).mockResolvedValueOnce(scanned(content(2)))
  mocks.request.mockImplementation(async (endpoint, body) =>
    endpoint === 'pull' ? content(1, 2, 'Remote') : { ...body, revision: 3 }
  )
  mocks.apply.mockRejectedValueOnce(new Error('SET_SYNC_LOCAL_CHANGED'))
  const engine = await import('./engine')
  expect((await engine.enqueueSetLibrarySync()).result).toBe('success')
  expect(mocks.request.mock.calls.map(([method]) => method)).toEqual(['pull', 'pull', 'push'])
  expect(mocks.apply.mock.calls[1][1].nodes[0]).toMatchObject({ name: 'Remote', order: 2 })
  for (const lock of mocks.lock.mock.results) expect(lock.value).toHaveBeenCalledTimes(1)
})

it('stops after one rescan when the library keeps changing', async () => {
  mocks.apply.mockRejectedValue(new Error('SET_SYNC_LOCAL_CHANGED'))
  const engine = await import('./engine')
  expect(await engine.enqueueSetLibrarySync()).toMatchObject({
    result: 'failed',
    error: 'SET_SYNC_LOCAL_CHANGED'
  })
  expect(mocks.scan).toHaveBeenCalledTimes(2)
  expect(mocks.apply).toHaveBeenCalledTimes(2)
  expect(mocks.cacheLock).toHaveBeenCalledOnce()
  expect(mocks.unlock).toHaveBeenCalledOnce()
  expect(mocks.clearDownloads).not.toHaveBeenCalled()
})

it('reports a completed push when the retried apply needs no further changes', async () => {
  let cloud = emptySetSnapshot()
  mocks.request.mockImplementation(async (endpoint, body) => {
    if (endpoint === 'push') cloud = { ...body, revision: 1 }
    return cloud
  })
  mocks.apply.mockRejectedValueOnce(new Error('SET_SYNC_LOCAL_CHANGED'))
  const engine = await import('./engine')
  expect((await engine.enqueueSetLibrarySync()).result).toBe('success')
  expect(mocks.request.mock.calls.map(([method]) => method)).toEqual(['pull', 'push', 'pull'])
})
