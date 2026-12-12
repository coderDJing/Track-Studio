// Run: pnpm exec vitest run src/renderer/src/composables/mixtape/timelineHelpers.waveformSources.spec.ts
import { describe, expect, it, vi } from 'vitest'
import { createTimelineHelpersModule } from './timelineHelpers'
import type { MixtapeMixMode, MixtapeTrack } from './types'

const createTrack = (): MixtapeTrack => ({
  id: 'mix-track',
  mixOrder: 1,
  title: 'Track',
  artist: '',
  duration: '4:00',
  filePath: 'E:/Music/library/SetLibrary/__set_custody__/imported-set/track.mp3',
  originPath: 'SetLibrary/MySet',
  originPlaylistUuid: 'origin'
})

const createHelpers = (originType: string | null, mode: MixtapeMixMode = 'eq') => {
  const libraryUtils = {
    getLibraryTreeByUUID: vi.fn(() => (originType ? { type: originType } : null)),
    findDirPathByUuid: vi.fn(() => 'library/SetLibrary/MySet')
  }
  const stemView: { value: 1 | 2 | 4 } = { value: 4 }
  const helpers = createTimelineHelpersModule({
    stemView,
    zoom: { value: 1 },
    renderZoom: { value: 1 },
    tracks: { value: [] },
    mixtapeMixMode: { value: mode },
    t: (key) => key,
    libraryUtils,
    waveformDataMap: new Map(),
    rawWaveformDataMap: new Map(),
    waveformInflight: new Set(),
    rawWaveformInflight: new Set(),
    waveformMinMaxCache: new Map(),
    rawWaveformPyramidMap: new Map(),
    timelineLayoutCache: new Map(),
    timelineLayoutVersion: { value: 0 },
    waveformVersion: { value: 0 },
    overviewWidth: { value: 0 },
    timelineVisualScale: { value: 1 },
    waveformTileCache: new Map(),
    waveformTileCacheIndex: new Map(),
    waveformTileCacheTickRef: { value: 0 },
    waveformTileCacheLimitRef: { value: 100 }
  })
  return { helpers, libraryUtils, stemView }
}

describe('Mixtape waveform cache roots', () => {
  it.each(['setList', 'mixtapeList', null])(
    'lets the main process locate the physical cache for a %s origin',
    (originType) => {
      const { helpers, libraryUtils } = createHelpers(originType)
      const track = createTrack()
      expect(helpers.resolveWaveformListRoot(track)).toBe('')
      expect(helpers.resolveTrackWaveformSources(track)).toEqual([
        { filePath: track.filePath, listRoot: '', laneIndex: 0, laneCount: 1, stemId: 'inst' }
      ])
      expect(libraryUtils.findDirPathByUuid).not.toHaveBeenCalled()
    }
  )

  it('keeps the directory hint for a physical songList origin', () => {
    const { helpers, libraryUtils } = createHelpers('songList')
    libraryUtils.findDirPathByUuid.mockReturnValue('library/FilterLibrary/MySongs')
    const track = createTrack()
    track.filePath = 'E:/Music/library/FilterLibrary/MySongs/track.mp3'
    expect(helpers.resolveTrackWaveformSources(track)[0].listRoot).toBe(
      'library/FilterLibrary/MySongs'
    )
  })

  it('does not invent a cache root when there is no origin', () => {
    const { helpers, libraryUtils } = createHelpers('songList')
    const track = createTrack()
    track.originPlaylistUuid = null
    expect(helpers.resolveWaveformListRoot(track)).toBe('')
    expect(libraryUtils.findDirPathByUuid).not.toHaveBeenCalled()
  })

  it.each([68, 95, 163, 480])('keeps all four stems below the ruler at %i px', (height) => {
    const { helpers } = createHelpers('songList', 'stem')
    const rows = [0, 1, 2, 3].map((i) => helpers.resolveWaveformSubLaneMetrics(height, i, 4))
    expect(rows[0].offset).toBe(34)
    expect(rows.every((row) => row.height >= 8)).toBe(true)
    expect(rows.reduce((sum, row) => sum + row.height, 34)).toBe(height)
  })

  it('also avoids the logical SET directory for stem and raw waveform requests', () => {
    const { helpers, stemView } = createHelpers('setList', 'stem')
    const track = {
      ...createTrack(),
      stemVocalPath: 'E:/Music/stems/vocal.wav',
      stemInstPath: 'E:/Music/stems/inst.wav',
      stemBassPath: 'E:/Music/stems/bass.wav',
      stemDrumsPath: 'E:/Music/stems/drums.wav'
    }
    const sources = helpers.resolveTrackWaveformSources(track)
    expect(sources).toHaveLength(4)
    const order = () => helpers.resolveTrackWaveformSources(track)
    expect(
      order()
        .sort((a, b) => a.laneIndex - b.laneIndex)
        .map((s) => s.stemId)
    ).toEqual(['drums', 'bass', 'inst', 'vocal'])
    stemView.value = 2
    expect(order().map((s) => s.laneIndex)).toEqual([0, 1, 1, 1])
    expect(
      order()
        .filter((s) => !s.skipGrid)
        .map((s) => s.laneIndex)
    ).toEqual([0, 1])
    stemView.value = 1
    expect(order().every((s) => s.laneIndex === 0 && s.laneCount === 1)).toBe(true)
    expect(order().filter((s) => !s.skipGrid)).toHaveLength(1)
    expect(sources.every((source) => source.listRoot === '')).toBe(true)
    expect(helpers.resolveTrackWaveformFilePaths(track)).toEqual(sources.map((s) => s.filePath))
  })
})
