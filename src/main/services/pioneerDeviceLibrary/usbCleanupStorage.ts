import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import type { UsbCleanupItem } from '../../../shared/pioneerUsbCleanup'
import {
  normalizeUsbRelativeLookupKey,
  parseManifestEntries,
  withUsbManifestCleanup
} from '../../libraryCacheDb/usbResidentAnalysisStore'
import { publishUsbText, readUsbText } from '../../libraryCacheDb/usbCheckedFile'
import { assertUsbFileContainment, resolveUsbFile, usbFileHash } from './usbWriteFiles'
import { usbPathKey } from './usbWritePlan'

export const cleanupDigest = (data: string) => createHash('sha256').update(data).digest('hex')
export async function cleanupStat(file: string) {
  const s = await fs.lstat(file, { bigint: true })
  if (s.isSymbolicLink() || !(s.isDirectory() || s.isFile())) throw new Error('不支持的设备文件')
  return {
    directory: s.isDirectory(),
    bytes: Number(s.size),
    stamp: [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs, s.mode].join('/')
  }
}
async function existing(file: string) {
  try {
    return await cleanupStat(file)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
}
const cacheFile = '.frkb/analysis/manifest.json'
type CacheTarget = { key?: string; relative?: string; stamp?: string }
export async function scanCleanupCache(
  root: string,
  referenced: Set<string>,
  audioSizes: Set<number>,
  signal: AbortSignal
) {
  const items: UsbCleanupItem[] = []
  const targets = new Map<string, CacheTarget>()
  const file = resolveUsbFile(root, cacheFile)
  await assertUsbFileContainment(root, file)
  const before = await readUsbText(file)
  const revision = cleanupDigest(before ?? '')
  if (before === null) return { items, targets, revision }
  const entries = parseManifestEntries(before)
  const waves = new Map<string, number>()
  const raw = JSON.parse(before) as {
    entries: Record<string, { waveform?: { fileName?: string } }>
  }
  for (const entry of Object.values(raw.entries)) {
    const name = entry.waveform?.fileName
    if (!name) continue
    if (!/^[0-9a-f]{32}\.wf$/i.test(name)) throw new Error('分析缓存文件名无效')
    const key = name.toLowerCase()
    waves.set(key, (waves.get(key) ?? 0) + 1)
  }
  const waveDir = '.frkb/analysis/waveforms/'
  const dir = resolveUsbFile(root, waveDir)
  await assertUsbFileContainment(root, dir)
  for (const [key, entry] of entries) {
    signal.throwIfAborted()
    // Never guess that analysis is obsolete when the source may have moved.
    const rel = entry.relativePath
    if (
      !/^contents\//i.test(rel) ||
      referenced.has(usbPathKey(rel)) ||
      referenced.has(usbPathKey(rel.normalize('NFC'))) ||
      audioSizes.has(entry.size)
    )
      continue
    const audio = resolveUsbFile(root, rel)
    await assertUsbFileContainment(root, audio)
    if (await existing(audio)) continue
    const name = entry.waveform?.fileName
    const relative = name && waves.get(name.toLowerCase()) === 1 ? waveDir + name : undefined
    const stat = relative ? await existing(resolveUsbFile(root, relative)) : undefined
    if (stat?.directory) throw new Error('分析缓存文件异常')
    const id = 'cache:entry:' + key
    items.push({ kind: 'cache', id, path: rel, bytes: stat?.bytes ?? 0 })
    targets.set(id, { key, relative: stat ? relative : undefined, stamp: stat?.stamp })
  }
  if (await existing(dir)) {
    const cutoff = Date.now() - 3600000
    for (const name of (await fs.readdir(dir)).sort()) {
      signal.throwIfAborted()
      if (!/^[0-9a-f]{32}\.wf$/i.test(name) || waves.has(name.toLowerCase())) continue
      const file = path.join(dir, name)
      const s = await fs.lstat(file)
      if (!s.isFile() || s.mtimeMs >= cutoff) continue
      const id = 'cache:wave:' + name
      const relative = waveDir + name
      targets.set(id, { relative, stamp: (await cleanupStat(file)).stamp })
      items.push({ kind: 'cache', id, path: relative, bytes: s.size })
    }
  }
  return { items, targets, revision }
}
export type CleanupCache = Awaited<ReturnType<typeof scanCleanupCache>>

export async function removeCleanupCache(
  root: string,
  cache: CleanupCache,
  ids: string[],
  guard: () => Promise<void>
) {
  if (!ids.length) return
  await withUsbManifestCleanup(root, async () => {
    const file = resolveUsbFile(root, cacheFile)
    await assertUsbFileContainment(root, file)
    const before = await readUsbText(file)
    if (!before || cleanupDigest(before) !== cache.revision)
      throw new Error('分析缓存已变化，请重新扫描')
    const raw = JSON.parse(before) as {
      entries: Record<string, { relativePath?: string }>
      updatedAtMs: number
    }
    const keys = new Set<string>()
    const files: { file: string; stamp: string }[] = []
    for (const id of ids) {
      const target = cache.targets.get(id)
      if (!target) throw new Error('未知的缓存项目')
      if (target.key) keys.add(target.key)
      if (target.relative && target.stamp)
        files.push({ file: resolveUsbFile(root, target.relative), stamp: target.stamp })
    }
    for (const [key, entry] of Object.entries(raw.entries)) {
      if (!keys.delete(normalizeUsbRelativeLookupKey(entry.relativePath || key))) continue
      const audio = resolveUsbFile(root, entry.relativePath || key)
      await assertUsbFileContainment(root, audio)
      if (await existing(audio)) throw new Error('音频已恢复，请重新扫描')
      delete raw.entries[key]
    }
    if (keys.size) throw new Error('缓存项目已经变化')
    for (const wave of files) {
      await assertUsbFileContainment(root, wave.file)
      if ((await cleanupStat(wave.file)).stamp !== wave.stamp) throw new Error('分析缓存已变化')
    }
    const changed = ids.some((id) => cache.targets.get(id)?.key)
    const after = changed ? JSON.stringify({ ...raw, updatedAtMs: Date.now() }) : before
    await publishUsbText(file, before, after, guard)
    await guard()
    if ((await readUsbText(file)) !== after) throw new Error('分析缓存已变化，请重新扫描')
    for (const wave of files) {
      await assertUsbFileContainment(root, wave.file)
      if ((await cleanupStat(wave.file)).stamp !== wave.stamp) throw new Error('分析缓存已变化')
      await fs.unlink(wave.file)
    }
  })
}

type OldOperation = { folder: string; files: { name: string; stamp: string }[] }
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
export async function scanCleanupBackups(
  directory: string | undefined,
  uuid: string,
  signal: AbortSignal
) {
  const items: UsbCleanupItem[] = []
  const targets = new Map<string, OldOperation>()
  if (!directory || !(await existing(directory))) return { items, targets }
  const read = async (name: string) => {
    const file = path.join(directory, name)
    await assertUsbFileContainment(directory, file)
    return readUsbText(file)
  }
  if ((await read('pending.json')) !== null) return { items, targets }
  const head = await read('receipt.json')
  if (!head) return { items, targets }
  const active = JSON.parse(head) as { id: string; undoable: boolean }
  if (!uuidPattern.test(active.id) || typeof active.undoable !== 'boolean')
    return { items, targets }
  for (const id of (await fs.readdir(directory)).sort()) {
    signal.throwIfAborted()
    if (!uuidPattern.test(id) || (id === active.id && active.undoable)) continue
    const receipt = await read('receipt-' + id + '.json')
    if (!receipt) continue
    const completed = JSON.parse(receipt) as {
      id: string
      outcome: string
      completed: number
      undoable: boolean
    }
    if (
      completed.id !== id ||
      !['saved', 'restored'].includes(completed.outcome) ||
      !Number.isSafeInteger(completed.completed) ||
      completed.undoable !== false
    )
      continue
    const folder = path.join(directory, id)
    if (!(await cleanupStat(folder)).directory) continue
    const manifest = await read(id + '/manifest.json')
    if (!manifest) continue
    const op = JSON.parse(manifest) as {
      id: string
      uuid: string
      entries: { changed: boolean; before: string | null; after: string | null }[]
    }
    if (op.id !== id || op.uuid !== uuid || !Array.isArray(op.entries)) continue
    const names = (await fs.readdir(folder)).sort()
    const files: OldOperation['files'] = []
    let bytes = 0
    for (const name of names) {
      const match = /^(before|after)-(\d+)$/.exec(name)
      const row = match && op.entries[Number(match[2])]
      if (
        name !== 'manifest.json' &&
        (!match || !row?.changed || !row[match[1] as 'before' | 'after'])
      )
        break
      const file = path.join(folder, name)
      const s = await cleanupStat(file)
      if (s.directory) break
      files.push({ name, stamp: s.stamp })
      bytes += s.bytes
    }
    if (files.length !== names.length) continue
    const itemId = 'backup:' + id
    items.push({
      id: itemId,
      kind: 'backup',
      path: 'usb-recovery/' + id,
      bytes,
      title: new Date(completed.completed).toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
    })
    targets.set(itemId, { folder, files })
  }
  return { items, targets }
}
export async function removeCleanupBackup(
  directory: string,
  uuid: string,
  id: string,
  prior: OldOperation
) {
  const target = (
    await scanCleanupBackups(directory, uuid, new AbortController().signal)
  ).targets.get(id)
  if (!target || JSON.stringify(target) !== JSON.stringify(prior))
    throw new Error('历史备份已变化，请重新扫描')
  const manifest = JSON.parse(
    await fs.readFile(path.join(target.folder, 'manifest.json'), 'utf8')
  ) as { entries: Record<string, string>[] }
  for (const { name } of target.files) {
    if (name === 'manifest.json') continue
    const [side, index] = name.split('-')
    if (
      (await usbFileHash(path.join(target.folder, name))) !== manifest.entries[Number(index)][side]
    )
      throw new Error('本机备份校验失败，未删除')
  }
  for (const { name, stamp } of target.files) {
    const file = path.join(target.folder, name)
    await assertUsbFileContainment(directory, file)
    if ((await cleanupStat(file)).stamp !== stamp) throw new Error('历史备份已变化，请重新扫描')
    await fs.unlink(file)
  }
  await fs.rmdir(target.folder)
}
