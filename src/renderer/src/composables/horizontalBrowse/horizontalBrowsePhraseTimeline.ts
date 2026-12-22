import { computed } from 'vue'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import type { ISongInfo } from 'src/types/globals'
import type { AudioEditClip } from '@shared/audioEditTimeline'
import type { SongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import {
  resolveSongStructureTimeline,
  type ResolvedSongStructureTimeline
} from '@shared/songStructureTimeline'
import { resolveWholeGridShiftSec } from './horizontalBrowseGridShiftPhase'

type PhraseSource = {
  filePath: string
  timeBasisOffsetMs: number
  structure: ISongInfo['songStructure']
  grid: SongBeatGridMapV2
  timeline: ResolvedSongStructureTimeline
}

const shiftTimeline = (timeline: ResolvedSongStructureTimeline, deltaSec: number) => {
  const { durationSec } = timeline
  const shift = (sec: number) => Math.max(0, Math.min(durationSec, sec + deltaSec))
  const sections = timeline.sections.flatMap((section) => {
    const startSec = shift(section.startSec)
    const endSec = shift(section.endSec)
    if (endSec <= startSec) return []
    const fill = section.fillStartSec === null ? null : shift(section.fillStartSec)
    return [
      {
        ...section,
        startSec,
        endSec,
        fillStartSec: fill !== null && fill < endSec ? fill : null
      }
    ]
  })
  return { durationSec, sections }
}

// 只在当前波形上投影已验证的段落，不改写曲目的分析签名或缓存。
export const useHorizontalBrowsePhraseTimeline = (params: {
  song: () => ISongInfo | null
  durationSeconds: () => number
  audioEditClips: () => readonly AudioEditClip[] | null | undefined
  previewGrid?: () => SongBeatGridMapV2 | null
}) => {
  let source: PhraseSource | null = null
  return computed(() => {
    const song = params.song()
    const audioEditClips = params.audioEditClips()
    const timeline = resolveSongStructureTimeline({
      song,
      durationSeconds: params.durationSeconds(),
      audioEditClips
    })
    if (
      !song?.beatGridMap ||
      !song.songStructure ||
      audioEditClips?.length ||
      song.rekordboxPhrase
    ) {
      source = null
      return timeline
    }

    const timeBasisOffsetMs = song.timeBasisOffsetMs ?? 0
    if (timeline.sections.length) {
      source = {
        filePath: song.filePath,
        timeBasisOffsetMs,
        structure: song.songStructure,
        grid: song.beatGridMap,
        timeline
      }
    }
    if (
      !source ||
      !sameRendererFilePath(source.filePath, song.filePath) ||
      source.timeBasisOffsetMs !== timeBasisOffsetMs ||
      source.structure !== song.songStructure ||
      source.timeline.durationSec !== timeline.durationSec
    ) {
      source = null
      return timeline
    }

    const grid = params.previewGrid?.() ?? song.beatGridMap
    if (grid.signature === source.grid.signature) return source.timeline
    const shift =
      grid.source === 'manual' ? resolveWholeGridShiftSec(source.grid.clips, grid.clips) : null
    if (shift === null) {
      source = null
      return timeline
    }
    return shiftTimeline(source.timeline, shift)
  })
}
