// pnpm exec vitest run studioMixPlan
import { initialEffect, applyInitialFx, generatedFx } from '@shared/mixtapeStudioInitialFx'
import { hasStudioSourceTailEdits } from '@shared/mixtapeStudioSourceWindow'
import { starterFxPresets } from './studioFxStarterPresets'
import { planStudioInitialTransitions } from './mixtapeStudioInitialTransitions'
import { mixPreviewRange } from './useStudioMixPreview'
import {
  capturePersonalPreset,
  planPersonalTransition,
  isPersonalPreset,
  presetSides,
  personalPreviewTracks,
  type PersonalPreset
} from './studioPersonalPresets'
import { listTransitionRanges } from './transitionDirectory'
import type { StudioFxSet } from '@shared/mixtapeStudioFxSet'
import { expect, it } from 'vitest'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import type { StudioPhrase } from '@shared/mixtapeStudioPhrases'
import { validAutomation } from '@shared/mixtapeTransitionMove'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import { freeTempoProfile } from './studioFreeTempo'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { studioHarmonize } from './studioHarmonize'
import { harmonicTimelinePlan } from './harmonicTimelinePlan'
import { buildStudioMixPlan } from './studioMixPlan'
import {
  chooseStudioJoin,
  defaultMixSettings,
  mixSource,
  type StudioMixSettings
} from './studioMixPoints'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { planMixtapeStudioPlacement } from './mixtapeStudioPlacement'
import { sampleMixEnvelopeAtSec } from './gainEnvelope'
import type { MixtapeTrack } from './types'

const phrase: StudioPhrase[] = [
  { kind: 'intro', variant: 1, startSec: 0, endSec: 16 },
  { kind: 'intro', variant: 2, startSec: 16, endSec: 32 },
  { kind: 'body', variant: 0, startSec: 32, endSec: 48 },
  { kind: 'build', variant: 1, startSec: 48, endSec: 64 },
  { kind: 'lift', variant: 1, startSec: 64, endSec: 96 },
  { kind: 'bridge', variant: 0, startSec: 96, endSec: 112 },
  { kind: 'drop', variant: 2, startSec: 112, endSec: 128 },
  { kind: 'outro', variant: 1, startSec: 128, endSec: 144 },
  { kind: 'outro', variant: 2, startSec: 144, endSec: 160 }
]
const song = (i: number, options: Partial<MixtapeTrack> = {}): MixtapeTrack => ({
  ...parseSnapshot({ id: String(i), filePath: i + '.wav' }, i, ''),
  startSec: i * 144,
  bpm: 120,
  originalBpm: 120,
  laneIndex: i % 2,
  durationSec: 160,
  studioPhrases: phrase,
  beatGridMap:
    createSongBeatGridMapV2FromFixedGrid({
      bpm: 120,
      firstBeatMs: 0,
      downbeatBeatOffset: 0,
      source: 'manual'
    }) ?? undefined,
  ...options
})
const tempo = {
  bpmEnvelope: [
    { sec: 0, bpm: 120 },
    { sec: 720, bpm: 120 }
  ],
  bpmEnvelopeDurationSec: 720
}
const data = {
  tracks: [song(0), song(1), song(2)],
  tempo,
  resolveSourceDuration: (t: MixtapeTrack) => t.durationSec!,
  settings: defaultMixSettings
}
const plan = (settings: Partial<StudioMixSettings>) =>
  buildStudioMixPlan({ ...data, settings: { ...data.settings, ...settings } })
