import { beforeEach, expect, it, vi } from 'vitest'

const rows = vi.hoisted(() => new Map<string, string>())
vi.mock('./mixtapeProjectTempoDb', () => ({ isMixtapeStudioProject: () => true }))
vi.mock('./libraryDb', () => ({
  isSqliteRow: (value: unknown) => !!value && typeof value === 'object' && !Array.isArray(value),
  getLibraryDb: () => ({
    prepare: () => ({
      get: (_project: string, id: string) =>
        rows.has(id) ? { info_json: rows.get(id), file_path: id + '.wav' } : undefined,
      run: (json: string, _project: string, id: string) => {
        rows.set(id, json)
        return { changes: 1 }
      }
    }),
    transaction: (fn: () => boolean) => fn
  })
}))
import {
  setStudioTransitionEffects,
  setStudioKeyChange,
  setStudioTrackBlocks,
  setStudioTrackSplits,
  setStudioPhrases,
  setStudioVst
} from './mixtapeStudioTransitionFxDb'

it('stores reversible per-pass split points without touching audio edits or a replaced source', () => {
  const original = JSON.parse(rows.get('A')!)
  const point = { pass: 0, sourceSec: 5 }
  const request = {
    playlistId: 'studio',
    trackId: 'A',
    filePath: 'A.wav',
    before: [],
    after: [point, { ...point, pass: 1 }]
  }
  expect(setStudioTrackSplits({ ...request, filePath: 'B.wav' })).toBe(false)
  for (const after of [
    [point, point],
    [{ ...point, pass: -1 }],
    [{ ...point, sourceSec: 0 }],
    [{ ...point, sourceSec: NaN }],
    [{ ...point, extra: true }],
    null
  ])
    expect(setStudioTrackSplits({ ...request, after })).toBe(false)
  expect(setStudioTrackSplits(request)).toBe(true)
  expect(setStudioTrackSplits(request)).toBe(false)
  expect(JSON.parse(rows.get('A')!)).toEqual({ ...original, studioSplitPoints: request.after })
  expect(setStudioTrackSplits({ ...request, before: request.after, after: [] })).toBe(true)
  expect(JSON.parse(rows.get('A')!)).toEqual(original)
})

it('keeps an empty phrase list distinct from automatic analysis and rejects stale sources', () => {
  const phrase = { kind: 'lift', variant: 1, startSec: 16, endSec: 64, fillStartSec: 60 }
  const request = {
    playlistId: 'studio',
    trackId: 'A',
    filePath: 'A.wav',
    before: null,
    after: [phrase]
  }
  const original = rows.get('A')
  expect(setStudioPhrases({ ...request, filePath: 'other.wav' })).toBe(false)
  for (const after of [
    [phrase, phrase],
    [{ ...phrase, fillStartSec: 64 }],
    [{ ...phrase, variant: 1.5 }],
    [{ ...phrase, kind: 'other' }],
    [{ ...phrase, executable: 'bad' }],
    [{ ...phrase, startSec: -1 }]
  ])
    expect(setStudioPhrases({ ...request, after })).toBe(false)
  expect(rows.get('A')).toBe(original)
  const alternate = { ...request, filePath: 'a.wav' }
  expect(setStudioPhrases(alternate)).toBe(process.platform === 'win32')
  if (process.platform !== 'win32') expect(setStudioPhrases(request)).toBe(true)
  expect(setStudioPhrases(request)).toBe(false)
  expect(setStudioPhrases({ ...request, before: [phrase], after: [] })).toBe(true)
  expect(JSON.parse(rows.get('A')!).studioPhrases).toEqual([])
  expect(setStudioPhrases({ ...request, before: [], after: null })).toBe(true)
  expect(rows.get('A')).toBe(original)
})

