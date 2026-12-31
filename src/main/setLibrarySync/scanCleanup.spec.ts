// Run: pnpm exec vitest run src/main/setLibrarySync/scanCleanup.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { randomUUID, createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { ensureCacheRoot, lockSetCache, SCAN_LOCK } from './scanStorage'
import { scheduleSetScanCleanup, waitForSetScanCleanup } from './scanCleanup'

let library: string
let root: string
const old = new Date(Date.now() - 3 * 86400000)
const content = Buffer.from('{"test":true}')
const digest = createHash('sha256').update(content).digest('hex')
const freshName = () => 'scan-' + randomUUID()

beforeEach(async () => {
  library = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-scan-disposal-'))
  root = await ensureCacheRoot(library)
})
afterEach(async () => {
  await waitForSetScanCleanup()
  vi.restoreAllMocks()
  await fs.rm(library, { recursive: true, force: true })
})

async function sweep(keep: string | null = null, force = true) {
  const release = lockSetCache(root)
  try {
    await scheduleSetScanCleanup(root, keep, force)
  } finally {
    release()
  }
  await waitForSetScanCleanup()
}

async function fixture(name: string) {
  const dir = path.join(root, name)
  const waves = path.join(dir, 'analysis')
  const wave = path.join(waves, randomUUID() + '.frkbwave')
  const file = path.join(dir, digest)
  await fs.mkdir(waves, { recursive: true })
  await fs.writeFile(wave, content)
  await fs.writeFile(file, content)
  for (const entry of [wave, waves, file, dir]) await fs.utimes(entry, old, old)
  return { dir, file, wave }
}

it('retires old client scans and abandoned generations, preserving the published scan and unrelated files', async () => {
  const active = freshName()
  const current = await fixture(active)
  const abandoned = await fixture(freshName())
  const legacy = await fixture('scan-CAchE1')
  const tree = await fixture('tree-' + randomUUID())
  const other = await fixture('scan-backup-copy')
  const unknown = await fixture(freshName())
  const music = path.join(unknown.dir, 'song.mp3')
  const database = path.join(library, 'FRKB.database.sqlite')
  const normalWave = path.join(library, 'track.frkbwave')
  const sibling = path.join(root, digest)
  for (const file of [music, database, normalWave, sibling]) await fs.writeFile(file, content)
  const recent = await fixture('scan-Old002')
  await fs.utimes(recent.wave, new Date(), new Date())
  await sweep(active)
  for (const dir of [abandoned.dir, legacy.dir])
    await expect(fs.lstat(dir)).rejects.toMatchObject({ code: 'ENOENT' })
  for (const file of [
    music,
    database,
    normalWave,
    sibling,
    tree.wave,
    other.file,
    current.wave,
    current.file,
    unknown.wave,
    recent.wave,
    recent.file
  ])
    expect(await fs.readFile(file)).toEqual(content)
})

it('does not discard unverified legacy Range bytes or touch a pending transaction', async () => {
  const legacy = await fixture('scan-xYz123')
  await fs.writeFile(legacy.file, content.subarray(0, 4))
  await fs.utimes(legacy.file, old, old)
  for (const name of ['tree-journal.json', 'tree-journal.json.tmp']) {
    const journal = path.join(root, name)
    await fs.writeFile(journal, content)
    await sweep()
    expect(await fs.readFile(legacy.wave)).toEqual(content)
    expect(await fs.readFile(journal)).toEqual(content)
    await fs.unlink(journal)
  }
  await sweep()
  expect(await fs.readFile(legacy.file)).toEqual(content.subarray(0, 4))
  await expect(fs.lstat(legacy.wave)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('skips links at every directory level and refuses multiply linked files', async () => {
  const source = await fixture('tree-protected')
  const alias = path.join(root, freshName())
  const nested = path.join(root, freshName())
  const linked = path.join(root, freshName())
  await fs.symlink(source.dir, alias, 'junction')
  await fs.mkdir(nested)
  await fs.symlink(path.dirname(source.wave), path.join(nested, 'analysis'), 'junction')
  await fs.mkdir(linked)
  await fs.link(source.file, path.join(linked, digest))
  await sweep()
  expect((await fs.lstat(alias)).isSymbolicLink()).toBe(true)
  expect((await fs.lstat(path.join(nested, 'analysis'))).isSymbolicLink()).toBe(true)
  expect(await fs.readFile(path.join(linked, digest))).toEqual(content)
  const outside = path.join(library, 'music')
  await fs.rename(root, outside)
  await fs.symlink(outside, root, 'junction')
  await expect(ensureCacheRoot(library)).rejects.toThrow('SET_SYNC_INVALID_CACHE')
  expect(() => lockSetCache(root)).toThrow('SET_SYNC_INVALID_CACHE')
  await scheduleSetScanCleanup(root, null, true)
  await waitForSetScanCleanup()
  expect(await fs.readFile(source.wave)).toEqual(content)
})

it('defers occupied files, rate limits normal checks, and retries on the next inventory', async () => {
  const stale = await fixture(freshName())
  const unlink = fs.unlink
  const spy = vi.spyOn(fs, 'unlink').mockImplementation(async (file) => {
    if (file === stale.file) throw Object.assign(new Error('in use'), { code: 'EBUSY' })
    return unlink(file)
  })
  await sweep()
  spy.mockRestore()
  await sweep(null, false)
  await expect(fs.lstat(stale.wave)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await fs.readFile(stale.file)).toEqual(content)
  await sweep()
  await expect(fs.lstat(stale.dir)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('cannot take the cache lock from a live process and recovers it after an unclean exit', async () => {
  const child = spawn(
    process.execPath,
    [
      '-e',
      `
    const Database = require('better-sqlite3')
    const lock = new Database(process.argv[1], { timeout: 0 })
    lock.exec('BEGIN IMMEDIATE')
    process.stdout.write('locked')
    process.stdin.once('data', () => process.exit(0))
  `,
      path.join(root, SCAN_LOCK)
    ],
    { windowsHide: true }
  )
  const exited = once(child, 'exit')
  try {
    await Promise.race([
      once(child.stdout, 'data'),
      exited.then(() => {
        throw new Error('lock failed')
      })
    ])
    expect(() => lockSetCache(root)).toThrow('SET_SYNC_BUSY_LIBRARY')
  } finally {
    child.stdin.end('exit')
    await exited
  }
  const release = lockSetCache(root)
  release()
  expect((await fs.stat(path.join(root, SCAN_LOCK))).size).toBe(0)
})
