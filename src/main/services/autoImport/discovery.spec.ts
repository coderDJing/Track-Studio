// pnpm exec vitest run src/main/services/autoImport/discovery.spec.ts
import { EventEmitter } from 'node:events'
import {
  appendFile,
  link,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AutoImportFile } from '../../../shared/autoImport'
import { matchesDiscoveredFile, validateWatchRoot, watchDownloads } from './discovery'

const watch = vi.hoisted(() => vi.fn())
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  watch
}))

let base: string
let root: string
let databaseDir: string
let events: EventEmitter
let handle: ReturnType<typeof watchDownloads> | undefined
const close = vi.fn()
const directoryLink = (target: string, alias: string) =>
  symlink(target, alias, process.platform === 'win32' ? 'junction' : 'dir')
const create = (name: string, text = 'audio') => writeFile(path.join(root, name), text)
const start = (options: Partial<Parameters<typeof watchDownloads>[0]> = {}) => {
  const onScan = vi.fn<(files: AutoImportFile[], initial: boolean) => void>()
  const onError = vi.fn()
  handle = watchDownloads({
    root,
    databaseDir,
    recursive: true,
    extensions: () => ['.mp3', '.flac'],
    onScan,
    onError,
    ...options
  })
  return { onScan, onError, handle }
}

// Mock only the event source and wall clock. Let the actual async filesystem walk finish
// before advancing to the next timer so the same tests exercise NTFS and APFS.
async function settled() {
  const deadline = performance.now() + 3000
  while (!vi.getTimerCount() && performance.now() < deadline) await wait(4)
  expect(vi.getTimerCount()).toBe(1)
}
async function advance(ms: number) {
  vi.advanceTimersByTime(ms)
  await settled()
}
beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'frkb-discovery-')))
  root = path.join(base, 'incoming')
  databaseDir = path.join(base, 'library')
  await Promise.all([mkdir(root), mkdir(databaseDir)])
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  close.mockClear()
  watch.mockReset().mockImplementation((_folder, _options, onChange) => {
    events = new EventEmitter()
    events.on('change', onChange)
    return Object.assign(events, { close })
  })
})
afterEach(async () => {
  handle?.close()
  handle = undefined
  vi.useRealTimers()
  await rm(base, { recursive: true, force: true })
})

it('rejects invalid paths, volume roots, missing folders and library overlap in either direction', async () => {
  expect(await validateWatchRoot(root + path.sep, databaseDir)).toBe(root)
  await create('song.mp3')
  for (const target of [
    '',
    'relative',
    path.parse(base).root,
    root + '\0',
    path.join(root, 'song.mp3')
  ]) {
    await expect(validateWatchRoot(target, databaseDir)).rejects.toThrow('invalid-folder')
  }
  await expect(validateWatchRoot(path.join(base, 'missing'), databaseDir)).rejects.toThrow(
    'offline'
  )
  for (const target of [databaseDir, base, path.join(databaseDir, 'songs')]) {
    await expect(validateWatchRoot(target, databaseDir)).rejects.toThrow('overlap')
  }
  const alias = path.join(base, 'alias')
  await directoryLink(databaseDir, alias)
  await expect(validateWatchRoot(alias, databaseDir)).rejects.toThrow('overlap')
  await expect(validateWatchRoot(databaseDir, alias)).rejects.toThrow('overlap')
  const sibling = databaseDir + '-music'
  await mkdir(sibling)
  expect(await validateWatchRoot(sibling, databaseDir)).toBe(sibling)
})

