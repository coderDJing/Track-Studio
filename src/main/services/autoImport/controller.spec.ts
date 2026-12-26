// pnpm exec vitest run src/main/services/autoImport/controller.spec.ts
import { setImmediate as drain } from 'node:timers/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  defaultAutoImportConfig,
  emptyAutoImportState,
  type AutoImportConfig,
  type AutoImportFile,
  type AutoImportRunner,
  type AutoImportState
} from '../../../shared/autoImport'
import { createAutoImportController } from './controller'
import { matchesDiscoveredFile, validateWatchRoot, watchDownloads } from './discovery'
import { fileId, type WatchHistory } from './history'

vi.mock('../../url', () => ({ default: { userDataDir: '' } }))
vi.mock('./discovery', () => ({
  matchesDiscoveredFile: vi.fn(),
  validateWatchRoot: vi.fn(),
  watchDownloads: vi.fn()
}))

type Dependencies = Parameters<typeof createAutoImportController>[0]
type Watch = Parameters<typeof watchDownloads>[0]
const track = (name: string, revision = 'r1'): AutoImportFile => ({
  path: '/incoming/' + name + '.mp3',
  revision,
  size: 800,
  mtimeMs: 123
})
const a = track('a')
const b = track('b')
const c = track('c')

function gate<T>() {
  let release!: (value: T) => void
  const promise = new Promise<T>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.mocked(validateWatchRoot).mockImplementation(async (folder) => folder)
  vi.mocked(matchesDiscoveredFile).mockResolvedValue(true)
})
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

// All storage and copy operations are in memory. A refresh delivers the current
// inventory again, just as the disk watcher does for an explicit rescan.
async function setup(mode: AutoImportConfig['mode'] = 'automatic') {
  const config: AutoImportConfig = {
    ...defaultAutoImportConfig(),
    enabled: true,
    folder: '/incoming',
    playlistId: 'one',
    mode
  }
  let durable: WatchHistory = { config, primed: true, records: {} }
  let state = emptyAutoImportState()
  const saves: WatchHistory[] = []
  const watches: Watch[] = []
  const refresh = vi.fn()
  const close = vi.fn()
  let inventory: AutoImportFile[] = []
  vi.mocked(watchDownloads).mockImplementation((options) => {
    watches.push(options)
    refresh.mockImplementation(() => options.onScan(inventory, false))
    return { close, refresh }
  })
  const run = vi.fn<AutoImportRunner>(async (job) => ({
    imported: job.files.map((file) => file.path),
    duplicates: [],
    failed: []
  }))
  const check = vi.fn<Dependencies['check']>(async () => new Set<string>())
  const resolvePlaylist = vi.fn<Dependencies['resolvePlaylist']>(async () => ({ name: 'House' }))
  const report = vi.fn()
  const notify = vi.fn((next: AutoImportState) => {
    state = next
  })
  const controller = createAutoImportController({
    databaseDir: '/library',
    active: () => true,
    extensions: () => ['.mp3'],
    load: async () => structuredClone(durable),
    save: async (value) => {
      durable = structuredClone(value)
      saves.push(durable)
    },
    resolvePlaylist,
    run,
    check,
    notify,
    report
  })
  await controller.request({ action: 'state' })
  return {
    ...controller,
    config,
    run,
    check,
    report,
    notify,
    resolvePlaylist,
    saves,
    watches,
    refresh,
    closeWatch: close,
    state: () => state,
    saved: () => durable,
    async scan(...files: AutoImportFile[]) {
      inventory = files
      watches[watches.length - 1].onScan(files, false)
      await drain()
    }
  }
}

it('backs off a busy automatic copy, clears copying intent and retries the current scan only once', async () => {
  const ctx = await setup()
  ctx.run.mockRejectedValueOnce(Error('busy'))
  await ctx.scan(a)
  expect(ctx.state()).toMatchObject({ status: 'watching', pending: [{ reason: 'new' }] })
  expect(ctx.saves[0].records[fileId(a)]).toBe('copying')
  expect(ctx.saved().records).toEqual({})
  expect(ctx.report).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(3999)
  expect(ctx.run).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  await drain()
  expect(ctx.refresh).toHaveBeenCalledTimes(1)
  expect(ctx.run).toHaveBeenCalledTimes(2)
  expect(ctx.state()).toMatchObject({
    status: 'watching',
    pending: [],
    receipt: { imported: 1, failed: 0 }
  })
  expect(ctx.saved().records[fileId(a)]).toBe('imported')
  expect(vi.getTimerCount()).toBe(0)
})

it('never schedules an automatic retry for a busy manual operation', async () => {
  const ctx = await setup('prompt')
  await ctx.scan(a)
  ctx.run.mockRejectedValueOnce(Error('busy'))
  const result = await ctx.request({ action: 'import', ids: [fileId(a)] })
  expect(result.error).toBe('busy')
  expect(result.state.pending[0].reason).toBe('new')
  expect(ctx.saved().records).toEqual({})
  expect(vi.getTimerCount()).toBe(0)
})

