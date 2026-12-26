// pnpm exec vitest run src/main/services/autoImport/controller.integration.spec.ts
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  defaultAutoImportConfig,
  emptyAutoImportState,
  type AutoImportConfig,
  type AutoImportRunner,
  type AutoImportState
} from '../../../shared/autoImport'
import url from '../../url'
import { createAutoImportController } from './controller'
import { watchHistory } from './history'

vi.mock('../../url', () => ({ default: { userDataDir: '' } }))

let base: string
let folder: string
let databaseDir: string
let playlist: string
let controller: ReturnType<typeof createAutoImportController> | undefined

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'frkb-import-e2e-')))
  folder = path.join(base, 'Downloads')
  databaseDir = path.join(base, 'Database')
  playlist = path.join(databaseDir, 'House')
  url.userDataDir = path.join(base, 'UserData')
  await mkdir(folder)
  await mkdir(playlist, { recursive: true })
  // Keep real OS change notifications, disk reads and config writes. Only the
  // settling delay, polling interval and debounce use the accelerated clock.
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
})
afterEach(async () => {
  controller?.close()
  controller = undefined
  vi.useRealTimers()
  url.userDataDir = ''
  await rm(base, { recursive: true, force: true })
})

function open() {
  controller?.close()
  let latest = emptyAutoImportState()
  const report = vi.fn()
  const notify = vi.fn((state: AutoImportState) => {
    latest = state
  })
  const run = vi.fn<AutoImportRunner>(async ({ files, validate }) => {
    const imported: string[] = []
    const failed: string[] = []
    for (const file of files) {
      if (!(await validate(file))) {
        failed.push(file.path)
        continue
      }
      await copyFile(file.path, path.join(playlist, path.basename(file.path)))
      imported.push(file.path)
    }
    return { imported, duplicates: [], failed }
  })
  controller = createAutoImportController({
    databaseDir,
    ...watchHistory(databaseDir),
    active: () => true,
    extensions: () => ['.mp3', '.flac'],
    resolvePlaylist: async (id) => (id === 'house' ? { name: 'House' } : null),
    run,
    check: async () => new Set<string>(),
    notify,
    report
  })
  const { request, close } = controller
  async function configure(mode: AutoImportConfig['mode']) {
    const config = {
      ...defaultAutoImportConfig(),
      enabled: true,
      folder,
      playlistId: 'house',
      mode
    }
    const response = await request({ action: 'configure', config })
    expect(response.error).toBeUndefined()
  }
  async function until(ready: (state: AutoImportState) => boolean) {
    const deadline = performance.now() + 2500
    while (!ready(latest) && !report.mock.calls.length && performance.now() < deadline) {
      vi.advanceTimersByTime(1000)
      await wait(7)
    }
    expect(report).not.toHaveBeenCalled()
    expect(ready(latest), JSON.stringify(latest)).toBe(true)
    return latest
  }
  return { request, close, configure, run, notify, report, until }
}

it('holds the initial inventory for review, imports late arrivals and never replays copies on restart', async () => {
  const existing = path.join(folder, 'old.mp3')
  await writeFile(existing, 'original')
  const first = open()
  await first.configure('automatic')
  const initial = await first.until((state) => state.status === 'watching')
  expect(initial.pending).toEqual([expect.objectContaining({ path: existing, reason: 'existing' })])
  expect(first.run).not.toHaveBeenCalled()
  expect(await readdir(playlist)).toEqual([])

  const album = path.join(folder, 'EP')
  const fresh = path.join(album, 'new.flac')
  await mkdir(album)
  await writeFile(fresh, 'fresh')
  const imported = await first.until(
    (state) => state.status === 'watching' && state.receipt?.imported === 1
  )
  expect(imported.pending.map((item) => item.path)).toEqual([existing])
  expect(first.run).toHaveBeenCalledTimes(1)
  expect(first.run.mock.calls[0][0]).toMatchObject({
    playlistId: 'house',
    deduplicate: true,
    analyze: true,
    files: [{ path: fresh }]
  })
  expect(await readdir(playlist)).toEqual(['new.flac'])
  expect(await readFile(fresh, 'utf8')).toBe('fresh')
  expect(await readFile(path.join(playlist, 'new.flac'), 'utf8')).toBe('fresh')

  const restarted = open()
  await restarted.request({ action: 'state' })
  const resumed = await restarted.until((state) => state.status === 'watching')
  expect(resumed.pending).toEqual([expect.objectContaining({ path: existing, reason: 'existing' })])
  expect(restarted.run).not.toHaveBeenCalled()
})

it('persists dismissals per revision and offers a new version at the same path after restart', async () => {
  const track = path.join(folder, 'version.mp3')
  const first = open()
  await first.configure('prompt')
  await first.until((state) => state.status === 'watching')
  await writeFile(track, 'v1')
  const pending = await first.until((state) => state.pending.length === 1)
  const ignored = pending.pending[0].id
  expect(pending.pending[0]).toMatchObject({ path: track, reason: 'new' })
  const response = await first.request({ action: 'ignore', ids: [ignored] })
  expect(response.error).toBeUndefined()
  expect(response.state.pending).toEqual([])
  expect(first.run).not.toHaveBeenCalled()

  const restarted = open()
  await restarted.request({ action: 'state' })
  const resumed = await restarted.until((state) => state.status === 'watching')
  expect(resumed.pending).toEqual([])
  expect(await readFile(track, 'utf8')).toBe('v1')
  await writeFile(track, 'another version')
  const replacement = await restarted.until((state) => state.pending.length === 1)
  const entry = replacement.pending[0]
  expect(entry).toMatchObject({ path: track, reason: 'new' })
  expect(entry.id).not.toBe(ignored)
  expect(restarted.run).not.toHaveBeenCalled()
  const accepted = await restarted.request({ action: 'import', ids: [entry.id] })
  expect(accepted.error).toBeUndefined()
  expect(accepted.state.receipt).toMatchObject({ imported: 1, failed: 0 })
  expect(await readFile(path.join(playlist, 'version.mp3'), 'utf8')).toBe('another version')
})

it('shuts down native notifications and polling without accepting later writes', async () => {
  const session = open()
  await session.configure('automatic')
  await session.until((state) => state.status === 'watching')
  session.close()
  const notifications = session.notify.mock.calls.length
  await writeFile(path.join(folder, 'after.mp3'), 'later')
  for (let i = 0; i < 3; i++) {
    await wait(12)
    vi.advanceTimersByTime(360000)
  }
  expect(vi.getTimerCount()).toBe(0)
  expect(session.run).not.toHaveBeenCalled()
  expect(session.report).not.toHaveBeenCalled()
  expect(session.notify).toHaveBeenCalledTimes(notifications)
  expect(await readdir(playlist)).toEqual([])
})