it('reports only stable audio in scope and verifies the full revision, path and recursion flag before import', async () => {
  await mkdir(path.join(root, 'Album'))
  await mkdir(path.join(root, '.hidden'))
  await directoryLink(databaseDir, path.join(root, 'redirect'))
  await writeFile(path.join(databaseDir, 'private.mp3'), 'audio')
  await create('empty.mp3', '')
  await Promise.all(
    [
      'Song.MP3',
      'Album/intro.flac',
      'ignored.wav',
      'notes.txt',
      'demo.part.mp3',
      '~copy.mp3',
      '.cache.mp3',
      '.hidden/release.mp3',
      'half.mp3.crdownload'
    ].map((name) => create(name))
  )
  const { onScan, onError } = start({ extensions: () => ['MP3', '.Flac', 'txt'] })
  await settled()
  await advance(4999)
  expect(onScan).not.toHaveBeenCalled()
  await advance(1)
  expect(onError).not.toHaveBeenCalled()
  expect(onScan).toHaveBeenCalledTimes(1)
  const [files, initial] = onScan.mock.calls[0]
  expect(initial).toBe(true)
  expect(files.map((f) => path.basename(f.path)).sort()).toEqual(['Song.MP3', 'intro.flac'])
  const file = files.find((f) => f.path.endsWith('intro.flac'))!
  expect(await matchesDiscoveredFile(file, root, true)).toBe(true)
  expect(await matchesDiscoveredFile(file, root, false)).toBe(false)
  for (const changed of [
    { size: file.size + 1 },
    { mtimeMs: file.mtimeMs + 1 },
    { revision: 'untrusted' }
  ]) {
    expect(await matchesDiscoveredFile({ ...file, ...changed }, root, true)).toBe(false)
  }
  await appendFile(file.path, 'more')
  expect(await matchesDiscoveredFile(file, root, true)).toBe(false)
  const track = files.find((f) => f.path.endsWith('Song.MP3'))!
  await unlink(track.path)
  expect(await matchesDiscoveredFile(track, root, false)).toBe(false)
})

it('rejects a still-identical file outside the chosen tree and behind a substituted directory junction', async () => {
  await mkdir(path.join(root, 'inner'))
  await create('inner/song.mp3')
  const outside = path.join(root + '-other', 'song.mp3')
  await mkdir(path.dirname(outside))
  await link(path.join(root, 'inner', 'song.mp3'), outside)
  const { onScan } = start()
  await settled()
  await advance(5000)
  const item = onScan.mock.calls[0][0][0]
  expect(await matchesDiscoveredFile({ ...item, path: outside }, root, true)).toBe(false)
  const moved = path.join(base, 'moved')
  await rename(path.join(root, 'inner'), moved)
  await directoryLink(moved, path.join(root, 'inner'))
  expect(await matchesDiscoveredFile(item, root, true)).toBe(false)
  events.emit('change')
  await advance(450)
  expect(onScan).toHaveBeenLastCalledWith([], false)
})

it('coalesces changes, waits for the last write and does not treat arrivals as pre-existing tracks', async () => {
  await create('existing.mp3')
  const extensions = vi.fn(() => ['mp3'])
  const { onScan } = start({ extensions })
  await settled()
  await create('new.mp3')
  for (let i = 0; i < 20; i++) events.emit('change')
  await advance(450)
  expect(extensions).toHaveBeenCalledTimes(2)
  await advance(4550)
  expect(onScan).toHaveBeenCalledTimes(1)
  expect(onScan).toHaveBeenCalledWith(
    [expect.objectContaining({ path: path.join(root, 'existing.mp3') })],
    true
  )
  await appendFile(path.join(root, 'new.mp3'), 'added content')
  await advance(450)
  expect(onScan).toHaveBeenCalledTimes(1)
  await advance(5000)
  expect(onScan).toHaveBeenCalledTimes(2)
  expect(onScan.mock.calls[1][0]).toHaveLength(2)
  expect(onScan.mock.calls[1][1]).toBe(false)
  await advance(30000)
  expect(onScan).toHaveBeenCalledTimes(2)
})

