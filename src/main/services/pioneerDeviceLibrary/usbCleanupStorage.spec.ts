// pnpm exec vitest run src/main/services/pioneerDeviceLibrary/usbCleanupStorage.spec.ts
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushAndEvictUsbResidentRoot } from '../../libraryCacheDb/usbResidentAnalysisStore'
import { MIXXX_WAVEFORM_CACHE_VERSION } from '../../waveformCodec'
import {
  removeCleanupBackup,
  removeCleanupCache,
  scanCleanupBackups,
  scanCleanupCache
} from './usbCleanupStorage'

let root: string
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-cleanup-storage-'))
})
afterEach(async () => {
  await flushAndEvictUsbResidentRoot(root)
  await fs.rm(root, { recursive: true, force: true })
})

async function write(relative: string, text: string) {
  const file = path.join(root, relative)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, text)
}
const read = (relative: string) => fs.readFile(path.join(root, relative), 'utf8')
const manifest = '.frkb/analysis/manifest.json'
const wave = (name: string) => '.frkb/analysis/waveforms/' + name
const fileA = 'a'.repeat(32) + '.wf'
const fileB = 'b'.repeat(32) + '.wf'
const guard = async () => {}
function entry(
  relativePath: string,
  size: number,
  fileName?: string,
  version = MIXXX_WAVEFORM_CACHE_VERSION
) {
  return {
    relativePath,
    size,
    mtimeMs: 1,
    updatedAtMs: 1,
    info: { title: relativePath },
    waveform: fileName
      ? { fileName, version, bytes: 3, frames: 1, sampleRate: 44100, step: 128, duration: 1 }
      : undefined
  }
}
const saveManifest = (entries: Record<string, ReturnType<typeof entry>>) =>
  write(manifest, JSON.stringify({ version: 1, updatedAtMs: 1, entries }))
const scanCache = (referenced: string[] = [], sizes: number[] = []) =>
  scanCleanupCache(root, new Set(referenced), new Set(sizes), new AbortController().signal)

