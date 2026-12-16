import fs from 'node:fs/promises'
import * as LibraryCacheDb from '../../libraryCacheDb'
import type { UsbResidentManifestEntry } from '../../libraryCacheDb'
import { resolveCanonicalSongBeatGridV2 } from '../../../shared/songAnalysisCompleteness'
import {
  shiftSongBeatGridMapV2,
  type DjFrkbAnalysisField,
  type DjFrkbAnalysisSource
} from '../../../shared/djFrkbAnalysis'
import type { IPioneerPlaylistTrack } from '../../../types/globals'
import {
  buildDjFrkbContext,
  resolveDjFrkbRelativePath,
  resolveDjFrkbSource,
  type ResolvedDjFrkbSource
} from './source'

/** 去掉上一次叠加的 FRKB 层：还原设备 Key / BPM，并移除 FRKB 网格，留待设备 runtime 重新读取。 */
export const stripDjFrkbOverlay = (track: IPioneerPlaylistTrack): IPioneerPlaylistTrack => {
  if (!track.frkbAnalysis) return track
  const {
    frkbAnalysis,
    energyScore: _energyScore,
    energyAlgorithmVersion: _energyAlgorithmVersion,
    energyAnalysis: _energyAnalysis,
    energySourceGridSignature: _energySourceGridSignature,
    songStructure: _songStructure,
    structureAttempt: _structureAttempt,
    ...rest
  } = track
  const restored: IPioneerPlaylistTrack = frkbAnalysis.fields.includes('key')
    ? { ...rest, key: frkbAnalysis.deviceKey }
    : rest
  if (!frkbAnalysis.fields.includes('grid')) return restored
  const {
    beatGridMap: _beatGridMap,
    rekordboxGridEntries: _rekordboxGridEntries,
    ...withoutGrid
  } = restored
  return { ...withoutGrid, bpm: frkbAnalysis.deviceBpm }
}

const applyRow = (
  track: IPioneerPlaylistTrack,
  row: UsbResidentManifestEntry
): IPioneerPlaylistTrack => {
  const info = row.info
  if (!info) return track
  const fields: DjFrkbAnalysisField[] = []
  const next: IPioneerPlaylistTrack = { ...track }
  let deviceKey: string | undefined
  let deviceBpm: number | undefined
  if (typeof info.key === 'string' && info.key.trim()) {
    fields.push('key')
    deviceKey = track.key
    next.key = info.key
  }
  const grid = resolveCanonicalSongBeatGridV2(info)
  if (grid.kind === 'grid') {
    const deviceOffsetMs = Number(track.timeBasisOffsetMs) || 0
    const frkbOffsetMs = Number(info.timeBasisOffsetMs) || 0
    const shifted = shiftSongBeatGridMapV2(grid.beatGridMap, (deviceOffsetMs - frkbOffsetMs) / 1000)
    if (shifted) {
      fields.push('grid')
      deviceBpm = track.bpm
      next.beatGridMap = shifted
      next.bpm = grid.bpm
      // 设备逐拍网格不再代表当前显示的网格；空数组让设备网格微调、量化等入口自动退避。
      next.rekordboxGridEntries = []
    }
  }
  if (info.energyAnalysis || Number.isFinite(Number(info.energyScore))) {
    fields.push('energy')
    next.energyScore = info.energyScore
    next.energyAlgorithmVersion = info.energyAlgorithmVersion
    next.energyAnalysis = info.energyAnalysis
    next.energySourceGridSignature = info.energySourceGridSignature
  }
  if (info.songStructure) {
    fields.push('structure')
    next.songStructure = info.songStructure
    next.structureAttempt = info.structureAttempt
  }
  if (row.waveform && info.externalWaveformPreference === 'frkb-manual') {
    fields.push('waveform')
  }
  if (!fields.length) return track
  next.frkbAnalysis = {
    fields,
    ...(deviceKey === undefined ? {} : { deviceKey }),
    ...(deviceBpm === undefined ? {} : { deviceBpm })
  }
  return next
}

const statMatches = async (filePath: string, row: UsbResidentManifestEntry) => {
  try {
    const stat = await fs.stat(filePath)
    return LibraryCacheDb.isSameUsbTrackStat(row, stat) ? 'match' : 'changed'
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'changed' : 'unknown'
  }
}

export async function overlayDjFrkbRows(
  resolved: ResolvedDjFrkbSource,
  tracks: IPioneerPlaylistTrack[]
): Promise<IPioneerPlaylistTrack[]> {
  const stripped = tracks.map(stripDjFrkbOverlay)
  const rows = await LibraryCacheDb.listUsbResidentEntries(resolved.rootPath)
  if (!rows.size) return stripped
  const staleKeys: string[] = []
  const staleFilePaths: string[] = []
  const result: IPioneerPlaylistTrack[] = []
  for (const track of stripped) {
    const relativePath = track.filePath ? resolveDjFrkbRelativePath(resolved, track.filePath) : ''
    const lookupKey = relativePath ? LibraryCacheDb.normalizeUsbRelativeLookupKey(relativePath) : ''
    const row = lookupKey ? rows.get(lookupKey) : undefined
    if (!row) {
      result.push(track)
      continue
    }
    const state = await statMatches(track.filePath, row)
    if (state === 'changed') {
      staleKeys.push(lookupKey)
      staleFilePaths.push(track.filePath)
      result.push(track)
      continue
    }
    if (state === 'unknown') {
      result.push(track)
      continue
    }
    const context = buildDjFrkbContext(resolved, track.filePath)
    if (context) LibraryCacheDb.registerExternalAnalysisContext(context)
    result.push(applyRow(track, row))
  }
  if (staleKeys.length) {
    await LibraryCacheDb.removeUsbResidentEntriesByKeys(resolved.rootPath, staleKeys)
    LibraryCacheDb.unregisterExternalAnalysisContexts(staleFilePaths)
  }
  return result
}

/** 把 U 盘 .frkb/analysis/ 中的 FRKB 分析结果叠加到设备曲目行上。 */
export async function applyDjFrkbOverlay(
  source: DjFrkbAnalysisSource,
  tracks: IPioneerPlaylistTrack[]
): Promise<IPioneerPlaylistTrack[]> {
  if (!tracks.length) return tracks
  const resolved = await resolveDjFrkbSource(source)
  if (!resolved) return tracks.map(stripDjFrkbOverlay)
  return overlayDjFrkbRows(resolved, tracks)
}
