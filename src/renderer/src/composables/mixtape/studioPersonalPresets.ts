import { keyRamp } from '@shared/mixtapeKeyChange'
import {
  pairFxSet,
  readStudioFxSet,
  applyPairFxSet,
  type StudioFxSet,
  type StudioFxSetChange
} from '@shared/mixtapeStudioFxSet'
import { hasStudioStemAssets } from './mixtapeStudioStem'
import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import { validAutomation } from '@shared/mixtapeTransitionMove'
import {
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  normalizeMixEnvelopePoints,
  buildMixEnvelopePolylineByControlPoints
} from './gainEnvelope'
import { cloneEnvelope, replaceEnvelopeRange, sliceEnvelope } from './gainEnvelopeEditing'
import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { commitWindowPoints, curveWindows, type CurveWindow } from './transitionCurveWindow'
import { transitionMusicalClock } from './timelineBeatNavigation'
import {
  fitSwap,
  lastSwapBeat,
  studioHandoffStyle,
  swapGaps,
  type SwapTiming
} from './studioHandoffStyle'
import type { PresetBeatClock } from './clubCraftTransitionPresets'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack, MixtapeGainPoint } from './types'
import { studioToneParams, studioStemParams } from './studioTransitionControls'

type Param = (typeof studioToneParams)[number]['id']
type Curves = Record<Param, MixtapeGainPoint[]>
type Stem = (typeof studioStemParams)[number]
type StemCurves = Record<Stem, MixtapeGainPoint[]>
type Pair<T> = [T, T]
type SavedSwap = SwapTiming & { param: Param; beats: number }
export type PersonalPreset = {
  swaps?: SavedSwap[]
  name: string
  sides: Pair<Curves>
  stems?: Pair<StemCurves>
  fx?: StudioFxSet
  bars?: number
}
const toneIds = studioToneParams.map(({ id }) => id)
export function personalLanes(preset: PersonalPreset, index: number) {
  const tone = toneIds.map((param) => ({
    param,
    personal: preset.sides[index][param],
    swap: preset.swaps?.find((s) => s.param === param)
  }))
  const stems = preset.stems?.[index]
  return stems
    ? [...tone, ...studioStemParams.map((param) => ({ param, personal: stems[param] }))]
    : tone
}

// The two gain levels belong to the preset. Rebuild the switch on the target
// musical clock so that stretching the crossfade never stretches its silent beats.
export function projectPersonalCurve(
  lane: { personal: MixtapeGainPoint[]; swap?: SavedSwap },
  window: CurveWindow,
  outgoing: boolean,
  clock?: PresetBeatClock
) {
  const { personal, swap } = lane
  const { start, end, begin, finish } = window
  const sec = (n: number) => Number(n.toFixed(4))
  if (swap && clock) {
    const first = clock.beatAt(begin)
    const beats = clock.beatAt(finish) - first
    const gap = swapGaps.filter((n) => n <= swap.gap && n < lastSwapBeat(beats)).at(-1) ?? 0
    const timing = fitSwap({ ...swap, gap }, swap.beats, beats, true)
    const pivot = (timing.beat >= beats - 0.0002 ? beats / 2 : timing.beat) - (outgoing ? gap : 0)
    const local = (b: number) => sec(start + clock.timeAt(first + b) - begin)
    const before = personal[0].gain,
      after = personal.at(-1)!.gain
    return [
      { sec: start, gain: before },
      { sec: local(Math.max(0, pivot - 0.01)), gain: before },
      { sec: local(pivot), gain: after },
      { sec: end, gain: after }
    ]
  }
  return personal.map((p) => ({ ...p, sec: sec(start + p.sec * (end - start)) }))
}

// Show a lane with actual movement even when the volume stays flat.
export function personalThumbnail(preset: PersonalPreset) {
  const sides = [personalLanes(preset, 0), personalLanes(preset, 1)]
  const i = sides[0].findIndex((_, index) =>
    sides.some((side) => {
      const points = side[index].personal
      return points.some((p) => Math.abs(p.gain - points[0].gain) > 0.00001)
    })
  )
  const effect = preset.fx?.effects[0]
  if (i < 0 && effect) return { effect, range: preset.fx?.ranges[effect] ?? { start: 0, end: 1 } }
  const key = preset.fx?.keyChange
  if (i < 0 && key) {
    const ramp = keyRamp(key, 4 * (preset.bars ?? 8))
    const start = ramp.start * 100,
      end = ramp.end * 100
    const direction = key.mode === 'swap' ? [1, -1] : [Math.sign(key.out), Math.sign(key.into)]
    const to = 30 - direction[0] * 24,
      from = 70 - direction[1] * 24
    return {
      param: 'key',
      paths: [
        `0,30 ${start},30 ${end},${to} 100,${to}`,
        `0,${from} ${start},${from} ${end},70 100,70`
      ]
    }
  }
  const index = Math.max(0, i)
  const { param } = sides[0][index]
  const paths = sides.map((side) =>
    buildMixEnvelopePolylineByControlPoints({
      param,
      points: side[index].personal,
      durationSec: 1,
      normalize: false
    })
  )
  return { param, paths }
}

