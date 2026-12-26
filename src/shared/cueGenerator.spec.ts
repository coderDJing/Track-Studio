// pnpm exec vitest run src/shared/cueGenerator.spec.ts
import { describe, expect, it } from 'vitest'
import type { ISongInfo } from '../types/globals'
import {
  BUILTIN_CUE_TEMPLATES,
  createCuePosition,
  createCueRule,
  createCueTemplate,
  isCueTemplate,
  type CueAnchor,
  type CuePosition,
  type CueRule
} from './cueTemplates'
import { generateCues, resolveCueDrops } from './cueGenerator'
import { structureAlgorithmVersion, structureFormatVersion } from './songStructureEngine/projection'
import {
  createSongBeatGridMapV2FromClips,
  createSongBeatGridMapV2FromFixedGrid
} from './songBeatGridMapV2'
import type { ResolvedSongStructureSection } from './songStructureTimeline'

const [standard, minimal, longMix, memory] = BUILTIN_CUE_TEMPLATES
const grid = { bpm: 120, firstBeatMs: 0, downbeatBeatOffset: 0 }
function song(overrides: Partial<ISongInfo> = {}): ISongInfo {
  return {
    filePath: 'fixture.wav',
    fileName: 'fixture.wav',
    fileFormat: 'wav',
    cover: null,
    title: undefined,
    artist: undefined,
    album: undefined,
    genre: undefined,
    label: undefined,
    bitrate: undefined,
    container: undefined,
    duration: '05:20',
    ...grid,
    ...overrides
  }
}
function section(
  kind: ResolvedSongStructureSection['kind'],
  startSec: number,
  endSec: number
): ResolvedSongStructureSection {
  return {
    startSec,
    endSec,
    kind,
    name: kind.toUpperCase(),
    key: kind + startSec,
    confidence: 1,
    fillStartSec: null
  }
}
const sections = [
  section('intro', 0, 32),
  section('body', 32, 80),
  section('build', 80, 96),
  section('lift', 96, 128),
  section('drop', 128, 160),
  section('breakdown', 160, 192),
  section('bridge', 192, 208),
  section('groove', 208, 224),
  section('drop', 224, 288),
  section('outro', 288, 320)
]
function rule(anchor: CueAnchor, patch: Partial<CuePosition> = {}): CueRule {
  return { ...createCueRule(), position: { ...createCuePosition(anchor), ...patch } }
}
function hot(...rules: CueRule[]) {
  const template = createCueTemplate('test', 'Test')
  rules.forEach((item, index) => (template.hot[index] = item))
  return template
}

describe('Cue templates', () => {
  it('validates all four builtin templates and creates independent mutable slots', () => {
    expect(BUILTIN_CUE_TEMPLATES).toHaveLength(4)
    expect(BUILTIN_CUE_TEMPLATES.every(isCueTemplate)).toBe(true)
    const custom = createCueTemplate('mine', 'Mine')
    custom.hot[0].position.offset = -32
    expect(custom.hot[1].position.offset).toBe(0)
    expect(custom.hot.every((entry) => !entry.enabled)).toBe(true)
    expect(isCueTemplate(custom)).toBe(true)
  })

  it('rejects malformed stored rules and unbounded repetition for a single Hot slot or alternate', () => {
    const each = rule('drop', { occurrence: 'each' })
    for (const bad of [
      null,
      { ...standard, id: '' },
      { ...minimal, name: '   ' },
      { ...standard, hot: [] },
      { ...standard, hot: Array(8) },
      { ...memory, memory: Array(65).fill(each) },
      hot(each),
      hot({ ...rule('drop'), fallback: each.position }),
      {
        ...memory,
        memory: [
          { ...rule('drop'), fallback: { ...createCuePosition(), fallback: createCuePosition() } }
        ]
      },
      hot(rule('start', { occurrence: 2 })),
      hot(rule('end', { edge: 'end' })),
      hot({ ...rule('build'), loopBeats: 3 }),
      hot({ ...rule('build'), color: 'not-a-color' }),
      hot(rule('drop', { edge: 'end' })),
      hot(rule('start', { offset: Infinity })),
      hot(rule('start', { offset: 1.5 }))
    ])
      expect(isCueTemplate(bad)).toBe(false)
  })
})

