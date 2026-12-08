// Run: pnpm exec vitest run src/main/services/setPreflight.spec.ts
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile, copyFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import Database from 'better-sqlite3'
import { expect, it, vi } from 'vitest'
import { runSetPreflight } from './setPreflight'
import { buildNeteasePendingPath } from '../../shared/netease'
import { checkSetAudio } from './setAudioCheck'

const executable = path.resolve(
  'vendor/ffmpeg',
  process.platform + '-' + process.arch,
  process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
)
let db: InstanceType<typeof Database>
vi.mock('../libraryDb', () => ({ getLibraryDb: () => db }))
vi.mock('../ffmpeg', () => ({
  resolveBundledFfmpegPath: () => executable,
  ensureExecutableOnMac: vi.fn()
}))
vi.mock('./childProcessRegistry', () => ({ registerChildProcess: vi.fn() }))
vi.mock('../store', () => ({ default: { databaseDir: '' } }))

it('decodes through late corruption and reports each SET occurrence in order, then rechecks repaired files', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'set-preflight-'))
  db = new Database(':memory:')
  try {
    db.exec(
      "CREATE TABLE library_nodes(uuid TEXT,node_type TEXT);INSERT INTO library_nodes VALUES ('set','setList'),('empty','setList');CREATE TABLE set_items(id TEXT,file_path TEXT,analysis_json TEXT,playlist_uuid TEXT,sort_order INTEGER,created_at_ms INTEGER)"
    )
    const ok = path.join(root, 'healthy.flac'),
      bad = path.join(root, 'broken.flac'),
      missing = path.join(root, 'missing.flac')
    execFileSync(
      executable,
      ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=15', '-c:a', 'flac', ok],
      { windowsHide: true }
    )
    const bytes = await readFile(ok)
    const offset = Math.floor(bytes.length * 0.8)
    bytes.fill(0xff, offset, offset + 320)
    await writeFile(bad, bytes)
    const add = db.prepare("INSERT INTO set_items VALUES (?, ?, ?, 'set', ?, 0)")
    for (const [i, file] of [ok, bad, missing, bad, buildNeteasePendingPath('456')].entries()) {
      add.run(String(i), file, JSON.stringify({ title: 'track ' + i }), i + 1)
    }
    const run = (uuid: string) => runSetPreflight(uuid, 'r', new AbortController().signal, () => {})
    const report = await run('set')
    expect(report.total).toBe(5)
    expect(report.issues.map((i) => [i.position, i.itemId, i.kind])).toEqual([
      [2, '1', 'decode'],
      [3, '2', 'missing'],
      [4, '3', 'decode'],
      [5, '4', 'pending']
    ])
    expect(report.issues[0].seconds).toBeGreaterThan(5)
    await copyFile(ok, bad)
    await copyFile(ok, missing)
    expect((await run('set')).issues.map((i) => i.kind)).toEqual(['pending'])
    expect(await run('empty')).toEqual({ total: 0, issues: [] })
    await expect(run('deleted')).rejects.toThrow()
    const controller = new AbortController()
    const check = checkSetAudio(executable, ok, controller.signal)
    controller.abort()
    await expect(check).rejects.toThrow()
  } finally {
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})