const fx = {
  ...starterFxPresets.find((p) => p.name === 'starterTail')!,
  source: 'starter' as const
}
const ramp = (a: number, b: number) => [
  { sec: 0, gain: a, bend: 0.6 },
  { sec: 1, gain: b }
]
const personal: PersonalPreset = {
  name: 'Curve test',
  sides: [
    { volume: ramp(1, 0.0001), low: ramp(1, 0.25), mid: ramp(1, 0.42), high: ramp(1, 0.6) },
    { volume: ramp(0.0001, 1), low: ramp(0.1, 1), mid: ramp(0.18, 1), high: ramp(0.63, 1) }
  ]
}
const prepared: Partial<MixtapeTrack> = {
  stemStatus: 'ready',
  stemVocalPath: 'voc.wav',
  stemDrumsPath: 'drums.wav',
  stemBassPath: 'bass.wav',
  stemInstPath: 'inst.wav'
}
const stack: StudioFxSet = {
  effects: ['filter', 'echo', 'mixerEcho'],
  ranges: {
    filter: {
      start: 0,
      end: 0.75,
      curve: [
        { at: 0, amount: -0.6, q: 1.8 },
        { at: 1, amount: 0 }
      ]
    },
    mixerEcho: fx.range
  }
}
function pair(a: MixtapeTrack, b: MixtapeTrack) {
  const row = listTransitionRanges(
    [a, b].map((track, laneIndex) => ({
      track,
      startSec: track.startSec!,
      laneIndex,
      startX: 0,
      width: 0
    })),
    () => 160
  )[0]
  return presetSides(row, () => 160)
}
it('preserves the musical gap and a movable switch in shorter personal and auto-mix joins', () => {
  const a = song(0),
    b = song(1)
  const source = pair(a, b)
  const model = source[0].readSwaps()!
  const edits = model.planSwap('volume', { beat: 20, gap: 2 })!
  model.planSwap('mid', { beat: 16, gap: 4 }, 100, edits)
  for (const c of edits) Object.assign(c.id === a.id ? a : b, { [c.field]: c.after })
  const saved = capturePersonalPreset('Switch', pair(a, b))!
  expect(saved.swaps).toHaveLength(2)
  expect(isPersonalPreset(JSON.parse(JSON.stringify(saved)))).toBe(true)
  expect(isPersonalPreset({ ...saved, swaps: [{ ...saved.swaps![0], gap: 3 }] })).toBe(false)
  const target = pair(song(0), song(1, { startSec: 152 }))
  const preview = personalPreviewTracks(planPersonalTransition(saved, target)!, target)
  const reopened = pair(preview.get('0')!, preview.get('1')!)[0].readSwaps()!
  expect(reopened.swaps.map((s) => s.timing)).toEqual([
    { beat: 10, gap: 2 },
    { beat: 8, gap: 4 }
  ])
  expect(reopened.planSwap('volume', { beat: 10, gap: 2 })).toEqual([])
  const result = plan({ personal: saved, bars: 4 })
  expect(result.valid).toBe(true)
  const [left, right] = result.snapshot.entries
  const outgoing = left.initialAutomation!.volumeEnvelope!.after
  const incoming = right.initialAutomation!.volumeEnvelope!.after
  expect(incoming.find((p) => p.gain === 1)?.sec).toBeCloseTo(5)
  expect(outgoing.find((p) => p.gain === 0.0001)?.sec).toBeCloseTo(
    right.startSec - left.startSec + 4
  )
})
it('saves key-only presets, retains existing FX and protects manual changes on the next auto-mix', () => {
  const keyChange = { mode: 'swap' as const, glide: 4, pivot: 0.75 }
  const saved = capturePersonalPreset(
    'Keys',
    pair(song(0, { studioKeyChanges: { '1': keyChange } }), song(1))
  )!
  expect(saved.fx).toEqual({ effects: [], ranges: {}, keyChange })
  expect(isPersonalPreset(JSON.parse(JSON.stringify(saved)))).toBe(true)
  expect(
    isPersonalPreset({ ...saved, fx: { ...saved.fx, keyChange: { ...keyChange, glide: 3 } } })
  ).toBe(false)
  const a = song(2, { startSec: 0, studioTransitionFx: { '3': ['noise'] } })
  const dest = pair(a, song(3, { startSec: 144 }))
  const preview = personalPreviewTracks(planPersonalTransition(saved, dest)!, dest).get('2')!
  expect(preview.studioKeyChanges).toEqual({ '3': keyChange })
  expect(preview.studioTransitionFx).toEqual({ '3': ['noise'] })
  expect(a.studioKeyChanges).toEqual({})
  const apply = plan({ personal: saved, usePersonalFx: true }).snapshot.entries[0]
  const target = song(0)
  applyInitialFx(target, apply.initialFx!)
  expect(generatedFx(target, '1')).toEqual(saved.fx)
  target.studioKeyChanges!['1'].pivot = 0.5
  expect(generatedFx(target, '1')).toBeUndefined()
  const manual = planPersonalTransition({ ...saved, fx: stack }, pair(target, song(1)))!
  expect(manual.fx?.after.keyChange?.pivot).toBe(0.5)
})