describe('Drop projection and immutable section data', () => {
  it('groups contiguous legacy/current labels without renaming or merging the supplied sections', () => {
    const before = structuredClone(sections)
    const result = generateCues({ song: song(), sections, template: standard })
    expect(result.drops).toEqual([96, 224])
    expect(result.hotCues.map((cue) => cue.sec)).toEqual([0, 32, 64, 96, 160, 192, 224, 288])
    expect(result.hotCues[5]).toMatchObject({
      label: 'F',
      comment: 'D2 -16',
      source: 'frkb-template'
    })
    expect(result.hotCues[6]).toMatchObject({ label: 'G', comment: 'Drop 2' })
    expect(result.sections).toEqual(before)
    expect(sections).toEqual(before)
    expect(resolveCueDrops([section('drop', 0, 8), section('lift', 9, 12)])).toEqual([0, 9])
  })

  it('reads the normal validated timeline, rejects stale analysis, never mutates the stored result', () => {
    const beatGridMap = createSongBeatGridMapV2FromFixedGrid(grid)!
    const track = song({
      beatGridMap,
      songStructure: {
        formatVersion: 2,
        source: 'algorithmic',
        algorithmVersion: 32,
        beatGridSignature: beatGridMap.signature,
        durationSec: 320,
        sections: [96, 128, 224].map((startSec) => ({
          kind: 'drop',
          startSec,
          endSec: startSec + 32,
          startDownbeatOrdinal: startSec / 2,
          endDownbeatOrdinal: startSec / 2 + 16,
          confidence: 1,
          energy: 1,
          low: 1,
          high: 1,
          novelty: 1
        }))
      }
    })
    const before = structuredClone(track)
    const projection = generateCues({ song: track, template: standard })
    expect(projection.sections.map((item) => item.name)).toEqual(['DROP 1', 'DROP 2', 'DROP 3'])
    expect(projection.drops).toEqual([96, 224])
    expect(track).toEqual(before)
    const changed = {
      ...track,
      beatGridMap: createSongBeatGridMapV2FromFixedGrid({ ...grid, bpm: 130 })!
    }
    const fresh = generateCues({ song: changed, template: standard })
    expect(fresh.drops).toEqual([])
    expect(fresh.missing).toEqual(['structure'])
  })

  it('supports splitting a Drop by hand, sorting and clearing without restoring automatic anchors', () => {
    const manual = [224, 96, 128, 128.0002, NaN, -3, 321]
    const params = { song: song(), sections, template: minimal }
    const result = generateCues({ ...params, drops: manual })
    expect(result.drops).toEqual([96, 128, 224])
    expect(result.hotCues.map((item) => item.sec)).toEqual([0, 96, 128, 288])
    const cleared = generateCues({ ...params, drops: [] })
    expect(cleared.drops).toEqual([])
    expect(cleared.hotCues.map((item) => item.slot)).toEqual([0, 3])
    expect(cleared.missing).toEqual([])
  })

  it('handles visible names, arbitrary section endpoints, occurrence, and the last independent Drop', () => {
    const template = hot(
      rule('groove', { occurrence: 2 }),
      rule('bridge', { edge: 'end', offset: -1, unit: 'beats' }),
      rule('drop', { occurrence: 'last' }),
      rule('groove', { occurrence: 3 }),
      rule('build', { edge: 'end' })
    )
    const result = generateCues({ song: song(), sections, template })
    expect(result.hotCues.map((item) => item.sec)).toEqual([208, 207.5, 224, 96])
    expect(result.rows[3].reason).toBe('anchor')
    expect(result.hotCues[3].slot).toBe(4)
  })
})

