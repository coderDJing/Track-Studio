import {
  buildFrkbCommentTagForSong,
  isValidFrkbCommentTagBlock,
  upsertFrkbCommentTagBlock
} from './djFrkbCommentTags'
import {
  createSongBeatGridMapV2FromClips,
  createSongBeatGridRuntimeV2,
  normalizeSongBeatGridMapV2,
  SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL,
  type RekordboxBeatGridEntry,
  type SongBeatGridMapV2
} from './songBeatGridMapV2'

/** FRKB 对 DJ 外部曲库曲目（U 盘、Rekordbox 本机库）主动分析后，本机保存的结果项。 */
export type DjFrkbAnalysisField = 'key' | 'grid' | 'energy' | 'structure' | 'waveform'

/** 曲目行上的 FRKB 层标记。deviceKey / deviceBpm 记录被覆盖前的设备值，便于重新叠加时还原。 */
export type DjFrkbAnalysisMarker = {
  fields: DjFrkbAnalysisField[]
  deviceKey?: string
  deviceBpm?: number
}

/** FRKB 结果中可以写回设备原生数据的项。 */
export type DjFrkbWriteBackField = 'grid' | 'key' | 'energyComment'

export const isValidFrkbEnergyCommentTag = isValidFrkbCommentTagBlock
export const buildFrkbEnergyCommentTag = buildFrkbCommentTagForSong
export const upsertFrkbEnergyCommentTag = upsertFrkbCommentTagBlock

export type DjFrkbAnalysisSource = {
  kind: 'usb'
  rootPath: string
  libraryType: 'deviceLibrary' | 'oneLibrary' | 'engineLibrary'
}

export const DJ_FRKB_ANALYSIS_FIELDS: readonly DjFrkbAnalysisField[] = [
  'key',
  'grid',
  'energy',
  'structure',
  'waveform'
]

export const hasDjFrkbAnalysisField = (
  value: { frkbAnalysis?: DjFrkbAnalysisMarker | null } | null | undefined,
  field: DjFrkbAnalysisField
) => Array.isArray(value?.frkbAnalysis?.fields) && value.frkbAnalysis.fields.includes(field)

/**
 * FRKB 网格以 FRKB 自己的时间基保存。叠加到设备行时，按两边 timeBasisOffsetMs 的差值平移，
 * 让网格与设备 Cue 使用同一条时间轴（timelineSec = audioSec + timeBasisOffsetMs / 1000）。
 */
export const shiftSongBeatGridMapV2 = (
  value: unknown,
  deltaSec: number
): SongBeatGridMapV2 | null => {
  const map = normalizeSongBeatGridMapV2(value, { allowSingleClip: true })
  if (!map) return null
  if (!Number.isFinite(deltaSec) || Math.abs(deltaSec) < 0.000001) return map
  return createSongBeatGridMapV2FromClips(
    map.clips.map((clip, index) => ({
      ...clip,
      startSec: index === 0 ? 0 : clip.startSec + deltaSec,
      anchorSec: clip.anchorSec + deltaSec
    })),
    map.source,
    { allowSingleClip: true }
  )
}

/** 把 FRKB 网格展开成 Rekordbox PQTZ 逐拍记录（毫秒整数、bpm 保留两位、拍号 1..4）。 */
export const beatGridMapV2ToRekordboxEntries = (
  value: unknown,
  durationMs: number
): RekordboxBeatGridEntry[] => {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return []
  const runtime = createSongBeatGridRuntimeV2(value, durationMs / 1000)
  if (!runtime) return []
  const entries: RekordboxBeatGridEntry[] = []
  for (const line of runtime.lines) {
    const clip = runtime.map.clips[line.clipIndex]
    const timeMs = Math.round(line.sec * 1000)
    if (timeMs < 0 || timeMs > durationMs) continue
    if (entries.length && timeMs <= entries[entries.length - 1].timeMs) continue
    const phase =
      (((line.clipBeatIndex - clip.downbeatBeatOffset) % SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL) +
        SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL) %
      SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL
    entries.push({ timeMs, bpm: Math.round(clip.bpm * 100) / 100, beatNumber: phase + 1 })
  }
  return entries
}
