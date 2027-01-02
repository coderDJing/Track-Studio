import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  UsbCleanupItem,
  UsbCleanupPlan,
  UsbCleanupProgress,
  UsbCleanupReport
} from '../../../shared/pioneerUsbCleanup'
import { cleanupFileProof, scanUsbCleanup } from './usbCleanupScan'
import { catalogStamp, cleanupKey } from './usbCleanupInventory'
import {
  cleanupDigest,
  removeCleanupBackup,
  removeCleanupCache,
  scanCleanupBackups,
  scanCleanupCache
} from './usbCleanupStorage'
import { usbRecovery } from './usbLocalRecovery'
import { cleanupUsbStage, prepareUsbWriteFiles } from './usbWrite'
import { usbPathKey } from './usbWritePlan'
import {
  assertUsbFileContainment,
  commitUsbFiles,
  optionalUsbFileHash,
  resolveUsbFile
} from './usbWriteFiles'
import { mapUsbFiles } from './usbProgress'

type Progress = (p: Omit<UsbCleanupProgress, 'runId'>) => void
type DiskScan = Awaited<ReturnType<typeof scanUsbCleanup>>
export type CleanupState = {
  root: string
  uuid: string
  report: UsbCleanupReport
  revision: string
  index: Map<string, UsbCleanupItem>
  cache: Awaited<ReturnType<typeof scanCleanupCache>>
  backups: Awaited<ReturnType<typeof scanCleanupBackups>>
  hashes: DiskScan['hashes']
  proofs: DiskScan['proofs']
  referenced: DiskScan['referenced']
  stamps: DiskScan['stamps']
  media: DiskScan['media']
}
const changed = 'U 盘内容已变化，请重新扫描'
const aborted = '扫描未完成，无法执行清理'

export async function inspectCleanup(
  root: string,
  uuid: string,
  signal: AbortSignal,
  update: Progress
): Promise<CleanupState> {
  const scan = await scanUsbCleanup(root, signal, update)
  signal.throwIfAborted()
  const items = scan.items.slice()
  let backups: CleanupState['backups'] = { items: [], targets: new Map() }
  try {
    backups = await scanCleanupBackups(usbRecovery()?.cleanupDirectory(uuid), uuid, signal)
  } catch (error) {
    signal.throwIfAborted()
    items.push({
      id: 'backup-error',
      kind: 'issue',
      issue: 'unreadable',
      path: 'usb-recovery',
      detail: String(error),
      bytes: 0
    })
  }
  let cache: CleanupState['cache'] = { items: [], targets: new Map(), revision: '' }
  let complete = scan.complete
  if (complete) {
    try {
      cache = await scanCleanupCache(root, scan.referenced, scan.audioSizes, signal)
    } catch (error) {
      signal.throwIfAborted()
      complete = false
      items.push({
        id: 'cache-error',
        kind: 'issue',
        issue: 'unreadable',
        path: '.frkb/analysis',
        detail: String(error),
        bytes: 0
      })
    }
  }
  signal.throwIfAborted()
  items.push(...backups.items, ...cache.items)
  const index = new Map(items.map((item) => [item.id, item]))
  if (index.size !== items.length) throw new Error('扫描结果存在重复标识，已停止清理')
  const revision = cleanupDigest(
    JSON.stringify([
      scan.revision,
      scan.catalogRevision,
      cache.revision,
      [...cache.targets],
      [...backups.targets]
    ])
  )
  return {
    root,
    uuid,
    cache,
    backups,
    revision,
    index,
    hashes: scan.hashes,
    proofs: scan.proofs,
    referenced: scan.referenced,
    stamps: scan.stamps,
    media: scan.media,
    report: { items, complete, totalBytes: scan.totalBytes, freeBytes: scan.freeBytes }
  }
}
export function selectedCleanupItems(state: CleanupState, ids: string[]) {
  if (!state.report.complete) throw new Error(aborted)
  if (
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > state.index.size ||
    new Set(ids).size !== ids.length
  )
    throw new Error('未选择清理项目或项目重复')
  return ids.map((id) => {
    const item = state.index.get(id)
    if (!item || item.kind === 'issue' || item.issue) throw new Error('不能操作未确认归属的项目')
    return item
  })
}
export function cleanupPreview(state: CleanupState, ids: string[]): UsbCleanupPlan {
  const items = selectedCleanupItems(state, ids)
  const paths: string[] = []
  let historyEntries = 0,
    bytes = 0,
    localBytes = 0
  for (const item of items) {
    if (item.kind === 'backup') localBytes += item.bytes
    else bytes += item.bytes
    historyEntries += item.history?.length ?? 0
    if (item.kind === 'cache') {
      const target = state.cache.targets.get(item.id)
      if (!target) throw new Error(changed)
      if (target.relative) paths.push(target.relative)
      if (target.key) paths.push('.frkb/analysis/manifest.json · ' + item.path)
    } else paths.push(item.path)
  }
  return { token: randomUUID(), files: paths.length, bytes, localBytes, historyEntries, paths }
}