it('saves VST3 slots independently and rejects stale edits or executable paths', () => {
  const slot = {
    id: 'gain',
    uid: '6E33225254224A00AA69301AF318797D',
    name: 'Gain',
    bypass: false,
    mix: 1,
    lanes: [
      {
        id: 0,
        points: [
          [0, 0.25],
          [2, 0.5]
        ]
      }
    ]
  }
  const request = { playlistId: 'studio', trackId: 'A', before: [], after: [slot] }
  const original = rows.get('A')
  for (const after of [
    [slot, slot],
    [{ ...slot, file: 'gain.vst3' }],
    [{ ...slot, uid: 'gain.vst3' }],
    [
      {
        ...slot,
        lanes: [
          {
            id: 0,
            points: [
              [2, 1],
              [1, 0]
            ]
          }
        ]
      }
    ]
  ]) {
    expect(setStudioVst({ ...request, after })).toBe(false)
  }
  expect(rows.get('A')).toEqual(original)
  expect(setStudioVst(request)).toBe(true)
  expect(setStudioVst(request)).toBe(false)
  expect(JSON.parse(rows.get('A')!)).toMatchObject({
    studioVst: [slot],
    studioTransitionFx: { B: ['filter'] }
  })
  expect(setStudioVst({ ...request, before: [slot], after: [] })).toBe(true)
  expect(rows.get('A')).toEqual(original)
})

it('persists independent blocks, rejects invalid or stale edits and keeps the transition', () => {
  const block = { id: 'one', startBeat: 8, endBeat: 16, effect: 'pump' }
  const request = { playlistId: 'studio', trackId: 'A', before: [], after: [block] }
  expect(setStudioTrackBlocks({ ...request, after: [block, block] })).toBe(false)
  expect(setStudioTrackBlocks({ ...request, after: [{ ...block, mix: -1 }] })).toBe(false)
  expect(setStudioTrackBlocks({ ...request, after: [{ ...block, startBeat: 20 }] })).toBe(false)
  expect(setStudioTrackBlocks(request)).toBe(true)
  expect(setStudioTrackBlocks(request)).toBe(false)
  expect(JSON.parse(rows.get('A')!)).toMatchObject({
    studioTransitionFx: { B: ['filter'] },
    studioTrackBlocks: [block]
  })
  expect(setStudioTrackBlocks({ ...request, before: [block], after: [] })).toBe(true)
  expect(JSON.parse(rows.get('A')!)).not.toHaveProperty('studioTrackBlocks')
})

const edit = {
  playlistId: 'studio',
  outgoingId: 'A',
  incomingId: 'B',
  before: ['filter'],
  after: ['filter']
}
beforeEach(() => {
  rows.clear()
  rows.set(
    'A',
    JSON.stringify({
      studioTransitionFx: { B: ['filter'], C: ['pump'] },
      volumeEnvelope: [{ sec: 0, gain: 1 }]
    })
  )
  rows.set('B', '{}')
})
it('keeps key changes independent of recorded FX, rejects stale edits and validates both decks', () => {
  const before = rows.get('A')
  const after = { mode: 'manual' as const, glide: 2, pivot: 0.25, out: 2, into: -1 }
  const request = { playlistId: 'studio', outgoingId: 'A', incomingId: 'B', before: null, after }
  expect(setStudioKeyChange({ ...request, incomingId: 'C' })).toBe(false)
  expect(setStudioKeyChange({ ...request, incomingId: 'A' })).toBe(false)
  for (const invalid of [
    { out: 7 },
    { into: -0.5 },
    { glide: 3 },
    { pivot: 1.1 },
    { pivot: NaN },
    { extra: true }
  ]) {
    expect(setStudioKeyChange({ ...request, after: { ...after, ...invalid } })).toBe(false)
  }
  expect(rows.get('A')).toBe(before)
  expect(setStudioKeyChange(request)).toBe(true)
  expect(setStudioKeyChange(request)).toBe(false)
  expect(JSON.parse(rows.get('A')!)).toEqual({
    ...JSON.parse(before!),
    studioKeyChanges: { B: after }
  })
  expect(setStudioKeyChange({ ...request, before: after, after: null })).toBe(true)
  expect(rows.get('A')).toBe(before)
})

