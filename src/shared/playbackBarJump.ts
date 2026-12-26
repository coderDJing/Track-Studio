import type { ISongInfo } from '../types/globals'
import {
  normalizeSongBeatGridV2Bpm,
  resolveSongBeatGridV2BeatJumpSec,
  SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL
} from './songBeatGridMapV2'

// 相对当前拍位跳转，保留拍内进度。返回绝对秒数，曲尾是否切歌由播放器决定。
export function resolvePlaybackBarJumpSeconds(
  song: ISongInfo | null | undefined,
  currentSec: number,
  bars: number,
  durationSec: number
): number | undefined {
  if (
    !song ||
    song.beatGridStatus === 'no-bpm' ||
    !Number.isFinite(currentSec) ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0 ||
    !Number.isSafeInteger(bars) ||
    bars === 0
  )
    return

  const beats = bars * SONG_BEAT_GRID_DOWNBEAT_BEAT_INTERVAL
  const from = Math.min(durationSec, Math.max(0, currentSec))
  if (song.beatGridMap) {
    return resolveSongBeatGridV2BeatJumpSec(song.beatGridMap, durationSec, from, beats) ?? undefined
  }

  // 旧版固定网格只需速度就能算相对位移。变速曲目的首段 BPM 不能代表全曲。
  if (song.beatGridResultShape === 'dynamic') return
  const structure = song.songStructure
  const fixedBpm =
    structure && 'bpm' in structure && !structure.beatGridSignature ? structure.bpm : undefined
  const bpm = normalizeSongBeatGridV2Bpm(song.bpm ?? fixedBpm)
  if (!bpm) return
  return Math.min(durationSec, Math.max(0, from + (beats * 60) / bpm))
}