/** The renderer can only refer to items in its own completed scan. A fresh disk
 * inventory must still describe exactly the same candidates before any write. */
export async function verifyCleanupSelection(
  state: CleanupState,
  ids: string[],
  signal: AbortSignal,
  update: Progress
) {
  const selected = selectedCleanupItems(state, ids)
  const fresh = await inspectCleanup(state.root, state.uuid, signal, (p) =>
    update({
      phase: 'verify',
      checked: p.checked,
      total: p.total
    })
  )
  if (fresh.revision !== state.revision || !fresh.report.complete) throw new Error(changed)
  const items = selectedCleanupItems(fresh, ids)
  if (JSON.stringify(items) !== JSON.stringify(selected)) throw new Error(changed)
  return { fresh, items }
}
export async function verifyCleanupCatalogs(state: CleanupState) {
  const hashes = new Map<string, string | null>()
  for (const [relative, expected] of state.hashes) {
    const file = resolveUsbFile(state.root, relative)
    await assertUsbFileContainment(state.root, file)
    if ((await optionalUsbFileHash(file)) !== expected) throw new Error(changed)
    hashes.set(file, expected)
  }
  return hashes
}

export async function checkScanFile(state: CleanupState, relative: string) {
  const file = resolveUsbFile(state.root, relative)
  await assertUsbFileContainment(state.root, file)
  const stat = await fs.lstat(file, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if ((stat && cleanupFileProof(stat)) !== state.proofs.get(cleanupKey(relative)))
    throw new Error(changed)
  return stat
}

export async function commitCleanupCatalog(
  state: CleanupState,
  items: UsbCleanupItem[],
  guard: () => Promise<void>
) {
  const tracks = items.filter((item) => item.kind === 'unassigned')
  const first = tracks[0]
  if (!first) {
    await verifyCleanupCatalogs(state)
    return
  }
  if (!first.libraryType || !first.trackId) throw new Error(changed)
  const keys = new Set(tracks.map((item) => usbPathKey(item.path)))
  if (keys.size !== tracks.length) throw new Error(changed)
  const prepared = await prepareUsbWriteFiles(
    state.root,
    {
      rootPath: state.root,
      usbUuid: state.uuid,
      libraryType: first.libraryType,
      operation: {
        kind: 'delete-tracks',
        trackIds: tracks
          .filter((track) => track.libraryType === first.libraryType)
          .map((track) => track.trackId!)
      }
    },
    0,
    undefined,
    undefined,
    keys
  )
  try {
    const expected = await verifyCleanupCatalogs(state)
    for (const [file, hash] of prepared.expected) {
      if (expected.has(file) && expected.get(file) !== hash) throw new Error(changed)
      expected.set(file, hash)
    }
    if (
      prepared.summary.deletedTrackCount !== keys.size ||
      !prepared.replacements.length ||
      prepared.deletions.some(
        (file) => !/^export(?:Library|SyncCore)\.db-(?:wal|shm|journal)$/.test(path.basename(file))
      )
    )
      throw new Error('曲库变更与已确认的清单不一致')
    await guard()
    // Use the existing transient multi-database transaction. Never hand the
    // media files to this transaction or to the local recovery store.
    await commitUsbFiles(state.root, prepared.replacements, prepared.deletions, expected)
    for (const { target } of prepared.replacements)
      state.stamps.set(target, await catalogStamp(target))
    for (const target of prepared.deletions) state.stamps.set(target, null)
  } finally {
    await cleanupUsbStage(prepared.stage)
  }
}
const fileScopes = {
  orphan: /^Contents\//i,
  unassigned: /^Contents\//i,
  analysis: /^PIONEER\/USBANLZ\//i,
  artwork: /^PIONEER\/(?:rekordbox\/)?Artwork\//i,
  directory: /^(?:Contents|PIONEER\/(?:USBANLZ|(?:rekordbox\/)?Artwork))\/.+/i
}
async function filePlan(state: CleanupState, items: UsbCleanupItem[]) {
  const files = items.filter((item) => item.kind !== 'backup' && item.kind !== 'cache')
  const seen = new Set<string>()
  return mapUsbFiles(files, 'prepare', async (item) => {
    const key = usbPathKey(item.path).normalize('NFC')
    const kind = item.kind
    if (
      kind === 'cache' ||
      kind === 'issue' ||
      kind === 'backup' ||
      !fileScopes[kind].test(item.path) ||
      seen.has(key)
    )
      throw new Error(changed)
    seen.add(key)
    const file = resolveUsbFile(state.root, item.path)
    const stat = await checkScanFile(state, item.path)
    if (
      !stat ||
      stat.isDirectory() !== (kind === 'directory') ||
      (!stat.isDirectory() && Number(stat.size) !== item.bytes)
    )
      throw new Error(changed)
    return { file, directory: stat.isDirectory(), relative: item.path }
  })
}

export async function applyCleanup(
  state: CleanupState,
  ids: string[],
  signal: AbortSignal,
  guard: () => Promise<void>,
  update: Progress
) {
  const { fresh, items } = await verifyCleanupSelection(state, ids, signal, update)
  const plan = await filePlan(fresh, items)
  await guard()
  signal.throwIfAborted()
  let checked = 0
  const report = () => update({ phase: 'commit', total: items.length, checked })
  report()
  // Commit catalog removals first. A disconnect afterwards may leave extra
  // files to rescan, never a live catalog pointing at already purged audio.
  await commitCleanupCatalog(fresh, items, guard)
  const checkReferences = async () => {
    await guard()
    await mapUsbFiles([...fresh.stamps], 'prepare', async ([file, stamp]) => {
      if ((await catalogStamp(file)) !== stamp) throw new Error(changed)
    })
  }
  const cache = items.filter((i) => i.kind === 'cache').map((i) => i.id)
  await removeCleanupCache(state.root, fresh.cache, cache, checkReferences)
  checked += cache.length
  const files = plan.filter((file) => !file.directory)
  const dirs = plan.filter((file) => file.directory).sort((a, b) => b.file.length - a.file.length)
  let nextGuard = 0
  for (const { file, directory, relative } of [...files, ...dirs]) {
    if (checked >= nextGuard) {
      await checkReferences()
      nextGuard = checked + 32
    }
    await checkScanFile(fresh, relative)
    if (directory) await fs.rmdir(file)
    else await fs.unlink(file)
    if (++checked % 32 === 0) report()
  }
  for (const item of items) {
    if (item.kind !== 'backup') continue
    const dir = usbRecovery()?.cleanupDirectory(state.uuid)
    const target = fresh.backups.targets.get(item.id)
    if (!dir || !target) throw new Error(changed)
    await guard()
    await removeCleanupBackup(dir, state.uuid, item.id, target)
    checked++
  }
  report()
  return true
}
