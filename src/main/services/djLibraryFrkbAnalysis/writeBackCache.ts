import fs from 'node:fs/promises'
import { mainFilePathKey } from '../../filePathComparison'
import * as LibraryCacheDb from '../../libraryCacheDb'
import { stripSongCoreAnalysisFields } from '../../libraryCacheDb/songCache'
import { resolveCanonicalSongBeatGridV2 } from '../../../shared/songAnalysisCompleteness'
import type { DjFrkbAnalysisSource, DjFrkbWriteBackField } from '../../../shared/djFrkbAnalysis'
import { buildDjFrkbContext, resolveDjFrkbSource } from './source'

/**
 * 某项写回 U 盘曲库成功后，从 <U盘>/.frkb/analysis/ 中删除同一项，只保留一份真值。
 * 能量、段落、波形没有设备写回目标，继续留在 .frkb/analysis/ 随盘使用。
 */
export async function dropDjFrkbFields(
  source: DjFrkbAnalysisSource,
  filePath: string,
  fields: DjFrkbWriteBackField[]
) {
  if (!fields.length) return false
  const resolved = await resolveDjFrkbSource(source)
  const context = resolved ? buildDjFrkbContext(resolved, filePath) : null
  if (!context || !resolved) return false
  const stat = await fs.stat(context.filePath).catch(() => null)
  if (!stat) return false
  const entry = await LibraryCacheDb.loadExternalAnalysisCacheEntry(context, stat)
  if (!entry) return false
  const info = stripSongCoreAnalysisFields(entry.info, {
    key: fields.includes('key'),
    beatGrid: fields.includes('grid')
  })
  if (fields.includes('grid')) delete info.externalBeatGridPreference
  const hasRemaining =
    (typeof info.key === 'string' && info.key.trim().length > 0) ||
    resolveCanonicalSongBeatGridV2(info).kind !== 'missing' ||
    Boolean(info.energyAnalysis) ||
    Number.isFinite(Number(info.energyScore)) ||
    Boolean(info.songStructure) ||
    entry.hasWaveform
  const ok = !hasRemaining
    ? await LibraryCacheDb.removeExternalAnalysisCacheEntry(context)
    : await LibraryCacheDb.upsertExternalAnalysisCacheEntry(context, stat, info)
  await LibraryCacheDb.flushUsbResidentRoot(resolved.rootPath)
  return ok
}

/** 移除指定曲目在 <U盘>/.frkb/analysis/ 中的 FRKB 覆盖，恢复显示 U 盘原有的设备数据。 */
export async function restoreDjFrkbTracks(source: DjFrkbAnalysisSource, filePaths: string[]) {
  if (!filePaths.length) return { ok: true, removedFilePaths: [] as string[] }
  const resolved = await resolveDjFrkbSource(source, { requireWritableDir: true })
  if (!resolved) return { ok: false, removedFilePaths: [] as string[], error: 'usb-unavailable' }
  const seen = new Set<string>()
  const removedFilePaths: string[] = []
  for (const filePath of filePaths) {
    const context = buildDjFrkbContext(resolved, filePath)
    if (!context) continue
    const key = mainFilePathKey(context.filePath)
    if (seen.has(key)) continue
    seen.add(key)
    if (await LibraryCacheDb.removeExternalAnalysisCacheEntry(context)) {
      removedFilePaths.push(context.filePath)
    }
  }
  const flushed = await LibraryCacheDb.flushUsbResidentRoot(resolved.rootPath)
  return { ok: flushed, removedFilePaths: flushed ? removedFilePaths : [] }
}
