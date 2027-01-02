import { createHash } from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { libraryAudioFileExtensions } from '../../../shared/audioFormats'
import { isUsbArtworkTarget } from '../../../shared/pioneerUsbCleanup'
import { indexAudioRepairs, indexCoverRepairs, type MediaRepairIndex } from './usbMediaRepairIndex'
import { usbArtworkPair } from './usbArtworkPaths'
import type {
  UsbCleanupIssue,
  UsbCleanupIssueTrack,
  UsbCleanupItem,
  UsbCleanupProgress,
  UsbCleanupReport
} from '../../../shared/pioneerUsbCleanup'
import { cleanupKey, issueTrack, readCleanupInventory } from './usbCleanupInventory'
import {
  inspectCleanupAnalysis,
  validCleanupArtwork,
  type AnalysisCheck
} from './usbCleanupScanProbe'
import { mapUsbFiles } from './usbProgress'
import { assertUsbFileContainment } from './usbWriteFiles'
import { isKnownUsbThreeEx } from './usbThreeEx'

type Inventory = Awaited<ReturnType<typeof readCleanupInventory>>
type ScanFile = {
  path: string
  key: string
  bytes: number
  artworkValid?: boolean
  analysis?: AnalysisCheck
}
type AddItem = (item: Omit<UsbCleanupItem, 'id'>) => void
type Progress = (update: Omit<UsbCleanupProgress, 'runId'>) => void
export type CleanupScanResult = UsbCleanupReport & {
  media: MediaRepairIndex
  revision: string
  hashes: Map<string, string | null>
  catalogRevision: string
  referenced: Set<string>
  audioSizes: Set<number>
  proofs: Map<string, string>
  stamps: Inventory['stamps']
}

const artworkRoots = ['PIONEER/Artwork', 'PIONEER/rekordbox/artwork']
const audioExtensions = new Set(libraryAudioFileExtensions())
const hidden = (key: string) => key.split('/').some((name) => name.startsWith('.'))
const audioPath = (key: string) =>
  key.startsWith('contents/') && audioExtensions.has(path.posix.extname(key))
const artworkPath = (key: string) =>
  /^pioneer\/(?:rekordbox\/)?artwork\/.+\.(?:jpe?g|png|webp|gif)$/.test(key)
const analysisPath = (key: string) =>
  /^pioneer\/usbanlz\/(?:.+\/)?anlz[\da-f]+\.(?:dat|ext|2ex|3ex|cue)$/.test(key)
const analysisStem = (key: string) => key.replace(/\.[^./]+$/, '')
// A Device Library cover, its OneLibrary counterpart and their _m thumbnails
// share a number within a directory. Only use this relation for protection.
const artworkFamily = (key: string) =>
  key.replace(/\/[ab](\d+)(?:_m)?\.jpg$/, '/a$1.jpg').replace(/\/c(\d+)_m\.jpg$/, '/c$1.jpg')