export const personalPresetPrefix = 'mixtape.studio.personal-curves.v1.'
export function readPersonalPresets() {
  const items: { key: string; preset: PersonalPreset }[] = []
  let failed = false
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(personalPresetPrefix)) continue
      try {
        const preset: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
        if (isPersonalPreset(preset)) items.push({ key, preset })
        else failed = true
      } catch {
        failed = true
      }
    }
  } catch {
    failed = true
  }
  items.sort((a, b) => a.preset.name.localeCompare(b.preset.name) || a.key.localeCompare(b.key))
  return { items, failed }
}

export function isPersonalPreset(value: unknown): value is PersonalPreset {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<PersonalPreset>
  const fx = readStudioFxSet(item.fx)
  function validPair<T extends Param | Stem>(
    pair: Pair<Record<T, MixtapeGainPoint[]>> | undefined,
    ids: readonly T[]
  ) {
    return (
      Array.isArray(pair) &&
      pair.length === 2 &&
      pair.every(
        (side) =>
          side &&
          ids.every((id) => {
            const points = side[id]
            return (
              validAutomation(MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[id], points) &&
              points[0].sec === 0 &&
              points.at(-1)?.sec === 1
            )
          })
      )
    )
  }
  return (
    typeof item.name === 'string' &&
    !!item.name.trim() &&
    (item.bars === undefined ||
      (Number.isSafeInteger(item.bars) && item.bars >= 1 && item.bars <= 32)) &&
    (item.swaps === undefined ||
      (Array.isArray(item.swaps) &&
        item.swaps.length <= toneIds.length &&
        item.swaps.every(
          (s) =>
            s &&
            toneIds.includes(s.param) &&
            swapGaps.includes(s.gap) &&
            Number.isFinite(s.beats) &&
            Number.isFinite(s.beat) &&
            s.beat > s.gap + 0.01 &&
            s.beat < s.beats
        ) &&
        new Set(item.swaps.map((s) => s.param)).size === item.swaps.length)) &&
    (item.fx === undefined || !!fx?.effects.length || !!fx?.keyChange) &&
    (item.stems === undefined || validPair(item.stems, studioStemParams)) &&
    validPair(item.sides, toneIds)
  )
}

export function presetSides(
  row: TransitionDirectoryRow,
  sourceDurationOf: (track: MixtapeTrack) => number
) {
  if (row.items.length !== 2) return []
  const clock = transitionMusicalClock(row.items[0], sourceDurationOf)
  const readSwaps = () => studioHandoffStyle(row, sourceDurationOf)
  return row.items.map(({ track, startSec }) => {
    const snapshot = buildTrackRuntimeTempoSnapshot({
      track,
      sourceDurationSec: sourceDurationOf(track)
    })
    const duration = snapshot.baseDurationSec
    const windows = curveWindows(track, startSec, duration, row, snapshot.timeMapInput.localCuts)
    const repeated = buildMixtapeTrackLoopSections(
      duration,
      track.loopSegments ?? track.loopSegment,
      snapshot.timeMapInput.localCuts
    ).some(
      (section) =>
        section.kind === 'loop-repeat' &&
        windows.some((w) => w.start < section.baseEndSec && w.end > section.baseStartSec)
    )
    return { track, duration, windows, repeated, clock, readSwaps }
  })
}
type Sides = ReturnType<typeof presetSides>

export function capturePersonalPreset(name: string, sides: Sides): PersonalPreset | undefined {
  if (!name.trim() || sides.length !== 2 || sides.some((side) => !side.windows.length)) return
  function capture<T extends Param | Stem>(
    { track, duration, windows }: Sides[number],
    ids: readonly T[]
  ) {
    const curves = {} as Record<T, MixtapeGainPoint[]>
    const begin = windows[0].begin,
      span = windows[windows.length - 1].finish - begin
    for (const id of ids) {
      const base = normalizeMixEnvelopePoints(
        id,
        track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[id]],
        duration
      )
      curves[id] = windows.flatMap((w) =>
        sliceEnvelope(id, base, w.start, w.end).map((point) => ({
          ...point,
          sec: Math.max(
            0,
            Math.min(
              1,
              (w.begin -
                begin +
                ((point.sec - w.start) / (w.end - w.start)) * (w.finish - w.begin)) /
                span
            )
          )
        }))
      )
      curves[id][0].sec = 0
      curves[id][curves[id].length - 1].sec = 1
    }
    return curves
  }
  const [a, b] = sides
  const preset: PersonalPreset = {
    name: name.trim(),
    sides: [capture(a, toneIds), capture(b, toneIds)]
  }
  const model = a.readSwaps()
  if (model?.swaps.length)
    preset.swaps = model.swaps.map(({ param, timing }) => ({
      param,
      ...timing,
      beats: model.beats
    }))
  const fx = pairFxSet(a.track, b.track.id)
  if (fx.effects.length || fx.keyChange) preset.fx = fx
  const stems: Pair<StemCurves> = [capture(a, studioStemParams), capture(b, studioStemParams)]
  if (
    stems.some((side) =>
      studioStemParams.some((param) =>
        side[param].some((point) => Math.abs(point.gain - 1) > 0.000001)
      )
    )
  )
    preset.stems = stems
  return preset
}

