// pnpm exec vitest run src/renderer/src/composables/horizontalBrowse/horizontalBrowsePhraseTimeline.spec.ts
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { createSongBeatGridMapV2FromClips, type SongBeatGridMapV2 } from '@shared/songBeatGridMapV2'
import { resolveUsableSongStructure } from '@shared/songStructure'
import { prepareStructureGrid } from '@shared/songStructureEngine/beatGridInput'
import { materializeSections } from '@shared/songStructureEngine/sectionResult'
import { projectStructure, structureIdentity } from '@shared/songStructureEngine/projection'
import { useHorizontalBrowseDetailPhraseOverlay } from './horizontalBrowseDetailPhraseRail'
import { useHorizontalBrowsePhraseTimeline } from './horizontalBrowsePhraseTimeline'
import {
  buildHorizontalBrowseSongSnapshot,
  mergeHorizontalBrowseSongWithSharedGrid
} from './horizontalBrowseShellSongs'

const grid = (delta = 0, secondDelta = delta, bpm = 120) =>
  createSongBeatGridMapV2FromClips(
    [
      { startSec: 0, anchorSec: 0.125 + delta, bpm, downbeatBeatOffset: 0 },
      { startSec: 10.125, anchorSec: 10.125 + secondDelta, bpm: 90, downbeatBeatOffset: 0 }
    ],
    delta ? 'manual' : 'analysis'
  )!

const structure = (map: SongBeatGridMapV2, boundary = 25) =>
  projectStructure(
    materializeSections('high', [1, boundary], 41, [110, 60], [23, 0], [false, false], []),
    prepareStructureGrid({ kind: 'timeline', map, timeBasisOffsetMs: 125 }, 40)!,
    40,
    structureIdentity({ size: 100, mtimeMs: 250 }, map, 125)
  )

const setup = () => {
  const song = ref(buildHorizontalBrowseSongSnapshot('D:/music/second.wav'))
  const preview = ref(grid())
  song.value.timeBasisOffsetMs = 125
  song.value.beatGridMap = preview.value
  song.value.songStructure = structure(preview.value)
  const params = {
    song: () => song.value,
    durationSeconds: () => 40,
    audioEditClips: () => undefined
  }
  const timeline = useHorizontalBrowsePhraseTimeline(params)
  const overlay = useHorizontalBrowseDetailPhraseOverlay({
    ...params,
    previewGrid: () => preview.value,
    viewport: ref({ startSec: 9, durationSec: 8 })
  })
  const publish = (map: SongBeatGridMapV2) => {
    song.value = mergeHorizontalBrowseSongWithSharedGrid(song.value, {
      filePath: song.value.filePath,
      beatGridMap: map
    })
  }
  return { song, preview, timeline, overlay, publish }
}

describe('双轨微调网格时保留段落栏布局', () => {
  it('预览和保存期间只投影段落和 Fill，分析完成后使用新结果', () => {
    const { song, preview, timeline, overlay, publish } = setup()
    const original = timeline.value.sections[0]
    expect(overlay.hasDetailPhrases.value).toBe(true)
    const first = grid(0.005)
    preview.value = first
    expect(overlay.detailPhraseSegments.value[0].endSec).toBeCloseTo(original.endSec + 0.005)
    preview.value = grid(0.015)
    publish(first)
    expect(overlay.hasDetailPhrases.value).toBe(true)
    expect(overlay.detailPhraseSegments.value[0].endSec).toBeCloseTo(original.endSec + 0.015, 6)
    expect(timeline.value.sections[0].endSec).toBeCloseTo(original.endSec + 0.005, 6)
    publish(preview.value)
    expect(overlay.hasDetailPhrases.value).toBe(true)
    expect(timeline.value.sections[0].fillStartSec).toBeCloseTo(original.fillStartSec! + 0.015, 6)
    expect(resolveUsableSongStructure(song.value)).toBeUndefined()
    song.value.songStructure = structure(preview.value, 29)
    expect(timeline.value.sections[0].endSec).toBeGreaterThan(original.endSec + 1)
    expect(overlay.detailPhraseSegments.value[0].endSec).toBe(timeline.value.sections[0].endSec)
  })

  it.each(['otherFile', 'tempo', 'partial', 'timeBasis', 'cleared'] as const)(
    '%s 不能复用旧网格上的段落',
    (change) => {
      const { song, timeline, publish } = setup()
      expect(timeline.value.sections).toHaveLength(2)
      publish(grid(0.005))
      expect(timeline.value.sections).toHaveLength(2)
      if (change === 'otherFile') song.value.filePath = 'D:/music/other.wav'
      if (change === 'tempo') publish(grid(0.005, 0.005, 124))
      if (change === 'partial') publish(grid(0.005, 0.01))
      if (change === 'timeBasis') song.value.timeBasisOffsetMs = 150
      if (change === 'cleared') song.value.songStructure = undefined
      expect(timeline.value.sections).toHaveLength(0)
    }
  )
})