export const cleanupFileProof = (stat: BigIntStats) =>
  [stat.dev, stat.ino, stat.mode, stat.nlink, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function issueTracks(inventory: Inventory, relative: string) {
  const key = cleanupKey(relative)
  const cover = inventory.artwork.get(key)
  if (cover) return [...cover.owners.values()]
  const track = inventory.tracks.get(key)
  if (track) return [issueTrack(track.path, track)]
  if (!analysisPath(key)) return
  const analysis = inventory.analysis.get(analysisStem(key) + '.dat')
  if (analysis) {
    return Array.from(analysis.owners, (owner) => {
      const linked = inventory.tracks.get(owner)!
      return issueTrack(linked.path, linked)
    })
  }
}

function reporting(
  signal: AbortSignal,
  progress: Progress,
  resolveTracks: (relative: string) => UsbCleanupIssueTrack[] | undefined
) {
  const items: UsbCleanupItem[] = []
  const seen = new Set<string>()
  let checked = 0,
    sent = 0,
    last = 0
  function update(force = false) {
    signal.throwIfAborted()
    const now = performance.now()
    if (!force && items.length - sent < 128 && now - last < 100) return
    progress({
      phase: 'files',
      checked,
      ...(sent < items.length ? { items: items.slice(sent) } : {})
    })
    sent = items.length
    last = now
    signal.throwIfAborted()
  }
  const add: AddItem = (item) => {
    const id = createHash('sha256')
      .update(JSON.stringify([item.kind, item.path, item.issue]))
      .digest('hex')
    if (seen.has(id)) return
    seen.add(id)
    items.push({ ...item, id })
    update()
  }
  function issue(path: string, issue: UsbCleanupIssue, detail?: string) {
    add({ kind: 'issue', path, issue, detail, bytes: 0, issueTracks: resolveTracks(path) })
  }
  return {
    items,
    add,
    issue,
    update,
    step: () => {
      checked++
      update()
    }
  }
}

type Reporter = ReturnType<typeof reporting>

async function collectFiles(
  root: string,
  roots: string[],
  inventory: Inventory,
  report: Reporter,
  signal: AbortSignal
) {
  const volume = await fs.lstat(root, { bigint: true })
  if (!volume.isDirectory() || volume.isSymbolicLink()) throw new Error('U 盘根目录无效')
  const files = new Map<string, ScanFile>()
  const proofs = new Map<string, string>()
  const audioSizes = new Set<number>()
  const pending = [...roots]
  const rootsOnly = new Set(roots)
  const visited = new Set<string>()
  const failures = new Set<string>()
  const fail = (relative: string, error: unknown) => {
    signal.throwIfAborted()
    report.issue(relative, 'unreadable', message(error))
    failures.add(cleanupKey(relative))
  }
  const inspect = async (relative: string, stat: BigIntStats) => {
    const key = cleanupKey(relative)
    if (stat.isSymbolicLink() || stat.dev !== volume.dev || !stat.isFile() || stat.nlink > 1n)
      throw new Error('不支持链接、跨设备路径或特殊文件')
    if (files.has(key)) throw new Error('多个文件的设备路径无法区分')
    const bytes = Number(stat.size)
    const proof = cleanupFileProof(stat)
    const entry: ScanFile = { path: relative, key, bytes }
    proofs.set(relative, proof)
    files.set(key, entry)
    if (audioPath(key) || inventory.referenced.has(key)) audioSizes.add(bytes)
    // Skip audio contents. Only inspect embeddings for unreferenced bundles.
    if (hidden(key)) return
    if (analysisPath(key) && !inventory.analysis.has(analysisStem(key) + '.dat')) {
      if (key.endsWith('.cue')) {
        report.issue(relative, 'protected', '无法确认 CUE 附件格式')
        entry.analysis = { valid: false, hasCue: false }
        return
      }
      if (key.endsWith('.3ex')) {
        const valid =
          bytes <= 2 * 1024 * 1024 &&
          isKnownUsbThreeEx(await fs.readFile(path.join(root, relative)))
        entry.analysis = { valid, hasCue: false }
        return
      }
    }
    const analysis = analysisPath(key) && /\.(?:dat|ext|2ex)$/.test(key)
    const artwork = artworkPath(key)
    if (!analysis && !artwork) return
    const handle = await fs.open(path.join(root, relative), 'r')
    try {
      if (cleanupFileProof(await handle.stat({ bigint: true })) !== proof)
        throw new Error('文件已变化')
      if (analysis)
        entry.analysis = await inspectCleanupAnalysis(handle, bytes, signal, inventory.tracks)
      else {
        entry.artworkValid = await validCleanupArtwork(handle, bytes)
        if (!entry.artworkValid) report.issue(relative, 'invalidArtwork')
      }
      if (cleanupFileProof(await handle.stat({ bigint: true })) !== proof)
        throw new Error('读取期间文件发生变化')
    } finally {
      await handle.close()
    }
  }
  // Only walk known export trees. Root paths are optional, but ENOENT after a
  // directory entry was observed is a scan race, not evidence of an orphan.
  while (pending.length) {
    signal.throwIfAborted()
    const relative = pending.pop()!
    const dir = path.join(root, relative)
    try {
      const stat = await fs.lstat(dir, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT' && rootsOnly.has(relative)) return undefined
        throw error
      })
      if (!stat) continue
      if (!stat.isDirectory() || stat.dev !== volume.dev || stat.isSymbolicLink())
        throw new Error('目录不可安全读取')
      await assertUsbFileContainment(root, dir)
      const key = cleanupKey(relative)
      if (visited.has(key)) throw new Error('多个目录的设备路径无法区分')
      visited.add(key)
      const names = (await fs.readdir(dir)).sort()
      const rawNames = names.some((name) => name.includes('\ufffd'))
        ? await fs.readdir(dir, { encoding: 'buffer' })
        : []
      if (!names.length && !rootsOnly.has(relative) && !hidden(key)) {
        proofs.set(relative, cleanupFileProof(stat))
        report.add({ path: relative, kind: 'directory', bytes: 0 })
      }
      await mapUsbFiles(
        names,
        'files',
        async (name) => {
          signal.throwIfAborted()
          const child = relative + '/' + name
          try {
            if (name.startsWith('._') || name === '.DS_Store') return
            if (/[\\:\0]/.test(name)) throw new Error('设备文件名无效')
            if (
              name.includes('\ufffd') &&
              (inventory.tracks.get(cleanupKey(child))?.path !== child ||
                !rawNames.some((raw) => raw.equals(Buffer.from(name))))
            )
              throw new Error('无法核对含特殊字符的原始文件名')
            const childStat = await fs.lstat(path.join(root, child), { bigint: true })
            if (childStat.isDirectory() && !childStat.isSymbolicLink()) pending.push(child)
            else await inspect(child, childStat)
          } catch (error) {
            fail(child, error)
          }
        },
        4,
        (update) => {
          if ('completed' in update && update.completed > 0) report.step()
        }
      )
      if (cleanupFileProof(await fs.lstat(dir, { bigint: true })) !== cleanupFileProof(stat))
        throw new Error('读取期间目录内容已变化')
    } catch (error) {
      fail(relative, error)
    }
    report.step()
  }
  return { files, proofs, audioSizes, failures }
}