it('keeps the complete effect set and stem bends while adapting duration and changing track IDs', () => {
  const a = song(0, {
    ...prepared,
    studioTransitionFx: { '1': stack.effects },
    studioTransitionFxRanges: { '1': stack.ranges },
    vocalEnvelope: [
      { sec: 0, gain: 1 },
      { sec: 144, gain: 1, bend: 0.45 },
      { sec: 152, gain: 0.35 },
      { sec: 160, gain: 0.1 }
    ]
  })
  const b = song(1, prepared)
  const saved = capturePersonalPreset('Long', pair(a, b))!
  expect(isPersonalPreset(JSON.parse(JSON.stringify(saved)))).toBe(true)
  expect(saved.stems?.[0].vocal).toContainEqual({ sec: 0.5, gain: 0.35 })
  expect(saved.fx).toEqual(stack)
  expect(isPersonalPreset({ ...saved, fx: { effects: ['filter'], ranges: stack.ranges } })).toBe(
    false
  )
  expect(isPersonalPreset({ ...saved, stems: [{}, {}] })).toBe(false)
  const c = song(2, {
    ...prepared,
    startSec: 0,
    studioTransitionFx: { '9': ['gate'], '3': ['noise'] }
  })
  const d = song(3, { startSec: 152 })
  expect(planPersonalTransition(saved, pair(c, d))).toBeUndefined()
  const sides = pair(c, { ...d, ...prepared })
  const plan = planPersonalTransition(saved, sides)!
  expect(plan.fx?.before.effects).toEqual(['noise'])
  const audition = personalPreviewTracks(plan, sides).get('2')!
  expect(audition.studioTransitionFx).toEqual({ '9': ['gate'], '3': stack.effects })
  expect(audition.studioTransitionFxRanges?.['3']).toEqual(stack.ranges)
  expect(audition.vocalEnvelope).toContainEqual({ sec: 156, gain: 0.35 })
  expect(audition.vocalEnvelope).toContainEqual({ sec: 152, gain: 1, bend: 0.45 })
  expect(c.studioTransitionFx?.['3']).toEqual(['noise'])
  expect(c.vocalEnvelope).toBeUndefined()
  expect(planPersonalTransition(personal, sides)?.fx).toBeUndefined()
})
it('applies a bundled preset with its own length only to prepared transitions and preserves edits', () => {
  const stems = {
    vocal: ramp(1, 0.35),
    drums: ramp(1, 0.2),
    bass: ramp(1, 0.1),
    inst: ramp(1, 0.4)
  }
  const preset: PersonalPreset = { ...personal, stems: [stems, stems], fx: stack, bars: 6 }
  const settings = { ...data.settings, personal: preset, useFxLength: true, usePersonalFx: true }
  const tracks = [song(0, prepared), song(1, prepared), song(2)]
  const result = buildStudioMixPlan({ ...data, tracks, settings })
  expect(result.valid).toBe(true)
  expect(result.rows[1].join?.bars).toBe(6)
  expect(result.rows[2].keepReason).toBe('stems')
  const [a, b, c] = result.snapshot.entries
  expect(c.initialAutomation).toBeUndefined()
  expect(b.initialFx).toBeUndefined()
  expect(Object.keys(a.initialAutomation!)).toHaveLength(8)
  expect(a.initialAutomation?.vocalEnvelope?.after.at(-1)?.gain).toBe(0.35)
  expect(a.initialFx?.after).toEqual(stack)
  applyInitialFx(tracks[0], a.initialFx!)
  expect(generatedFx(tracks[0], '1')).toEqual(stack)
  tracks[0].studioTransitionFx!['1'].pop()
  expect(hasStudioSourceTailEdits(tracks[0])).toBe(true)
})
it('handles default effect ranges and lets an explicit choice override saved effects', () => {
  const preset = {
    ...personal,
    fx: { effects: ['echo', 'noise'], ranges: {} }
  } satisfies PersonalPreset
  const a = plan({ personal: preset, usePersonalFx: true }).snapshot.entries[0]
  const item = song(0)
  applyInitialFx(item, a.initialFx!)
  expect(generatedFx(item, '1')).toEqual(preset.fx)
  const dry = plan({ personal: preset, usePersonalFx: false })
  expect(dry.snapshot.entries[0].initialFx).toBeUndefined()
  const single = plan({ personal: preset, usePersonalFx: false, fx })
  expect(single.snapshot.entries[0].initialFx?.after).toEqual(initialEffect(fx))
})
it('fits personal curves, including mid, to both ends of a middle song', () => {
  const result = plan({ personal, fx, bars: 8, useFxLength: true })
  expect(result.valid).toBe(true)
  expect(result.rows[1].join?.bars).toBe(2)
  const [a, b, c] = result.snapshot.entries
  expect(a.initialFx?.after).toEqual(initialEffect(fx))
  expect(b.initialFx?.incomingId).toBe('2')
  expect(c.initialFx).toBeUndefined()
  expect(Object.keys(b.initialAutomation!)).toHaveLength(4)
  const mid = b.initialAutomation!.midEnvelope!.after
  expect(mid[0]).toMatchObject({ sec: 0, gain: 0.18, bend: 0.6 })
  expect(mid.at(-1)).toMatchObject({ sec: 132, gain: 0.42 })
  expect(mid.some((p) => p.sec === 128 && p.bend === 0.6)).toBe(true)
  expect(mixPreviewRange(result, 0)).toEqual({ start: 126, end: 135, trackIds: ['0', '1'] })
  expect(mixPreviewRange(result, 2)).toBeUndefined()
  expect(plan({ fx, bars: 8, useFxLength: false }).rows[1].join?.bars).toBe(8)
  expect(plan({ fx: { ...fx, beats: 2 }, bars: 4, useFxLength: true }).rows[1].join?.bars).toBe(4)
})
it('replaces only generated FX and protects edits, including a manual removal', () => {
  const track = song(0)
  const patch = plan({ fx }).snapshot.entries[0].initialFx!
  applyInitialFx(track, patch)
  expect(hasStudioSourceTailEdits(track)).toBe(false)
  expect(generatedFx(track, '1')).toEqual(initialEffect(fx))
  expect(generatedFx(track, '2')).toBeUndefined()
  const reordered = buildStudioMixPlan({
    ...data,
    tracks: [
      track,
      song(2, { startSec: 144, laneIndex: 1 }),
      song(1, { startSec: 288, laneIndex: 0 })
    ]
  })
  expect(reordered.rows[1].keepReason).toBe('edit')
  expect(reordered.snapshot.entries[0].initialFx).toBeUndefined()
  const run = () => buildStudioMixPlan({ ...data, tracks: [track, song(1), song(2)] })
  expect(run().snapshot.entries[0].initialFx).toEqual({
    ...patch,
    before: patch.after,
    after: null
  })
  track.studioTransitionFxRanges!['1'].mixerEcho!.curve![1].amount = 0.4
  expect(run().rows[1].keepReason).toBe('edit')
  delete track.studioTransitionFx
  delete track.studioTransitionFxRanges
  expect(run().rows[1].keepReason).toBe('edit')
  expect(run().snapshot.entries[0].initialFx).toBeUndefined()
})
it('uses the same effect and all four curves on newly placed songs', () => {
  const tracks = data.tracks.map((track) => ({ ...track, startSec: undefined }))
  const placement = planMixtapeStudioPlacement({
    tracks,
    tempo,
    sourceDurationOf: data.resolveSourceDuration,
    mix: { ...defaultMixSettings, personal, fx, useFxLength: true }
  })
  const result = planStudioInitialTransitions({
    ...placement,
    entries: placement.persistedEntries,
    tempo,
    personal,
    fx,
    sourceDurationOf: data.resolveSourceDuration,
    protectedIds: new Set()
  })
  expect(result.tracks[0].studioSourceWindow?.endSec).toBe(132)
  expect(result.entries[1].initialFx?.after).toEqual(initialEffect(fx))
  expect(result.tracks[1].midEnvelope?.[0].gain).toBe(0.18)
  expect(hasStudioSourceTailEdits(result.tracks[1])).toBe(false)
})
it('uses consecutive intro and outro variants and a maximum of 16 bars', () => {
  const result = plan({})
  expect(result.valid).toBe(true)
  expect(result.rows.map((r) => r.startSec)).toEqual([0, 128, 256])
  expect(result.rows[1].join).toMatchObject({
    bars: 16,
    out: 128,
    into: 0,
    end: 160,
    outLabel: 'OUTRO 1'
  })
  expect(result.durationSec).toBe(416)
  expect(result.snapshot.entries[1].initialAutomation?.lowEnvelope).toBeDefined()
})
it('resolves in and out by position and structure, including a legacy drop and projected lift', () => {
  const pos = plan({ mode: 'position', fromEnd: 3, fromStart: 3, bars: 4 })
  expect(pos.valid).toBe(true)
  expect(pos.rows[1].join).toMatchObject({ out: 112, into: 32, end: 120 })
  expect(pos.rows[2].startSec).toBe(192)
  const structure = plan({ mode: 'structure', mixIn: 'firstDrop', mixOut: 'lastDrop', bars: 8 })
  expect(structure.valid).toBe(true)
  expect(structure.rows.map((r) => r.startSec)).toEqual([0, 112, 160])
  expect(structure.snapshot.entries[1].studioSourceWindow).toEqual({ startSec: 64, endSec: 128 })
  expect(
    plan({ mode: 'structure', mixOut: 'lastBreak', mixIn: 'firstBuild' }).rows[1].join
  ).toMatchObject({ out: 96, into: 48 })
  expect(plan({ mode: 'structure' }).rows[1].join?.into).toBe(32)
})
it('counts skipped head and tail bars separately from the blend and rejects crossing points', () => {
  const result = plan({ mode: 'bars', bars: 4, skipHead: 2, skipTail: 6 })
  expect(result.rows[1].join).toMatchObject({ out: 140, into: 4, end: 148 })
  expect(result.snapshot.entries[1].studioSourceWindow).toEqual({ startSec: 4, endSec: 148 })
  expect(plan({ mode: 'position', fromStart: 9, fromEnd: 7 }).valid).toBe(false)
  expect(plan({ mode: 'bars', skipHead: 1.1 }).valid).toBe(false)
  expect(plan({ mode: 'position', fromEnd: 1, bars: 32 }).valid).toBe(false)
  expect(plan({ mode: 'overlap', bars: 32 }).rows[1].join?.bars).toBe(32)
  expect(plan({ mode: 'bars', skipTail: 100 }).snapshot.entries).toEqual([])
})
it('distinguishes absent analysis, missing intro and absent requested landmarks', () => {
  const a = mixSource(song(0), 160)
  const b = mixSource(song(1, { studioPhrases: [] }), 160)
  expect(chooseStudioJoin(a, b, { ...data.settings, bars: 4 })).toMatchObject({
    basis: 'noData',
    bars: 4,
    out: 152
  })
  expect(chooseStudioJoin(a, { ...a, sections: a.sections.slice(2) }, data.settings)).toMatchObject(
    { basis: 'short', bars: 2, out: 156 }
  )
  expect(plan({ mode: 'position', fromStart: 10 }).rows[1].join?.basis).toBe('missing')
})
it('preserves a tempo glide and measures the overlap in master beats across BPM changes', () => {
  const glide = {
    ...tempo,
    bpmEnvelope: [
      { sec: 0, bpm: 103 },
      { sec: 140, bpm: 128 },
      { sec: 720, bpm: 150 }
    ]
  }
  const result = buildStudioMixPlan({ ...data, tempo: glide })
  expect(result.valid).toBe(true)
  const grid = createMixtapeMasterGrid({ points: glide.bpmEnvelope, fallbackBpm: 120 })
  const [a, b] = result.rows
  expect(
    grid.mapSecToBeats(a.startSec + a.durationSec) - grid.mapSecToBeats(b.startSec)
  ).toBeCloseTo(64, 2)
  expect(result.snapshot.bpmEnvelope).toEqual(glide.bpmEnvelope)
})
it.each(['linear', 'smooth', 'equalPower'] as const)(
  'builds usable %s fades on both sides of a middle song',
  (style) => {
    const result = plan({ style, bars: 4 })
    const automation = result.snapshot.entries[1].initialAutomation!
    const vol = automation.volumeEnvelope!.after
    expect(automation.lowEnvelope).toBeUndefined()
    expect(validAutomation('volumeEnvelope', vol)).toBe(true)
    expect(sampleMixEnvelopeAtSec('volume', vol, 0)).toBeLessThan(0.001)
    expect(sampleMixEnvelopeAtSec('volume', vol, 4)).toBeCloseTo(
      style === 'equalPower' ? Math.SQRT1_2 : 0.5,
      2
    )
    expect(sampleMixEnvelopeAtSec('volume', vol, 24)).toBe(1)
    expect(sampleMixEnvelopeAtSec('volume', vol, 136)).toBeLessThan(0.001)
  }
)
function harmonizeTracks(
  tracks: MixtapeTrack[],
  ids: string[],
  settings = defaultMixSettings,
  sync = true,
  clock = tempo
) {
  const layout = tracks.map((track, i) => ({
    track,
    laneIndex: track.laneIndex ?? i % 2,
    startSec: track.startSec!,
    startX: 0,
    width: 0
  }))
  const order = harmonicTimelinePlan(
    layout,
    2,
    'manual',
    createMixtapeMasterGrid({ points: tempo.bpmEnvelope, fallbackBpm: 120 }),
    () => 160,
    ids
  )
  return studioHarmonize(order, { ...data, tracks, settings, sync, tempo: clock })
}
it.each([120, 154])(
  'maps subsequent source exits after a free tempo head under a %i BPM target',
  (endBpm) => {
    const clock = {
      ...tempo,
      bpmEnvelope: [
        { sec: 0, bpm: 120 },
        { sec: 380, bpm: endBpm }
      ]
    }
    const tracks = [
      song(0),
      song(1, { gridBaseBpm: 144, originalBpm: 144, beatGridMap: undefined }),
      song(2)
    ]
    const ids = tracks.map((t) => t.id)
    const sync = harmonizeTracks(tracks, ids, defaultMixSettings, true, clock)!
    const free = harmonizeTracks(tracks, ids, defaultMixSettings, false, clock)!
    expect(free.mix.rows.map((row) => row.error)).toEqual([null, null, null])
    expect(free.plan?.change.tempoPairs?.after).toHaveLength(2)
    expect(sync.plan?.change.tempoPairs?.after).toEqual([])
    expect(free.mix.rows[2].startSec).toBeLessThan(sync.mix.rows[2].startSec)
    const middle = free.tracks![1]
    const profile = freeTempoProfile({ ...middle })
    expect(profile?.points[0].bpm).toBe(144)
    expect(profile?.ranges).toHaveLength(2)
    expect(freeTempoProfile(sync.tracks![1])).toBeUndefined()
    const rt = buildTrackRuntimeTempoSnapshot({ track: middle, sourceDurationSec: 160 })
    const local = free.mix.rows[2].startSec - middle.startSec!
    expect(rt.timeMap.mapSourceToLocal(free.mix.rows[2].join!.out)).toBeCloseTo(local, 2)
    expect(rt.durationSec).toBeCloseTo(free.mix.rows[1].durationSec, 3)
  }
)
it('keeps locked handoffs, preserves user envelopes, and plans editable transitions after them', () => {
  const tracks = [
    song(0, { positionLockIds: ['pair'] }),
    song(1, { positionLockIds: ['pair'] }),
    song(2),
    song(3)
  ]
  const before = JSON.stringify(tracks)
  const result = harmonizeTracks(tracks, ['0', '1', '3', '2'])
  expect(JSON.stringify(tracks)).toBe(before)
  expect(result?.plan?.change.order?.slice(0, 2).map((r) => r.after.mix)).toEqual([
    undefined,
    undefined
  ])
  expect(result?.mix.rows[3].join?.bars).toBe(16)
  expect(result?.plan?.rows.map((r) => r.at)).toEqual(result?.mix.rows.map((r) => r.startSec))
  const hand = song(1, { volumeEnvelope: [{ sec: 0, gain: 0.4 }] })
  const manual = harmonizeTracks([song(0), hand, song(2)], ['0', '1', '2'])
  expect(manual?.plan?.changed).toBe(false)
  expect(manual?.tracks?.[1].volumeEnvelope).toEqual(hand.volumeEnvelope)
})
it('previews the replacement effect against the new neighbour and keeps its prior partner for undo', () => {
  const tracks = [song(0), song(1), song(2)]
  applyInitialFx(tracks[0], { incomingId: '1', before: null, after: initialEffect(fx)! })
  const result = harmonizeTracks(tracks, ['0', '2', '1'], { ...defaultMixSettings, fx })
  const change = result?.plan?.change.order?.[0]
  expect(change?.before.mix?.fx?.incomingId).toBe('1')
  expect(change?.after.mix?.fx?.incomingId).toBe('2')
  expect(generatedFx(tracks[0], '1')).toEqual(initialEffect(fx))
  expect(generatedFx(result!.tracks![0], '2')).toEqual(initialEffect(fx))
})
it('keeps locked audio and sample sources fixed and protects hand-drawn automation', () => {
  const tracks = [
    song(0, { positionLockIds: ['pair'] }),
    song(1, { positionLockIds: ['pair'] }),
    song(2),
    song(3)
  ]
  const locked = buildStudioMixPlan({ ...data, tracks })
  expect(locked.snapshot.entries.slice(0, 2)).toEqual([
    { itemId: '0', startSec: 0 },
    { itemId: '1', startSec: 144 }
  ])
  expect(locked.rows[3].join?.out).toBe(128)
  expect(buildStudioMixPlan({ ...data, protectedIds: new Set(['1']) }).unchanged).toBe(true)
  const hand = song(1, { volumeEnvelope: [{ sec: 0, gain: 0.6 }] })
  expect(buildStudioMixPlan({ ...data, tracks: [song(0), hand, song(2)] }).unchanged).toBe(true)
})
it('keeps an existing incoming fade when only the other side of a song can change', () => {
  const fade = [
    { sec: 0, gain: 0.06 },
    { sec: 12, gain: 0.62 },
    { sec: 16, gain: 1 },
    { sec: 160, gain: 1 }
  ]
  const b = song(1, {
    volumeEnvelope: fade,
    studioInitialEnvelopeKeys: { volumeEnvelope: JSON.stringify(fade) }
  })
  const result = buildStudioMixPlan({ ...data, tracks: [song(0, { mixOutSec: 160 }), b, song(2)] })
  expect(result.valid).toBe(true)
  const entry = result.snapshot.entries[1]
  expect(entry.startSec).toBe(144)
  const next = entry.initialAutomation!.volumeEnvelope!.after
  expect(sampleMixEnvelopeAtSec('volume', next, 12)).toBeCloseTo(0.62, 3)
  expect(sampleMixEnvelopeAtSec('volume', next, 160)).toBeLessThan(0.001)
  expect(entry.initialAutomation?.lowEnvelope?.after[0].gain).toBe(1)
})
it('keeps a protected exit aligned after moving the preceding in-point', () => {
  const settings = {
    ...defaultMixSettings,
    mode: 'structure' as const,
    mixIn: 'firstBuild' as const
  }
  const c = song(2, { mixOutSec: 145 })
  const result = buildStudioMixPlan({ ...data, settings, tracks: [song(0), song(1), c] })
  expect(result.valid).toBe(true)
  expect(result.rows[2].startSec - result.rows[1].startSec).toBe(144 - 48)
  expect(result.snapshot.entries[2].initialAutomation).toBeUndefined()
})
it('uses the saved structure rules for fresh additions and respects named cue overrides', () => {
  const fresh = data.tracks.slice(0, 2).map((t) => ({ ...t, startSec: undefined }))
  const input = {
    tracks: fresh,
    tempo,
    sourceDurationOf: data.resolveSourceDuration,
    mix: { ...data.settings, mode: 'structure' as const, mixIn: 'firstBuild' as const, bars: 4 }
  }
  const result = planMixtapeStudioPlacement(input)
  expect(result.tracks[1].studioSourceWindow?.startSec).toBe(48)
  expect(result.tracks[0].studioSourceWindow?.endSec).toBe(136)
  const explicit = planMixtapeStudioPlacement({
    ...input,
    tracks: [fresh[0], { ...fresh[1], hotCues: [{ slot: 0, label: 'Mix In', sec: 12 }] }]
  })
  expect(explicit.tracks[1].studioSourceWindow?.startSec).toBe(12)
})