describe('Song beat grid, one alternate, and Loop boundaries', () => {
  it('uses the recorded beat timestamps rather than re-estimating them from global BPM', () => {
    const rekordboxGridEntries = [100, 602, 1103, 1602, 2104].map((timeMs, i) => ({
      timeMs,
      beatNumber: (i % 4) + 1,
      bpm: 120
    }))
    const result = generateCues({
      song: song({ rekordboxGridEntries }),
      template: hot({ ...rule('drop', { unit: 'beats', offset: -2 }), loopBeats: 2 }),
      drops: [2.104]
    })
    expect(result.hotCues[0]).toMatchObject({ sec: 1.103, loopEndSec: 2.104 })
  })

  it('distinguishes a completed omission from a missing structure without reanalyzing it', () => {
    const beatGridMap = createSongBeatGridMapV2FromFixedGrid(grid)!
    const track = song({
      beatGridMap,
      structureAttempt: {
        status: 'omitted',
        reason: 'fixture',
        algorithmVersion: structureAlgorithmVersion,
        formatVersion: structureFormatVersion,
        input: {
          fileSize: 10,
          fileMtimeMs: 1,
          trackTempoHundredths: null,
          timeBasisOffsetMs: 0,
          beatGridSignature: beatGridMap.signature
        }
      }
    })
    const result = generateCues({ song: track, template: standard })
    expect(result.missing).toEqual([])
    expect(result.rows[3].reason).toBe('anchor')
    expect(result.rows[7].usedFallback).toBe(true)
    const shifted = generateCues({ song: { ...track, timeBasisOffsetMs: 80 }, template: standard })
    expect(shifted.missing).toEqual(['structure'])
  })

  it('can use the file start when a downbeat is not available', () => {
    const result = generateCues({
      song: song({ firstBeatMs: undefined }),
      template: hot({ ...rule('downbeat'), fallback: createCuePosition('start') })
    })
    expect(result.rows[0]).toMatchObject({ sec: 0, usedFallback: true })
  })

  it('picks the first real downbeat and walks from the last whole bar for a partial song tail', () => {
    const track = song({ firstBeatMs: 125, downbeatBeatOffset: 2, duration: '05:20.7' })
    const result = generateCues({
      song: track,
      template: standard,
      sections: sections.slice(0, -1)
    })
    expect(result.hotCues[0].sec).toBe(1.125)
    expect(result.rows[7]).toMatchObject({ usedFallback: true, sec: 255.125 })
    expect(result.hotCues.at(-1)?.comment).toBe('End -32')
    const exact = generateCues({
      song: song(),
      sections: sections.slice(0, -1),
      template: standard
    })
    expect(exact.rows[7]).toMatchObject({ usedFallback: true, sec: 256 })
  })

  it('keeps the Loop length in beats when crossing a tempo change and supports fractional loops', () => {
    const beatGridMap = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 8, anchorSec: 8, bpm: 60, downbeatBeatOffset: 0 }
      ],
      'manual'
    )!
    const template = hot(
      { ...rule('drop', { offset: -2 }), loopBeats: 8, naming: 'custom', name: 'Mix In' },
      { ...rule('drop'), loopBeats: 1 / 4 },
      { ...rule('start', { offset: 3, unit: 'beats' }), naming: 'default' }
    )
    const result = generateCues({ song: song({ beatGridMap }), drops: [12], template })
    expect(result.hotCues[0]).toMatchObject({
      sec: 6,
      loopEndSec: 12,
      isLoop: true,
      loopNumerator: 8,
      loopDenominator: 1,
      comment: 'Mix In'
    })
    expect(result.hotCues[1]).toMatchObject({
      sec: 12,
      loopEndSec: 12.25,
      loopNumerator: 1,
      loopDenominator: 4
    })
    expect(result.hotCues[2]).toMatchObject({ sec: 1.5, label: 'C' })
    expect(result.hotCues[2].comment).toBeUndefined()
  })

  it('never clamps before zero or truncates a Loop, and does not cross a previous Drop', () => {
    const template = hot(
      rule('drop', { offset: -32 }),
      rule('drop', { occurrence: 2, offset: -8 }),
      { ...rule('drop', { occurrence: 'last' }), loopBeats: 32 },
      { ...rule('drop', { offset: -32 }), fallback: createCuePosition('start') },
      rule('end')
    )
    const result = generateCues({ song: song(), template, drops: [20, 32, 312] })
    expect(result.rows.map((row) => row.reason)).toEqual([
      'range',
      'crossDrop',
      'loopRange',
      undefined,
      'range'
    ])
    expect(result.hotCues).toHaveLength(1)
    expect(result.rows[3]).toMatchObject({ usedFallback: true, sec: 0 })
    expect(
      generateCues({ song: song(), template: longMix, sections }).hotCues.at(-1)
    ).toMatchObject({ slot: 7, isLoop: true, sec: 256, loopEndSec: 272 })
  })

  it('reports only needed analyses, allows unshifted manual points without a grid', () => {
    const track = song({ firstBeatMs: undefined })
    expect(generateCues({ song: track, template: standard }).missing).toEqual(['grid', 'structure'])
    const manual = generateCues({ song: track, template: hot(rule('drop')), drops: [3.752] })
    expect(manual.missing).toEqual([])
    expect(manual.hotCues[0].sec).toBe(3.752)
    expect(generateCues({ song: song({ duration: '' }), template: minimal }).rows[0].reason).toBe(
      'duration'
    )
  })
})