type Collection = Awaited<ReturnType<typeof collectFiles>>

function classify(
  inventory: Inventory,
  collection: Collection,
  report: Reporter,
  media: MediaRepairIndex,
  images = false
) {
  const { files, failures } = collection
  const { tracks, analysis, artwork, engineKeys, referenced } = inventory
  const failed = (key: string) => {
    if (!failures.size) return false
    for (const prefix of failures) if (prefix === key || key.startsWith(prefix + '/')) return true
    return false
  }
  const missing = (key: string, relative: string, issue: UsbCleanupIssue) => {
    if (!files.has(key) && !failed(key)) report.issue(relative, issue)
  }
  if (images) {
    const liveArtwork = new Set([...artwork.keys()].map(artworkFamily))
    media.artwork = indexCoverRepairs(inventory, files)
    for (const [key, cover] of artwork) {
      missing(key, cover.path, 'missingArtwork')
      if (!files.get(key)?.artworkValid || !isUsbArtworkTarget(cover.path) || !cover.owners.size)
        continue
      const companion = usbArtworkPair(cover.path)[1]
      const other = cleanupKey(companion)
      if (!files.has(other) && !artwork.has(other) && !failed(other)) {
        report.add({
          kind: 'issue',
          issue: 'missingArtwork',
          path: companion,
          artworkPrimary: cover.path,
          issueTracks: [...cover.owners.values()],
          bytes: 0
        })
      }
    }
    for (const [key, file] of files) {
      if (!file.artworkValid || liveArtwork.has(artworkFamily(key)) || referenced.has(key)) continue
      if (!/\/[abc]\d+\.(?:jpe?g|gif|png|webp)$/i.test(key)) {
        report.issue(file.path, 'protected', '非标准封面文件名')
        continue
      }
      report.add({ kind: 'artwork', path: file.path, bytes: file.bytes })
    }
    return
  }
  const { audio, protect } = indexAudioRepairs(inventory, files)
  media.audio = audio
  const groups = new Map<string, ScanFile[]>()
  const members = new Map<string, Set<string>>()
  const knownAudio = new Set<string>()
  const alias = (key: string) => key.replace(/ +(?=\.[^./]+$)/, '')
  for (const key of referenced) knownAudio.add(alias(key))
  for (const [key, entry] of analysis) {
    const stem = analysisStem(key)
    const owners = members.get(stem) ?? new Set<string>()
    for (const value of entry.owners) owners.add(value)
    members.set(stem, owners)
    missing(key, entry.path, 'missingAnalysis')
  }
  for (const file of files.values()) {
    const { key } = file
    if (analysisPath(key) && !hidden(key)) {
      const stem = analysisStem(key)
      const family = groups.get(stem) ?? []
      family.push(file)
      groups.set(stem, family)
    }
  }
  const recoverable = new Map<string, { analyzePath: string; hasCue: boolean } | null>()
  for (const [stem, family] of groups) {
    const owners = members.get(stem)
    const ownerPaths = new Set<string>()
    let invalid = false,
      hasCue = false
    const primary = family.find((file) => file.key === stem + '.dat')
    for (const file of family) {
      if (file.analysis?.owner) ownerPaths.add(file.analysis.owner)
      hasCue ||= !!file.analysis?.hasCue
      if (file.analysis && !file.analysis.valid) {
        invalid = true
        if (!file.key.endsWith('.cue')) report.issue(file.path, 'invalidAnalysis')
      }
    }
    const owner = ownerPaths.values().next().value
    if (owners) {
      if (owners.size > 1 || ownerPaths.size > 1 || (owner && !owners.has(owner))) {
        report.issue(primary?.path ?? family[0].path, 'mismatchedAnalysis', owner)
        for (const audio of owners) tracks.get(audio)!.protection = '分析文件归属不一致'
      } else if (hasCue && !invalid) {
        for (const audio of owners) tracks.get(audio)!.hasCue = true
      }
      continue
    }
    if (invalid || family.some((file) => failed(file.key))) continue
    // An unindexed track can still own a bundle. Preserve all companions, even
    // when the path is ambiguous; attach only a single, verified primary file.
    if (ownerPaths.size > 1) {
      report.issue(primary?.path ?? family[0].path, 'mismatchedAnalysis')
      continue
    }
    if (!owner || !audioPath(owner) || hidden(owner)) {
      report.issue(primary?.path ?? family[0].path, 'protected', '无法确认分析文件归属')
      continue
    }
    if (files.has(owner) && !tracks.has(owner)) {
      if (primary && primary.analysis?.owner === owner) {
        recoverable.set(
          owner,
          recoverable.has(owner) ? null : { analyzePath: primary.path, hasCue }
        )
      }
      continue
    }
    if (
      tracks.has(owner) ||
      family.some((file) => referenced.has(file.key)) ||
      failed(owner) ||
      engineKeys.has(owner)
    )
      continue
    for (const file of family) report.add({ kind: 'analysis', path: file.path, bytes: file.bytes })
  }
  for (const [key, track] of tracks) {
    if (!audioPath(key)) {
      report.issue(track.path, 'protected', track.protection)
      continue
    }
    const file = files.get(key)
    if (!file) {
      missing(key, track.path, 'missingAudio')
      continue
    }
    if (track.assigned) continue
    if (hidden(key)) {
      report.issue(track.path, 'protected', track.protection)
      continue
    }
    const { assigned: _assigned, protection, ...meta } = track
    if (protection || engineKeys.has(key) || file.path.toLowerCase() !== track.path.toLowerCase()) {
      report.issue(file.path, 'protected', protection ?? '曲库与磁盘路径不一致')
    } else {
      report.add({ ...meta, kind: 'unassigned', path: file.path, bytes: file.bytes })
    }
  }
  for (const [key, file] of files) {
    if (!audioPath(key) || referenced.has(key) || hidden(key)) continue
    if (protect.has(key)) {
      report.issue(file.path, 'protected', '可能是曲库中缺失的音频，请先核对文件名')
      continue
    }
    if (knownAudio.has(alias(key))) {
      report.issue(file.path, 'protected', '音频路径存在歧义')
      continue
    }
    const matching = recoverable.get(key)
    report.add({
      kind: 'orphan',
      path: file.path,
      bytes: file.bytes,
      ...matching
    })
  }
}

