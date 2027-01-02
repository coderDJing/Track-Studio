import path from 'node:path'
import { isUsbArtworkTarget, type UsbMediaRepairSkip } from '../../../shared/pioneerUsbCleanup'
import { cleanupKey, type readCleanupInventory } from './usbCleanupInventory'
import { usbArtworkPair } from './usbArtworkPaths'
import { isRepairAudioPath } from './usbWriteFiles'

type Inventory = Awaited<ReturnType<typeof readCleanupInventory>>
type FileEntry = {
  path: string
  key: string
  bytes: number
  analysis?: { owner?: string }
  artworkValid?: boolean
}
export type AudioRepair = {
  target: string
  source?: string
  analyses: string[]
  reason?: UsbMediaRepairSkip
}
export type CoverRepair = {
  owners: string[]
  missing: string[]
  existing: string[]
  reason?: UsbMediaRepairSkip
}
export type MediaRepairIndex = { audio: AudioRepair[]; artwork: CoverRepair[] }

// Name similarity protects a file from deletion, but never authorizes a move.
const looseName = (key: string) => key.replace(/[\s\u200b-\u200d\ufeff]+/gu, '').normalize('NFKC')
const signature = (key: string, bytes: number) =>
  JSON.stringify([path.posix.dirname(key), path.posix.extname(key), bytes])
const visible = (key: string) => !key.split('/').some((part) => part.startsWith('.'))

export function indexAudioRepairs(inventory: Inventory, files: Map<string, FileEntry>) {
  const audio: AudioRepair[] = []
  const protect = new Set<string>()
  const names = new Set<string>()
  const groups = new Map<string, AudioRepair[]>()
  for (const [key, rows] of inventory.audioRecords) {
    if (files.has(key) || !key.startsWith('contents/') || !visible(key)) continue
    const target = rows[0].relative
    const size = rows[0].fileSize
    const item: AudioRepair = { target, analyses: [...new Set(rows.map((r) => r.analysis))] }
    audio.push(item)
    names.add(looseName(key))
    if (!isRepairAudioPath(target)) item.reason = 'unsupported'
    else if (
      inventory.engineKeys.has(key) ||
      new Set(rows.map((r) => r.library)).size !== rows.length ||
      !size ||
      rows.some(
        (r) =>
          r.relative !== target || r.fileSize !== size || r.fileName !== path.posix.basename(target)
      )
    )
      item.reason = 'catalog'
    else if (
      item.analyses.some((p) => !p || inventory.analysis.get(cleanupKey(p))?.owners.size !== 1)
    )
      item.reason = 'analysis'
    // Also reserve candidates for ambiguous or incomplete references. They may
    // belong to those references, and must not be adopted by another track.
    for (const bytes of new Set(rows.map((r) => r.fileSize))) {
      if (!bytes) continue
      const id = signature(key, bytes)
      const group = groups.get(id) ?? []
      group.push(item)
      groups.set(id, group)
    }
  }
  if (!audio.length) return { audio, protect }
  const linked = new Set<string>()
  for (const file of files.values()) if (file.analysis?.owner) linked.add(file.analysis.owner)
  for (const { path: relative, key, bytes } of files.values()) {
    if (!key.startsWith('contents/') || inventory.referenced.has(key) || !visible(key)) continue
    const group = groups.get(signature(key, bytes))
    if (names.has(looseName(key)) || group) protect.add(key)
    if (!group) continue
    for (const item of group) {
      if (item.reason) continue
      if (group.length !== 1 || item.source || linked.has(key)) item.reason = 'ambiguous'
      else if (
        !isRepairAudioPath(relative) ||
        path.posix.dirname(relative) !== path.posix.dirname(item.target)
      )
        item.reason = 'unsupported'
      else item.source = relative
    }
  }
  return { audio, protect }
}

// Only the exact set of owning audio paths relates a/b/c artwork. A matching
// image ID in another library is insufficient, even in the same directory.
export function indexCoverRepairs(inventory: Inventory, files: Map<string, FileEntry>) {
  const groups = new Map<string, CoverRepair>()
  for (const { path: primary, owners } of inventory.artwork.values()) {
    if (!owners.size) continue
    const keys = [...owners.keys()].sort()
    const groupId = JSON.stringify(keys)
    const group = groups.get(groupId) ?? {
      owners: keys.map((k) => inventory.tracks.get(k)!.path),
      existing: [],
      missing: []
    }
    groups.set(groupId, group)
    if (!isUsbArtworkTarget(primary)) {
      if (!files.has(cleanupKey(primary))) group.missing.push(primary)
      group.reason = 'unsupported'
      continue
    }
    for (const file of usbArtworkPair(primary)) {
      const key = cleanupKey(file)
      const entry = files.get(key)
      if (
        inventory.referenced.has(key) ||
        (file !== primary && inventory.artwork.has(key)) ||
        (entry && !entry.artworkValid)
      )
        group.reason = 'conflict'
      if (entry) group.existing.push(entry.path)
      else group.missing.push(file)
    }
  }
  return [...groups.values()].filter((g) => g.missing.length)
}