describe('分析缓存清理', () => {
  it('保护库引用、同大小疑似移动的音频、原路径存在或 Contents 以外的记录', async () => {
    await saveManifest({
      referenced: entry('Contents/乐队/Cafe\u0301.mp3', 11),
      moved: entry('Contents/旧名.flac', 12),
      existing: entry('Contents/现存.mp3', 13),
      other: entry('Other/user.wav', 14),
      missing: entry('Contents/已删.mp3', 15)
    })
    await write('Contents/现存.mp3', 'present')
    const cache = await scanCache(['contents/乐队/café.mp3'], [12])
    expect(cache.items).toEqual([
      expect.objectContaining({ kind: 'cache', path: 'Contents/已删.mp3', bytes: 0 })
    ])
    expect(cache.targets.size).toBe(1)
  })

  it('只清理选中的缓存条目和独占波形，保护旧版清单仍引用的共享波形', async () => {
    const current = entry('Contents/保留.mp3', 33, fileB, MIXXX_WAVEFORM_CACHE_VERSION - 1)
    const other = entry('Contents/未选.mp3', 34)
    await saveManifest({
      unique: entry('Contents/删掉.mp3', 31, fileA),
      shared: entry('Contents/共享.mp3', 32, fileB),
      current,
      other
    })
    await write(wave(fileA), 'one')
    await write(wave(fileB), 'two')
    const cache = await scanCache(['contents/保留.mp3'])
    expect(cache.items.find((item) => item.path === 'Contents/删掉.mp3')?.bytes).toBe(3)
    expect(cache.items.find((item) => item.path === 'Contents/共享.mp3')?.bytes).toBe(0)
    const selected = cache.items
      .filter((item) => item.path !== 'Contents/未选.mp3')
      .map((item) => item.id)
    expect(selected).toHaveLength(2)
    await removeCleanupCache(root, cache, selected, guard)
    expect(JSON.parse(await read(manifest)).entries).toEqual({ current, other })
    await expect(read(wave(fileA))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await read(wave(fileB))).toBe('two')
  })

  it('无有效清单时不推断波形归属，有清单时仅列出超过一小时的孤立波形', async () => {
    await write(wave(fileA), 'old')
    await write(wave(fileB), 'fresh')
    await write(wave('notes.wf'), 'user')
    const old = new Date(Date.now() - 7200000)
    for (const name of [fileA, 'notes.wf']) await fs.utimes(path.join(root, wave(name)), old, old)
    expect((await scanCache()).items).toEqual([])
    await saveManifest({})
    const before = await read(manifest)
    const cache = await scanCache()
    expect(cache.items.map((i) => i.path)).toEqual([wave(fileA)])
    await removeCleanupCache(root, cache, [cache.items[0].id], guard)
    await expect(read(wave(fileA))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await read(wave(fileB))).toBe('fresh')
    expect(await read(wave('notes.wf'))).toBe('user')
    expect(await read(manifest)).toBe(before)
  })

  it.each(['清单内容', '原路径音频', '波形内容'])(
    '删除前复核发现%s变化时保留整批条目和波形',
    async (change) => {
      await saveManifest({
        a: entry('Contents/a.mp3', 3, fileA),
        b: entry('Contents/b.mp3', 3, fileB)
      })
      await write(wave(fileA), 'one')
      await write(wave(fileB), 'two')
      const cache = await scanCache()
      expect(cache.items).toHaveLength(2)
      if (change === '清单内容')
        await write(manifest, (await read(manifest)).replace('"updatedAtMs":1', '"updatedAtMs":2'))
      if (change === '原路径音频') await write('Contents/b.mp3', 'new')
      if (change === '波形内容') await write(wave(fileB), 'updated')
      const before = await read(manifest)
      await expect(
        removeCleanupCache(
          root,
          cache,
          cache.items.map((i) => i.id),
          guard
        )
      ).rejects.toThrow()
      expect(await read(manifest)).toBe(before)
      expect(await read(wave(fileA))).toBe('one')
      expect(await read(wave(fileB))).toBe(change === '波形内容' ? 'updated' : 'two')
    }
  )

  it('校验清单期间换盘或提交未知 ID 时保留缓存，移除临时清单', async () => {
    await saveManifest({ a: entry('Contents/a.mp3', 3, fileA) })
    await write(wave(fileA), 'one')
    const cache = await scanCache()
    const before = await read(manifest)
    const id = cache.items[0].id
    const detached = vi.fn(async () => {
      throw new Error('detached')
    })
    await expect(removeCleanupCache(root, cache, [id, 'unknown'], guard)).rejects.toThrow()
    await expect(removeCleanupCache(root, cache, [id], detached)).rejects.toThrow('detached')
    expect(detached).toHaveBeenCalled()
    expect(await read(manifest)).toBe(before)
    expect(await read(wave(fileA))).toBe('one')
    expect((await fs.readdir(path.dirname(path.join(root, manifest)))).sort()).toEqual([
      'manifest.json',
      'waveforms'
    ])
  })

  it('损坏清单、越界路径及非标准波形名均阻断缓存扫描', async () => {
    await write(manifest, '{')
    await expect(scanCache()).rejects.toThrow()
    await saveManifest({ a: entry('Contents/../other.mp3', 3) })
    await expect(scanCache()).rejects.toThrow()
    await saveManifest({ a: entry('Contents/a.mp3', 3, '../foo.wf') })
    await expect(scanCache()).rejects.toThrow()
  })
})