it('reports an empty initial folder, checks missed events by polling and honors extension changes on refresh', async () => {
  await mkdir(path.join(root, 'sub'))
  await create('sub/hidden.mp3')
  const ext = ['.mp3']
  const { onScan, handle } = start({ recursive: false, extensions: () => ext })
  await settled()
  expect(onScan).toHaveBeenCalledWith([], true)
  expect(watch.mock.calls[0][1].recursive).toBe(false)
  await create('arrived.mp3')
  await advance(30000)
  expect(onScan).toHaveBeenCalledTimes(1)
  await advance(5000)
  expect(onScan).toHaveBeenLastCalledWith(
    [expect.objectContaining({ path: path.join(root, 'arrived.mp3') })],
    false
  )
  handle.refresh()
  await advance(0)
  expect(onScan).toHaveBeenCalledTimes(3)
  ext.splice(0)
  handle.refresh()
  await advance(0)
  expect(onScan).toHaveBeenLastCalledWith([], false)
})

it('reports an outage once, waits for stable files on reconnect and stops watching on close', async () => {
  await create('song.mp3')
  const { onError, onScan, handle } = start()
  await settled()
  await advance(5000)
  const backup = path.join(base, 'removed')
  await rename(root, backup)
  events.emit('error', new Error('offline'))
  await advance(450)
  expect(onError).toHaveBeenCalledWith('offline')
  await advance(5000)
  expect(onError).toHaveBeenCalledTimes(1)
  await rename(backup, root)
  await advance(10000)
  expect(onScan).toHaveBeenCalledTimes(1)
  await advance(5000)
  expect(onScan).toHaveBeenCalledTimes(2)
  expect(onScan.mock.calls[1]).toEqual([onScan.mock.calls[0][0], false])
  expect(watch).toHaveBeenCalledTimes(2)
  handle.close()
  handle.refresh()
  events.emit('change')
  expect(vi.getTimerCount()).toBe(0)
  expect(close).toHaveBeenCalledTimes(2)
})

it('debounces successive writes and never postpones a scan indefinitely', async () => {
  const extensions = vi.fn(() => ['mp3'])
  const { onScan } = start({ extensions })
  await settled()
  for (let i = 0; i < 5; i++) {
    events.emit('change')
    await advance(380)
  }
  expect(extensions).toHaveBeenCalledTimes(1)
  await advance(100)
  expect(extensions).toHaveBeenCalledTimes(2)
  expect(onScan).toHaveBeenCalledTimes(1)
})

it('keeps polling at increasing intervals if native notifications are unavailable', async () => {
  watch.mockImplementation(() => {
    throw new Error('unsupported')
  })
  const { onScan, onError } = start()
  await settled()
  await advance(30000)
  await create('missed.mp3')
  await advance(59999)
  expect(watch).toHaveBeenCalledTimes(2)
  await advance(1)
  await advance(5000)
  expect(onScan).toHaveBeenLastCalledWith(
    [expect.objectContaining({ path: path.join(root, 'missed.mp3') })],
    false
  )
  expect(onError).not.toHaveBeenCalled()
})

it('does not follow a replaced watch root into the library, even after a refresh', async () => {
  await create('song.mp3')
  const { handle, onScan, onError } = start()
  await settled()
  await advance(5000)
  const item = onScan.mock.calls[0][0][0]
  await rename(root, path.join(base, 'moved'))
  await directoryLink(databaseDir, root)
  await writeFile(path.join(databaseDir, 'other.mp3'), 'audio')
  handle.refresh()
  await advance(0)
  expect(onError).toHaveBeenCalledWith('overlap')
  expect(onScan).toHaveBeenCalledTimes(1)
  expect(await matchesDiscoveredFile(item, root, true)).toBe(false)
})

it('does not re-arm a watcher or notify listeners after closing in-flight startup', async () => {
  const { onError, onScan, handle } = start()
  handle.close()
  await wait(30)
  expect(watch).not.toHaveBeenCalled()
  expect(onScan).not.toHaveBeenCalled()
  expect(onError).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})
