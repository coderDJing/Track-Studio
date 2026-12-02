import { describe, expect, it } from 'vitest'
import type { ISongInfo } from '../../types/globals'
import { createSongBeatGridMapV2FromFixedGrid } from '../../shared/songBeatGridMapV2'
import {
  CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
  CURRENT_SONG_ENERGY_MODEL
} from '../../shared/songEnergy'
import { prepareFullMetadataCacheInfo, preserveCachedGridAnalysisFields } from './scanSongs'
import { needsMetadataRetry } from './songMetadataRetry'

const createGrid = () => {
  const grid = createSongBeatGridMapV2FromFixedGrid({
    bpm: 134,
    firstBeatMs: 426.807,
    downbeatBeatOffset: 0,
    source: 'analysis'
  })
  if (!grid) throw new Error('grid fixture creation failed')
  return grid
}

const createSong = (): ISongInfo => ({
  filePath: 'D:/music/dhea.mp3',
  fileName: 'dhea.mp3',
  fileFormat: 'MP3',
  cover: null,
  title: 'DHEA',
  artist: undefined,
  album: undefined,
  duration: '06:00',
  comment: '',
  genre: undefined,
  label: undefined,
  bitrate: undefined,
  container: undefined
})

describe('preserveCachedGridAnalysisFields', () => {
  it('keeps grid time basis and algorithm version when an analysis-only song is scanned', () => {
    const target = createSong()
    const cached: ISongInfo = {
      ...createSong(),
      analysisOnly: true,
      beatGridMap: createGrid(),
      timeBasisOffsetMs: 25.057,
      timeBasisOffsetAlgorithmVersion: 1,
      beatGridAlgorithmVersion: 9
    }

    preserveCachedGridAnalysisFields(target, cached)

    expect(target.beatGridMap).toEqual(cached.beatGridMap)
    expect(target.timeBasisOffsetMs).toBe(25.057)
    expect(target.timeBasisOffsetAlgorithmVersion).toBe(1)
    expect(target.beatGridAlgorithmVersion).toBe(9)
  })

  it('does not replace a fresh grid time basis with an older cached value', () => {
    const target: ISongInfo = {
      ...createSong(),
      beatGridMap: createGrid(),
      timeBasisOffsetMs: 0,
      beatGridAlgorithmVersion: 10
    }
    const cached: ISongInfo = {
      ...createSong(),
      beatGridMap: createGrid(),
      timeBasisOffsetMs: 25.057,
      beatGridAlgorithmVersion: 9
    }

    preserveCachedGridAnalysisFields(target, cached)

    expect(target.timeBasisOffsetMs).toBe(0)
    expect(target.beatGridAlgorithmVersion).toBe(10)
  })

  it('does not attach a cached offset version to a different target offset', () => {
    const target: ISongInfo = {
      ...createSong(),
      beatGridMap: createGrid(),
      timeBasisOffsetMs: 0
    }
    const cached: ISongInfo = {
      ...createSong(),
      beatGridMap: createGrid(),
      timeBasisOffsetMs: 25.057,
      timeBasisOffsetAlgorithmVersion: 1
    }

    preserveCachedGridAnalysisFields(target, cached)

    expect(target.timeBasisOffsetMs).toBe(0)
    expect(target.timeBasisOffsetAlgorithmVersion).toBeUndefined()
  })
})

describe('prepareFullMetadataCacheInfo', () => {
  it('keeps the newer groove calculation on the same energy source grid', () => {
    const song: ISongInfo = {
      ...createSong(),
      energyScore: 60,
      energyAlgorithmVersion: CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
      energySourceGridSignature: 'A',
      energyAnalysis: {
        version: CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
        model: CURRENT_SONG_ENERGY_MODEL,
        sustainedScore: 60,
        averageScore: 60,
        medianScore: 60,
        peakScore: 65,
        rangeScore: 8,
        confidence: 80,
        patchCount: 14,
        grooveScore: 29,
        grooveAlgorithmVersion: 1
      }
    }
    const refreshed = {
      ...song,
      energyAnalysis: { ...song.energyAnalysis!, grooveScore: 46, grooveAlgorithmVersion: 2 }
    }
    expect(prepareFullMetadataCacheInfo(song, refreshed, true).energyAnalysis).toEqual(
      refreshed.energyAnalysis
    )
    expect(prepareFullMetadataCacheInfo(refreshed, song, true).energyAnalysis).toEqual(
      refreshed.energyAnalysis
    )
    expect(
      prepareFullMetadataCacheInfo(song, { ...refreshed, energySourceGridSignature: 'B' }, true)
        .energyAnalysis
    ).toEqual(song.energyAnalysis)
  })
  it('turns an analysis-only cache entry into a regular cache hit after metadata parsing', () => {
    const cached: ISongInfo = {
      ...createSong(),
      analysisOnly: true,
      key: '8A',
      beatGridMap: createGrid(),
      energyScore: 74,
      energyAlgorithmVersion: 1
    }

    const result = prepareFullMetadataCacheInfo(createSong(), cached, true)

    expect(result.analysisOnly).toBe(false)
    expect(result.key).toBe('8A')
    expect(result.beatGridMap).toEqual(cached.beatGridMap)
    expect(result.energyScore).toBe(74)
  })

  it('keeps a failed metadata read eligible for retry and preserves analysis', () => {
    const failed = { ...createSong(), duration: '', analysisOnly: true }
    const result = prepareFullMetadataCacheInfo(failed, { ...createSong(), energyScore: 74 }, true)
    expect(result.analysisOnly).toBe(true)
    expect(result.energyScore).toBe(74)
    expect(needsMetadataRetry(result)).toBe(true)
  })

  it('detects the legacy MP3 placeholder without retrying normal or unsupported records', () => {
    const placeholder = { ...createSong(), title: 'dhea.mp3', duration: '', bitrate: undefined }
    expect(needsMetadataRetry(placeholder)).toBe(true)
    expect(needsMetadataRetry(createSong())).toBe(false)
    expect(needsMetadataRetry({ ...placeholder, filePath: 'D:/music/dhea.ac3' })).toBe(false)
    expect(needsMetadataRetry({ ...placeholder, artist: 'Artist' })).toBe(false)
  })
})