const uuid = randomUUID()
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const scanBackups = () => scanCleanupBackups(root, uuid, new AbortController().signal)
async function operation(
  options: { active?: boolean; undoable?: boolean; otherDevice?: boolean } = {}
) {
  const id = randomUUID()
  const undoable = options.undoable ?? false
  const receipt = JSON.stringify({
    id,
    outcome: 'saved',
    undoable,
    completed: Date.now() - 90 * 86400000
  })
  if (options.active) await write('receipt.json', receipt)
  await write('receipt-' + id + '.json', receipt)
  const entries = [
    {
      relative: 'PIONEER/rekordbox/export.pdb',
      changed: true,
      before: hash('old'),
      after: hash('new')
    }
  ]
  const data = JSON.stringify({
    id,
    uuid: options.otherDevice ? randomUUID() : uuid,
    entries,
    undoable,
    mode: 'save'
  })
  await write(id + '/manifest.json', data)
  await write(id + '/before-0', 'old')
  await write(id + '/after-0', 'new')
  return { id, key: 'backup:' + id, bytes: Buffer.byteLength(data) + 6, receipt }
}

describe('本机 U 盘历史备份', () => {
  it('仅清理选中的已完成备份，保留可撤销操作、其他设备、未知文件和同步检查点', async () => {
    const current = await operation({ active: true, undoable: true })
    const stale = await operation()
    const retained = await operation()
    await operation({ otherDevice: true })
    await operation({ undoable: true })
    const extra = await operation()
    await write(extra.id + '/notes.txt', 'personal')
    await write('sync.json', 'checkpoint')
    const cache = await scanBackups()
    expect(cache.items.map((i) => i.id).sort()).toEqual([stale.key, retained.key].sort())
    expect(cache.items.find((i) => i.id === stale.key)).toMatchObject({
      kind: 'backup',
      bytes: stale.bytes
    })
    const prior = cache.targets.get(stale.key)!
    await removeCleanupBackup(root, uuid, stale.key, prior)
    await expect(fs.stat(path.join(root, stale.id))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await read(current.id + '/before-0')).toBe('old')
    expect(await read(retained.id + '/after-0')).toBe('new')
    expect(await read(extra.id + '/notes.txt')).toBe('personal')
    expect(await read('receipt.json')).toBe(current.receipt)
    expect(await read('sync.json')).toBe('checkpoint')
  })

  it.each(['待恢复', '空待恢复记录', '无当前凭据', '重新可撤销'])(
    '复核时出现%s即保留本机备份',
    async (change) => {
      await operation({ active: true, undoable: true })
      const stale = await operation()
      const prior = (await scanBackups()).targets.get(stale.key)!
      expect(prior).toBeDefined()
      if (change === '待恢复')
        await write('pending.json', JSON.stringify({ id: stale.id, mode: 'restore' }))
      if (change === '空待恢复记录') await write('pending.json', '')
      if (change === '无当前凭据') await fs.unlink(path.join(root, 'receipt.json'))
      if (change === '重新可撤销')
        await write(
          'receipt.json',
          JSON.stringify({ ...JSON.parse(stale.receipt), undoable: true })
        )
      expect((await scanBackups()).items).toEqual([])
      await expect(removeCleanupBackup(root, uuid, stale.key, prior)).rejects.toThrow()
      expect(await read(stale.id + '/before-0')).toBe('old')
      expect(await read(stale.id + '/after-0')).toBe('new')
    }
  )

  it.each(['扫描前内容与清单摘要不符', '扫描后内容变化', '扫描后新增文件'])(
    '%s时不删除任何备份文件',
    async (change) => {
      await operation({ active: true, undoable: true })
      const stale = await operation()
      if (change === '扫描前内容与清单摘要不符') await write(stale.id + '/before-0', 'bad')
      const prior = (await scanBackups()).targets.get(stale.key)!
      expect(prior).toBeDefined()
      if (change === '扫描后内容变化') await write(stale.id + '/before-0', 'updated')
      if (change === '扫描后新增文件') await write(stale.id + '/nested.data', 'unknown')
      const before = await read(stale.id + '/before-0')
      await expect(removeCleanupBackup(root, uuid, stale.key, prior)).rejects.toThrow()
      expect(await read(stale.id + '/before-0')).toBe(before)
      expect(await read(stale.id + '/after-0')).toBe('new')
      expect(await read(stale.id + '/manifest.json')).toContain(stale.id)
    }
  )
})