it('rejects reentry while copying and coalesces other scans to the newest full list', async () => {
  const ctx = await setup()
  const paused = gate<Awaited<ReturnType<AutoImportRunner>>>()
  ctx.run.mockImplementationOnce(() => paused.promise)
  await ctx.scan(a)
  expect((await ctx.request({ action: 'state' })).state.status).toBe('importing')
  expect((await ctx.request({ action: 'configure', config: ctx.config })).error).toBe('busy')
  expect((await ctx.request({ action: 'refresh' })).error).toBe('busy')
  expect((await ctx.request({ action: 'ignore', ids: [fileId(a)] })).error).toBe('busy')
  expect((await ctx.request({ action: 'import', ids: [fileId(a)] })).error).toBe('busy')
  await ctx.scan(a, b)
  await ctx.scan(a, c)
  expect(ctx.run).toHaveBeenCalledTimes(1)
  paused.release({ imported: [a.path], failed: [], duplicates: [] })
  await drain()
  expect(ctx.run.mock.calls.map(([job]) => job.files)).toEqual([[a], [c]])
  expect(ctx.saved().records).toEqual({ [fileId(a)]: 'imported', [fileId(c)]: 'imported' })
})

it('keeps only failed items available for explicit retry after a mixed automatic batch', async () => {
  const ctx = await setup()
  ctx.run.mockResolvedValueOnce({ imported: [a.path], duplicates: [b.path], failed: [c.path] })
  await ctx.scan(a, b, c)
  expect(ctx.state()).toMatchObject({
    receipt: { imported: 1, duplicates: 1, failed: 1 },
    pending: [{ id: fileId(c), reason: 'failed' }]
  })
  expect(ctx.saved().records).toEqual({
    [fileId(a)]: 'imported',
    [fileId(b)]: 'duplicate',
    [fileId(c)]: 'failed'
  })
  await ctx.scan(a, b, c)
  expect(ctx.run).toHaveBeenCalledTimes(1)
  const retry = await ctx.request({ action: 'import', ids: [fileId(c)] })
  expect(retry.error).toBeUndefined()
  expect(retry.state.pending).toEqual([])
  expect(ctx.run.mock.calls[1][0].files).toEqual([c])
  expect(ctx.saved().records[fileId(c)]).toBe('imported')
})

