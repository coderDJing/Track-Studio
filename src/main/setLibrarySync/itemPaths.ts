import path from 'node:path'
import { mainFilePathKey } from '../filePathComparison'
import { resolveSetItemAbsPath } from '../services/setCustody'
import type { SetSyncItem } from '../../shared/setLibrarySync'
import type { SetLocalScan } from './scan'

// Only file-level analysis and locks require separate files. Cue differences belong to rows.
export function planSetItemPaths(
  local: SetLocalScan,
  items: SetSyncItem[],
  custody: string,
  fileAnalysis?: Map<string, string>
) {
  const before = new Map(local.snapshot.items.map((item) => [item.id, item]))
  const byPath = new Map<string, string>()
  const result = new Map<string, { filePath: string; keepLocal: boolean }>()
  const candidates = items.map((item) => {
    const old = before.get(item.id)
    const record = local.records.get(item.id)
    const keepLocal = !!record && old?.audio.sha256 === item.audio.sha256
    const filePath = keepLocal
      ? resolveSetItemAbsPath(record.filePath)
      : path.join(custody, 'cloud', item.audio.sha256, item.fileName)
    const priority = keepLocal
      ? old?.analysisLocked === item.analysisLocked && old.analysis.sha256 === item.analysis.sha256
        ? 0
        : 1
      : 2
    return { item, filePath, keepLocal, priority }
  })
  for (const candidate of candidates.sort((a, b) => a.priority - b.priority)) {
    const { item, filePath, keepLocal } = candidate
    const key = mainFilePathKey(filePath)
    const locked = item.analysisLocked === true
    const definition =
      (fileAnalysis?.get(item.analysis.sha256) ?? item.analysis.sha256) + ':' + locked
    if (byPath.has(key) && byPath.get(key) !== definition) {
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
      byPath.set(key, definition)
      result.set(item.id, { filePath, keepLocal })
    }
  }
  return result
}