export function planPersonalPreset(preset: PersonalPreset, sides: Sides) {
  const changes: AutomationChange[] = []
  if (sides.length !== 2 || sides.some((s) => s.repeated || s.windows.length !== 1)) return changes
  for (const [
    index,
    {
      track,
      duration,
      windows: [w]
    }
  ] of sides.entries()) {
    for (const lane of personalLanes(preset, index)) {
      const id = lane.param
      const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[id]
      const before = cloneEnvelope(track[field] ?? [])
      const base = normalizeMixEnvelopePoints(id, before, duration)
      const inside = projectPersonalCurve(lane, w, index === 0, sides[0].clock)
      const section = sliceEnvelope(id, base, w.start, w.end)
      if (JSON.stringify(section) === JSON.stringify(inside)) continue
      const after =
        'swap' in lane && lane.swap
          ? commitWindowPoints(id, base, w, inside, duration)
          : replaceEnvelopeRange(id, base, w.start, w.end, inside, duration)
      changes.push({ id: track.id, field, before, after })
    }
  }
  return changes
}

export type PersonalTransition = { changes: AutomationChange[]; fx?: StudioFxSetChange }
export function planPersonalTransition(
  preset: PersonalPreset,
  sides: Sides
): PersonalTransition | undefined {
  if (
    sides.length !== 2 ||
    sides.some(
      (s) => s.repeated || s.windows.length !== 1 || (preset.stems && !hasStudioStemAssets(s.track))
    )
  )
    return
  const changes = planPersonalPreset(preset, sides)
  if (!preset.fx) return { changes }
  const outgoing = sides[0].track,
    incomingId = sides[1].track.id
  const before = pairFxSet(outgoing, incomingId)
  const saved = readStudioFxSet(preset.fx)
  if (!saved) return
  const after: StudioFxSet = saved.effects.length
    ? saved
    : { ...before, keyChange: saved.keyChange }
  if (!after.keyChange && before.keyChange) after.keyChange = before.keyChange
  if (JSON.stringify(before) === JSON.stringify(after)) return { changes }
  return { changes, fx: { outgoingId: outgoing.id, incomingId, before, after } }
}
export function personalPreviewTracks(plan: PersonalTransition, sides: Sides) {
  const tracks = new Map(sides.map(({ track }) => [track.id, { ...track }]))
  for (const change of plan.changes) {
    const track = tracks.get(change.id)
    if (track) Object.assign(track, { [change.field]: change.after })
  }
  if (plan.fx) {
    const outgoing = tracks.get(plan.fx.outgoingId)
    if (outgoing) applyPairFxSet(outgoing, plan.fx.incomingId, plan.fx.after)
  }
  return tracks
}

export function planPersonalPresetForAllTransitions(
  preset: PersonalPreset,
  rows: readonly TransitionDirectoryRow[],
  sourceDurationOf: (track: MixtapeTrack) => number,
  isLocked: (row: TransitionDirectoryRow) => boolean
): { changes: AutomationChange[]; appliedCount: number; skippedCount: number } {
  const workingTracks = new Map<string, MixtapeTrack>()
  const merged = new Map<string, AutomationChange>()
  let appliedCount = 0
  let skippedCount = 0

  for (const row of rows) {
    if (row.items.length !== 2 || isLocked(row)) {
      skippedCount += 1
      continue
    }
    const workingRow: TransitionDirectoryRow = {
      ...row,
      items: row.items.map((entry) => ({
        ...entry,
        track: workingTracks.get(entry.track.id) ?? entry.track
      }))
    }
    const sides = presetSides(workingRow, sourceDurationOf)
    if (
      sides.length !== 2 ||
      sides.some(
        (s) =>
          s.repeated || s.windows.length !== 1 || (preset.stems && !hasStudioStemAssets(s.track))
      )
    ) {
      skippedCount += 1
      continue
    }
    const edits = planPersonalPreset(preset, sides)
    appliedCount += 1
    for (const edit of edits) {
      const key = `${edit.id}:${edit.field}`
      const existing = merged.get(key)
      if (existing) {
        existing.after = edit.after
      } else {
        merged.set(key, { ...edit })
      }
      const currentTrack =
        workingTracks.get(edit.id) ??
        workingRow.items.find((entry) => entry.track.id === edit.id)?.track
      if (currentTrack) {
        workingTracks.set(edit.id, {
          ...currentTrack,
          [edit.field]: edit.after.length ? edit.after : undefined
        })
      }
    }
  }

  const changes = [...merged.values()].filter(
    (entry) => JSON.stringify(entry.before) !== JSON.stringify(entry.after)
  )
  return { changes, appliedCount, skippedCount }
}