describe('Selection, protection and target limits', () => {
  it('protects existing slots, loops and same-kind positions. No fallback on conflicts', () => {
    const track = song({
      hotCues: [
        { slot: 0, sec: 17, loopEndSec: 20, isLoop: true, comment: 'keep' },
        { slot: 7, sec: 96 }
      ],
      memoryCues: [{ sec: 96, isLoop: true, loopEndSec: 98, activeLoop: true }]
    })
    const before = structuredClone(track)
    const template = hot(rule('downbeat'), {
      ...rule('drop'),
      fallback: createCuePosition('outro')
    })
    template.memory = [rule('drop'), { ...rule('drop'), loopBeats: 4 }]
    const result = generateCues({ song: track, template, sections })
    expect(result.rows.map((r) => r.reason)).toEqual([
      'occupied',
      'duplicate',
      undefined,
      'duplicate'
    ])
    expect(result.rows.every((r) => !r.usedFallback)).toBe(true)
    expect(result.hotCues).toMatchObject(track.hotCues!)
    expect(result.memoryCues).toHaveLength(2)
    expect(result.memoryCues[0].activeLoop).toBe(true)
    expect(track).toEqual(before)
  })

  it('excludes checked-off targets while keeping row identity across manual Drop insertion', () => {
    const template = hot(rule('drop'), rule('drop'))
    template.memory = [rule('drop', { occurrence: 'each' })]
    const setup = { song: song(), template, sections }
    const first = generateCues(setup)
    const excluded = [first.rows[0].id, first.rows[3].id]
    const next = generateCues({ ...setup, excluded, drops: [96, 128, 224] })
    expect(next.hotCues).toHaveLength(0)
    expect(next.rows[1].reason).toBe('duplicate')
    expect(next.rows[0].hotCue?.sec).toBe(96)
    expect(next.rows.at(-1)).toMatchObject({ status: 'excluded', sec: 224 })
    expect(next.memoryCues.map((item) => item.sec)).toEqual([96, 128])
  })

  it('enforces device limits and keeps every existing point', () => {
    const track = song({
      externalSourceKind: 'usb',
      memoryCues: Array.from({ length: 9 }, (_, i) => ({ sec: i + 1 }))
    })
    const result = generateCues({ song: track, sections, template: memory })
    expect(result.hotCues).toEqual([])
    expect(result.memoryCues).toHaveLength(10)
    expect(result.rows.filter((r) => r.reason === 'capacity')).toHaveLength(8)
    const template = hot({ ...rule('drop'), loopBeats: 4 })
    template.memory = [
      rule('downbeat'),
      rule('drop'),
      { ...rule('drop'), loopBeats: 8 },
      { ...rule('drop'), loopBeats: 8 }
    ]
    const engine = generateCues({
      song: song({ externalLibraryKind: 'engineDj' }),
      sections,
      template
    })
    expect(engine.rows.map((r) => r.reason)).toEqual([
      'unsupported',
      undefined,
      'capacity',
      undefined,
      'duplicate'
    ])
    expect(engine.memoryCues[1]).toMatchObject({ engineCue: { kind: 'saved-loop', slot: 0 } })
    expect(engine.memoryCues[1].activeLoop).toBeUndefined()
  })
})