it('writes preset keys and effects in the same transaction and rejects a stale key', () => {
  const before = rows.get('A')
  const afterKey = { mode: 'swap', glide: 1, pivot: 0.25 }
  const change = {
    ...edit,
    beforeKey: null,
    afterKey,
    before: ['filter'],
    after: ['pump'],
    beforeRanges: {},
    afterRanges: {}
  }
  expect(setStudioTransitionEffects({ ...change, beforeKey: afterKey })).toBe(false)
  expect(rows.get('A')).toBe(before)
  expect(setStudioTransitionEffects(change)).toBe(true)
  expect(JSON.parse(rows.get('A')!)).toMatchObject({
    studioKeyChanges: { B: afterKey },
    studioTransitionFx: { B: ['pump'], C: ['pump'] }
  })
  expect(
    setStudioTransitionEffects({
      ...change,
      before: change.after,
      after: change.before,
      beforeKey: afterKey,
      afterKey: null
    })
  ).toBe(true)
  expect(JSON.parse(rows.get('A')!).studioKeyChanges).toBeUndefined()
})

it('opens a legacy full-length effect, rejects stale or invalid bounds, and undoes the edit', () => {
  const range = { filter: { start: 0.25, end: 0.75 } }
  expect(setStudioTransitionEffects({ ...edit, beforeRanges: {}, afterRanges: range })).toBe(true)
  const saved = rows.get('A')!
  expect(setStudioTransitionEffects({ ...edit, beforeRanges: {}, afterRanges: {} })).toBe(false)
  expect(
    setStudioTransitionEffects({
      ...edit,
      beforeRanges: range,
      afterRanges: { filter: { start: 1, end: 0 } }
    })
  ).toBe(false)
  expect(rows.get('A')).toBe(saved)
  expect(setStudioTransitionEffects({ ...edit, beforeRanges: range, afterRanges: {} })).toBe(true)
  expect(JSON.parse(rows.get('A')!)).toMatchObject({
    studioTransitionFxRanges: {},
    studioTransitionFx: { B: ['filter'], C: ['pump'] },
    volumeEnvelope: [{ sec: 0, gain: 1 }]
  })
})
it('persists a shaped full-size effect, rejects an invalid point order and restores the original', () => {
  const filter = {
    start: 0,
    end: 1,
    mix: 0.7,
    curve: [
      { at: 0, amount: 0 },
      { at: 0.25, amount: 0.8 },
      { at: 1, amount: 1 }
    ]
  }
  expect(setStudioTransitionEffects({ ...edit, beforeRanges: {}, afterRanges: { filter } })).toBe(
    true
  )
  expect(JSON.parse(rows.get('A')!).studioTransitionFxRanges.B.filter).toEqual(filter)
  expect(
    setStudioTransitionEffects({
      ...edit,
      beforeRanges: { filter },
      afterRanges: { filter: { ...filter, curve: [...filter.curve].reverse() } }
    })
  ).toBe(false)
  expect(setStudioTransitionEffects({ ...edit, beforeRanges: { filter }, afterRanges: {} })).toBe(
    true
  )
  expect(JSON.parse(rows.get('A')!).studioTransitionFxRanges).toEqual({})
})
it('preserves other active ranges when a legacy caller toggles an effect', () => {
  const range = { filter: { start: 0.25, end: 0.5 } }
  setStudioTransitionEffects({ ...edit, beforeRanges: {}, afterRanges: range })
  expect(setStudioTransitionEffects({ ...edit, after: ['filter', 'echo'] })).toBe(true)
  expect(JSON.parse(rows.get('A')!).studioTransitionFxRanges.B).toEqual(range)
  expect(setStudioTransitionEffects({ ...edit, before: ['filter', 'echo'], after: ['echo'] })).toBe(
    true
  )
  expect(JSON.parse(rows.get('A')!).studioTransitionFxRanges).toEqual({})
})