export async function scanUsbCleanup(
  root: string,
  signal: AbortSignal,
  progress: Progress
): Promise<CleanupScanResult> {
  signal.throwIfAborted()
  let inventory: Inventory | undefined
  const report = reporting(
    signal,
    progress,
    (relative) => inventory && issueTracks(inventory, relative)
  )
  const capacity = await fs.statfs(root)
  const result: CleanupScanResult = {
    media: { audio: [], artwork: [] },
    items: report.items,
    totalBytes: capacity.bsize * capacity.blocks,
    freeBytes: capacity.bsize * capacity.bavail,
    complete: false,
    revision: '',
    catalogRevision: '',
    hashes: new Map(),
    proofs: new Map(),
    stamps: new Map(),
    referenced: new Set(),
    audioSizes: new Set()
  }
  progress({ phase: 'library', checked: 0 })
  signal.throwIfAborted()
  try {
    inventory = await readCleanupInventory(root, signal)
  } catch (error) {
    signal.throwIfAborted()
    report.issue('PIONEER/rekordbox', 'invalidDatabase', message(error))
    report.update(true)
    return result
  }
  result.referenced = inventory.referenced
  result.hashes = inventory.hashes
  result.stamps = inventory.stamps
  result.catalogRevision = inventory.catalogRevision
  report.update(true)
  try {
    const collection = await collectFiles(
      root,
      ['Contents', 'PIONEER/USBANLZ'],
      inventory,
      report,
      signal
    )
    signal.throwIfAborted()
    await inventory.verify()
    for (const [key, track] of inventory.tracks) {
      if (key.includes('\ufffd') && collection.files.get(key)?.path !== track.path)
        throw new Error('无法核对含特殊字符的原始文件名')
    }
    result.audioSizes = collection.audioSizes
    classify(inventory, collection, report, result.media)
    // Make audio available for audition while artwork and local caches are
    // still being examined. Writes require the final, verified inventory.
    report.update(true)
    const images = await collectFiles(root, artworkRoots, inventory, report, signal)
    await inventory.verify()
    classify(inventory, images, report, result.media, true)
    const revision = createHash('sha256').update(JSON.stringify([...inventory.hashes]))
    for (const group of [collection, images]) {
      for (const name of [...group.proofs.keys()].sort()) {
        const stamp = group.proofs.get(name)!
        revision.update(JSON.stringify([name, stamp]))
        result.proofs.set(cleanupKey(name), stamp)
      }
    }
    result.revision = revision.digest('hex')
    result.complete = collection.failures.size === 0 && images.failures.size === 0
  } catch (error) {
    signal.throwIfAborted()
    report.issue('PIONEER', 'unreadable', message(error))
  }
  report.update(true)
  return result
}
