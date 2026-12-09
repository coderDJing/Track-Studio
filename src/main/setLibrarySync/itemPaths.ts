import path from 'node:path'
import { mainFilePathKey } from '../filePathComparison'
import { resolveSetItemAbsPath } from '../services/setCustody'
import type { SetSyncItem } from '../../shared/setLibrarySync'
import type { SetLocalScan } from './scan'

// A lock belongs to a file. Two independent source files can have identical bytes and names
// but different locks, so they cannot always share the default custody path on another machine.
export function planSetItemPaths(local: SetLocalScan, items: SetSyncItem[], custody: string) {
  const before = new Map(local.snapshot.items.map((item) => [item.id, item]))
  const byPath = new Map<string, boolean>()
  const result = new Map<string, { filePath: string; keepLocal: boolean }>()
  const candidates = items.map((item) => {
    const old = before.get(item.id)
    const record = local.records.get(item.id)
    const keepLocal = !!record && old?.audio.sha256 === item.audio.sha256
    const filePath = keepLocal
      ? resolveSetItemAbsPath(record.filePath)
      : path.join(custody, 'cloud', item.audio.sha256, item.fileName)
    const priority = keepLocal ? (old?.analysisLocked === item.analysisLocked ? 0 : 1) : 2
    return { item, filePath, keepLocal, priority }
  })
  for (const candidate of candidates.sort((a, b) => a.priority - b.priority)) {
    const { item, filePath, keepLocal } = candidate
    const key = mainFilePathKey(filePath)
    const locked = item.analysisLocked === true
    if (byPath.has(key) && byPath.get(key) !== locked) {
      const separate = path.join(
        custody,
        'cloud-items',
        item.id,
        item.audio.sha256,
        locked ? 'locked' : 'unlocked',
        item.fileName
      )
      result.set(item.id, { filePath: separate, keepLocal: false })
    } else {
      byPath.set(key, locked)
      result.set(item.id, { filePath, keepLocal })
    }
  }
  return result
}
