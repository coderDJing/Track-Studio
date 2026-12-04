import { measureBarBands } from '../../shared/mixtapePhraseBands'
import { expect, it, vi } from 'vitest'
import { findLibraryBackings } from './mixtapeLibraryMatch'
import type { LibraryMatchRequest } from '../../shared/mixtapeLibraryMatch'
import { indexPlacementFit } from './mixtapeIndexedPlacement'

const { analyze } = vi.hoisted(() => ({ analyze: vi.fn() }))
vi.mock('./mixtapeLibraryPhraseIndex', () => ({
  loadLibraryPhraseIndex: analyze,
  savedPhraseIndexNames: async () => new Set(),
  phraseIndexName: (file: string) => file
}))
vi.mock('../libraryDb', () => ({ getLibraryDb: () => ({ prepare: () => ({ all: () => [] }) }) }))
vi.mock('./cacheMaintenance', () => ({ findSongListRoot: async () => '' }))
vi.mock('../libraryCacheDb', () => ({
  loadExternalAnalysisCacheEntryByFilePath: async () => undefined
}))

const tone = (note: number) => Float64Array.from({ length: 12 }, (_, i) => Number(i === note))
const phrase = { starts: [0, 2, 4, 6], chroma: Array.from({ length: 4 }, () => tone(9)) }
function features(note: number) {
  return {
    seconds: 48,
    levels: new Float32Array(384).fill(0.05),
    bars: Array.from({ length: 24 }, (_, i) => ({
      start: 2 * i,
      end: 2 * i + 2,
      backing: tone(note),
      vocal: tone(note)
    }))
  }
}

it('hears a matching passage before cutting the library to twenty tracks', async () => {
  const candidates = Array.from({ length: 24 }, (_, i) => ({
    filePath: '/lib/' + i + '.wav',
    info: {
      title: String(i),
      key: i === 23 ? '1A' : '7B',
      bpm: 120,
      durationSec: 48,
      stemStatus: 'ready',
      stemVocalPath: '/v',
      stemInstPath: '/i',
      stemBassPath: '/b',
      stemDrumsPath: '/d'
    }
  }))
  const target = candidates[23].filePath
  analyze.mockImplementation(async (file: string) => {
    const index = features(8)
    if (file === target) for (const bar of index.bars.slice(8, 12)) bar.backing = tone(9)
    return index
  })
  const req: LibraryMatchRequest = {
    candidates,
    filePath: '/lib/source.wav',
    key: '7B',
    bpm: 120,
    duration: 8,
    limits: { pitch: 0, percent: 6 }
  }
  expect((await findLibraryBackings(req)).some((row) => row.filePath === target)).toBe(false)
  const result = await findLibraryBackings({ ...req, phrase })
  expect(analyze).toHaveBeenCalledTimes(24)
  expect(result).toHaveLength(20)
  expect(result[0]).toMatchObject({ filePath: target, start: 16, indexedFit: 1 })
})
it('rejects bleed-only vocals with the right pitch and still recognizes the backing', () => {
  const index = features(9)
  const placement = { start: 0, bar: 1, label: '' }
  index.levels.fill(0)
  expect(indexPlacementFit(index, phrase, placement, 8, true, 0)).toBe(0)
  expect(indexPlacementFit(index, phrase, placement, 8, false, 0)).toBe(1)
  index.levels.fill(0.05)
  expect(indexPlacementFit(index, phrase, placement, 8, true, 0)).toBe(1)
})

it('compares time-aligned stereo windows in either direction before choosing a shortlist', () => {
  const signal = (left: number, right: number, hz = 440) => {
    const wave = (amp: number) =>
      Float32Array.from({ length: 16000 }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / 8000))
    return { samples: wave(left), right: wave(right), rate: 8000 }
  }
  const sung = signal(0.2, 0)
  const localVoice = measureBarBands(sung, undefined, undefined, 0, 2)
  const compare = (
    band: Float32Array,
    local: Float32Array,
    vocal = false,
    start = 0,
    speed = 1
  ) => {
    const index = features(9)
    const bars = index.bars.map((bar) => ({ ...bar, bands: band }))
    return indexPlacementFit(
      { ...index, bars },
      { ...phrase, bands: phrase.starts.map(() => local) },
      { bar: 1, start, label: '', speed },
      8,
      vocal,
      0
    )
  }
  const crowded = measureBarBands(undefined, signal(0.8, 0), undefined, 0, 2)
  const otherSide = measureBarBands(undefined, signal(0, 0.8), undefined, 0, 2)
  const quiet = measureBarBands(undefined, signal(0.08, 0), undefined, 0, 2)
  expect(compare(crowded, localVoice)).toBeCloseTo(0.82)
  expect(compare(otherSide, localVoice)).toBeCloseTo(1)
  expect(compare(quiet, localVoice)).toBeCloseTo(1)
  expect(compare(localVoice, crowded, true)).toBeCloseTo(0.82)
  expect(compare(localVoice, otherSide, true)).toBeCloseTo(1)
  // Correctly straddle a grid bar boundary when only half of the bar has a loud melody.
  const half = crowded.slice()
  half.fill(0, half.length / 2)
  expect(compare(half, localVoice, false, 1)).toBeCloseTo(0.91)
  expect(compare(half, localVoice, false, 0, 2)).toBeCloseTo(0.91)
  const leak = signal(0.08, 0)
  const withResidual = measureBarBands(undefined, leak, leak, 0, 2)
  expect(compare(withResidual, localVoice)).toBeCloseTo(0.96)
  expect(compare(localVoice, withResidual, true)).toBeCloseTo(0.96)
})

it('compares source phrases with their own tempo and duration in a single library pass', async () => {
  const candidates = ['first', 'second', 'twice'].map((title) => ({
    filePath: '/lib/' + title + '.wav',
    info: {
      bpm: title === 'twice' ? 150 : 120,
      title,
      durationSec: 48,
      stemStatus: 'ready',
      stemVocalPath: '/v',
      stemInstPath: '/i',
      stemBassPath: '/b',
      stemDrumsPath: '/d'
    }
  }))
  analyze.mockClear()
  analyze.mockImplementation(async (file: string) =>
    features(file === candidates[0].filePath ? 9 : 8)
  )
  const other = { starts: [0, 2], chroma: [tone(8), tone(8)] }
  const result = await findLibraryBackings({
    candidates,
    bpm: 120,
    duration: 8,
    filePath: '/source',
    key: '7B',
    limits: { pitch: 0, percent: 6 },
    phrase,
    alternatives: [
      { bpm: 120, duration: 4, phrase: other },
      { bpm: 150, duration: 4, phrase: other }
    ]
  })
  expect(analyze).toHaveBeenCalledTimes(3)
  expect(result.find((row) => row.title === 'first')?.sourceChoice).toBe(0)
  expect(result.find((row) => row.title === 'second')?.sourceChoice).toBe(1)
  const fast = result.find((row) => row.title === 'twice')
  expect(fast?.sourceChoice).toBe(2)
  expect(fast?.placements?.every((p) => p.sourceChoice === 2)).toBe(true)
  expect(
    new Set(result.find((row) => row.title === 'second')?.placements?.map((p) => p.sourceChoice))
  ).toEqual(new Set([0, 1]))
})