it('does not treat an exception as consent to automatically copy again', async () => {
  const ctx = await setup()
  const failure = Error('copy interrupted')
  ctx.run.mockRejectedValueOnce(failure)
  await ctx.scan(a)
  expect(ctx.report).toHaveBeenCalledWith(failure)
  expect(ctx.state().pending).toMatchObject([{ reason: 'failed' }])
  await ctx.scan(a)
  expect(ctx.run).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['ignore', 'import'] as const)(
  'rejects the entire %s request with one stale ID',
  async (action) => {
    const ctx = await setup('prompt')
    const replacement = track('a', 'r2')
    await ctx.scan(a, b)
    await ctx.scan(replacement, b)
    for (const ids of [[fileId(b), fileId(a)], [], [a.path]]) {
      expect((await ctx.request({ action, ids })).error).toBe('stale')
    }
    expect(ctx.run).not.toHaveBeenCalled()
    expect(ctx.saves).toHaveLength(0)
    expect(ctx.state().pending.map((entry) => entry.id)).toEqual([fileId(replacement), fileId(b)])
  }
)

it('rechecks the target at import time and preserves the candidate while the playlist is gone', async () => {
  const ctx = await setup('prompt')
  await ctx.scan(a)
  ctx.resolvePlaylist.mockResolvedValueOnce(null)
  const missing = await ctx.request({ action: 'import', ids: [fileId(a)] })
  expect(missing.error).toBe('missing-playlist')
  expect(missing.state).toMatchObject({
    status: 'missing-playlist',
    playlistName: '',
    pending: [{ id: fileId(a) }]
  })
  expect(ctx.run).not.toHaveBeenCalled()
  expect(ctx.saves).toHaveLength(0)
  await ctx.scan(a)
  expect(ctx.state().status).toBe('watching')
  expect(ctx.state().pending).toHaveLength(1)
})

it('allows automatic work to resume only after a missing target is resolved', async () => {
  const ctx = await setup()
  ctx.resolvePlaylist.mockResolvedValueOnce(null)
  await ctx.scan(a)
  expect(ctx.state().status).toBe('missing-playlist')
  expect(ctx.run).not.toHaveBeenCalled()
  await ctx.scan(a)
  expect(ctx.run).toHaveBeenCalledTimes(1)
})

it('keeps the old configuration live after rejected settings or a missing destination', async () => {
  const ctx = await setup('prompt')
  const configure = async (change: Partial<AutoImportConfig>) =>
    (await ctx.request({ action: 'configure', config: { ...ctx.config, ...change } })).error
  expect(await configure({ folder: 'bad\0folder' })).toBe('invalid-folder')
  vi.mocked(validateWatchRoot).mockRejectedValueOnce(Error('overlap'))
  expect(await configure({ folder: '/library' })).toBe('overlap')
  ctx.resolvePlaylist.mockResolvedValueOnce(null)
  expect(await configure({ playlistId: 'missing' })).toBe('missing-playlist')
  expect(ctx.state().config).toEqual(ctx.config)
  expect(ctx.saves).toHaveLength(0)
  expect(ctx.closeWatch).not.toHaveBeenCalled()
  await ctx.scan(a)
  expect(ctx.state().pending).toHaveLength(1)
})

it('drops an obsolete within-batch duplicate warning after the first copy is ignored', async () => {
  const ctx = await setup('prompt')
  ctx.check.mockResolvedValueOnce(new Set([fileId(b)]))
  await ctx.scan(a, b)
  expect(ctx.state().pending[1].duplicate).toBe(true)
  await ctx.request({ action: 'ignore', ids: [fileId(a)] })
  await drain()
  expect(ctx.state().pending).toMatchObject([{ id: fileId(b), duplicate: false }])
})

it('ignores obsolete duplicate checks after a new scan or a folder switch', async () => {
  const ctx = await setup('prompt')
  const stale = gate<Set<string>>()
  ctx.check.mockImplementationOnce(() => stale.promise)
  await ctx.scan(a)
  await ctx.scan(b)
  const version = ctx.state().version
  stale.release(new Set([fileId(a)]))
  await drain()
  expect(ctx.state().version).toBe(version)
  expect(ctx.state().pending).toMatchObject([{ id: fileId(b), duplicate: false }])
  const obsolete = ctx.watches[0]
  await ctx.request({ action: 'configure', config: { ...ctx.config, folder: '/other' } })
  expect(ctx.closeWatch).toHaveBeenCalledTimes(1)
  obsolete.onScan([a], false)
  obsolete.onError('offline')
  await drain()
  expect(ctx.state()).toMatchObject({ status: 'scanning', pending: [] })
})

it('clears pending entries and cancels the automatic retry on an outage', async () => {
  const ctx = await setup()
  ctx.run.mockRejectedValueOnce(Error('busy'))
  await ctx.scan(a)
  ctx.watches[0].onError('offline')
  await drain()
  expect(ctx.state()).toMatchObject({ status: 'offline', pending: [] })
  await vi.advanceTimersByTimeAsync(60000)
  expect(ctx.refresh).not.toHaveBeenCalled()
  expect(ctx.run).toHaveBeenCalledTimes(1)
})

it('invalidates the controller immediately, including state requests, late scans and retry timers', async () => {
  const ctx = await setup()
  ctx.run.mockRejectedValueOnce(Error('busy'))
  await ctx.scan(a)
  ctx.close()
  const calls = ctx.notify.mock.calls.length
  await ctx.scan(b)
  await vi.advanceTimersByTimeAsync(60000)
  expect(ctx.run).toHaveBeenCalledTimes(1)
  expect(ctx.refresh).not.toHaveBeenCalled()
  expect(ctx.notify).toHaveBeenCalledTimes(calls)
  expect((await ctx.request({ action: 'state' })).error).toBe('stale')
  expect((await ctx.request({ action: 'import', ids: [fileId(a)] })).error).toBe('stale')
})

it('does not start copying if closed during root revalidation', async () => {
  const ctx = await setup()
  const paused = gate<string>()
  vi.mocked(validateWatchRoot).mockImplementationOnce(() => paused.promise)
  await ctx.scan(a)
  expect(ctx.state().status).toBe('importing')
  ctx.close()
  paused.release(ctx.config.folder)
  await drain()
  expect(ctx.run).not.toHaveBeenCalled()
})

it.each(['completed', 'rejected'])(
  'keeps a late %s copy from overwriting the next session’s history',
  async (outcome) => {
    const ctx = await setup('prompt')
    const paused = gate<void>()
    ctx.run.mockImplementationOnce(async () => {
      await paused.promise
      if (outcome === 'rejected') throw Error('busy')
      return { imported: [a.path], duplicates: [], failed: [] }
    })
    await ctx.scan(a)
    const request = ctx.request({ action: 'import', ids: [fileId(a)] })
    await drain()
    expect(ctx.run).toHaveBeenCalledTimes(1)
    expect(ctx.saved().records[fileId(a)]).toBe('copying')
    const validate = ctx.run.mock.calls[0][0].validate
    expect(await validate(a)).toBe(true)
    ctx.close()
    expect(await validate(a)).toBe(false)
    paused.release()
    expect(await request).toMatchObject({ error: 'stale', state: { pending: [] } })
    expect(ctx.saves).toHaveLength(1)
    expect(ctx.saved().records[fileId(a)]).toBe('copying')
    expect(vi.getTimerCount()).toBe(0)
  }
)
