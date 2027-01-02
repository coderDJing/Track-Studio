// pnpm exec vitest run studioSourceSections
import { expect, it } from 'vitest'
import { normalizeSongStructureAnalysis } from '@shared/songStructure'
import { structureAlgorithmVersion } from '@shared/songStructureEngine/projection'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import { planMixtapeStudioPlacement } from './mixtapeStudioPlacement'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import { studioTrackPhrases } from './studioTrackPhrases'
import { studioSourceSections, finalOutroStart } from './studioSourceSections'
import { createPhraseSnap } from './studioPhraseSnap'
function projected(beatGridSignature: string, offset = 0) {
  const edges = [0, 12, 40, 56, 82, 98, 108, 120]
  const kinds = ['intro', 'body', 'build', 'lift', 'bridge', 'outro', 'outro']
  const sections = kinds.map((kind, i) => {
    const variant = [0, 2, 1, 1, 0, 1, 2][i]
    const startSec = edges[i],
      endSec = edges[i + 1]
    const fill = i === 2 || i === 3
    return {
      kind,
      variant,
      label: variant ? kind + '_' + variant : kind,
      startBeat: startSec * 2 + 1,
      endBeat: endSec * 2 + 1,
      startSec: startSec + offset,
      endSec: endSec + offset,
      fillStartSec: fill ? endSec - 4 + offset : null,
      startDownbeatOrdinal: startSec / 2,
      endDownbeatOrdinal: endSec / 2,
      transitionBeat: fill ? (endSec - 4) * 2 + 1 : 0,
      theme: 1,
      drivingPulse: false,
      rhythmicVariation: false,
      risingTexture: false,
      landmarks: [],
      fill
    }
  })
  return {
    beatGridSignature,
    input: {
      beatGridSignature,
      fileSize: 2880044,
      fileMtimeMs: 1,
      trackTempoHundredths: null,
      timeBasisOffsetMs: offset * 1000
    },
    durationSec: 120 + offset,
    source: 'algorithmic',
    algorithmVersion: structureAlgorithmVersion,
    formatVersion: 3,
    tempoHundredths: 12000,
    mood: 'mid',
    endBeat: 241,
    sections
  }
}
function track(id: string) {
  const raw = projected('sig', 0.12)
  const studioSongStructure = normalizeSongStructureAnalysis(raw)
  expect(studioSongStructure).toBeDefined()
  return {
    ...parseSnapshot({ id, filePath: id + '.wav' }, 0, ''),
    bpm: 120,
    startSec: 0,
    studioSongStructure
  }
}
it('uses the new DJ labels and audio-time boundaries, grouping adjacent outro variants', () => {
  const song = track('a')
  const all = studioSourceSections(song.studioSongStructure)
  expect(all.map((s) => s.label)).toEqual([
    'INTRO',
    'GROOVE',
    'BUILD',
    'DROP',
    'BRIDGE',
    'OUTRO 1',
    'OUTRO 2'
  ])
  expect(all[1]).toMatchObject({ startSec: 12, endSec: 40, role: 'groove', variant: 2 })
  expect(all[3]).toMatchObject({ startSec: 56, endSec: 82, role: 'drop', fillStartSec: 78 })
  expect(finalOutroStart(all)).toBe(98)
})
it('numbers each DJ label independently without changing repeated or skipped variants', () => {
  const kinds = ['intro', 'build', 'lift', 'breakdown', 'build', 'drop', 'lift', 'outro'] as const
  const variants = [2, 1, 1, 0, 3, 1, 1, 2]
  const manual = kinds.map((kind, i) => ({
    kind,
    variant: variants[i],
    startSec: i * 8,
    endSec: (i + 1) * 8
  }))
  const sections = studioSourceSections(undefined, manual)
  expect(sections.map((s) => s.label)).toEqual([
    'INTRO',
    'BUILD 1',
    'DROP 1',
    'BREAKDOWN',
    'BUILD 2',
    'DROP 2',
    'DROP 3',
    'OUTRO'
  ])
  expect(sections.map((s) => s.variant)).toEqual(variants)
  expect(studioSourceSections(undefined, manual.slice(4))[0].label).toBe('BUILD')
})
it('plans the handoff from the first outro variant and shortens it for an early lift', () => {
  const incoming = projected('sig', 0.12)
  Object.assign(incoming.sections[1], { kind: 'lift', label: 'lift_2' })
  const beatGridMap =
    createSongBeatGridMapV2FromFixedGrid({
      bpm: 120,
      firstBeatMs: 250,
      downbeatBeatOffset: 0,
      source: 'manual'
    }) ?? undefined
  const fresh = (id: string) => ({
    ...track(id),
    startSec: undefined,
    beatGridMap,
    firstBeatMs: 250,
    originalBpm: 120
  })
  const { tracks } = planMixtapeStudioPlacement({
    tracks: [
      fresh('a'),
      { ...fresh('b'), studioSongStructure: normalizeSongStructureAnalysis(incoming) }
    ],
    tempo: {
      bpmEnvelope: [
        { sec: 0, bpm: 120 },
        { sec: 240, bpm: 120 }
      ],
      bpmEnvelopeDurationSec: 240
    },
    sourceDurationOf: () => 120
  })
  expect(tracks[1].startSec).toBe(97.75)
  expect(tracks[0].studioSourceWindow).toEqual({ startSec: 0.25, endSec: 106 })
})
it('projects the fill into both loop copies and clips it when the source stops early', () => {
  const song = {
    ...track('a'),
    studioSourceWindow: { startSec: 40, endSec: 56 },
    loopSegment: { startSec: 0, endSec: 16, repeatCount: 1 }
  }
  expect(studioTrackPhrases(song, 120)).toMatchObject([
    { start: 0, end: 16, fillStart: 12 },
    { start: 16, end: 32, fillStart: 28 }
  ])
  expect(studioTrackPhrases({ ...song, mixOutSec: 11 }, 120)[0].fillStart).toBeUndefined()
  expect(
    studioTrackPhrases(
      { ...song, loopSegment: undefined, studioSourceWindow: { startSec: 54, endSec: 56 } },
      120
    )[0].fillStart
  ).toBe(0)
})
it('omits numbers on snap guides for unique sections', () => {
  const snap = createPhraseSnap(
    [track('a'), track('b')],
    [{ id: 'a', startSec: 0, endSec: 120, laneIndex: 0 }],
    'b',
    () => 120
  )!
  expect(snap(55.8, 1, new Set(), 12)?.guide).toEqual({ time: 56, from: 'DROP', to: 'INTRO' })
})
it('translates measured names in early v3 caches before resolving deck roles', () => {
  const raw = projected('sig')
  Object.assign(raw.sections[3], { kind: 'chorus', label: 'chorus_1' })
  const normalized = normalizeSongStructureAnalysis(raw)
  expect(studioSourceSections(normalized)[3]).toMatchObject({ role: 'drop', label: 'DROP' })
})
