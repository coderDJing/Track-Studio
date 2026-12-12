import { hasStudioStemAutomation } from './mixtapeStudioStem'
import { hasStemRangeEdits } from '@shared/mixtapeVocalOnly'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { masterClock, transitionMusicalClock } from './timelineBeatNavigation'
import { curveWindows } from './transitionCurveWindow'
import { boundaryGain, sliceEnvelope } from './gainEnvelopeEditing'
import {
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  normalizeMixEnvelopePoints,
  sampleMixEnvelopeAtSec
} from './gainEnvelope'
import {
  fadePoints,
  projectOverlapWindow,
  replaceOverlapLane,
  type QuickLane
} from './transitionLengthFade'
import { clubCraftMixPresetLanes, projectClubCraftCurve } from './clubCraftTransitionPresets'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack, MixtapeGainPoint, MixtapeProjectBpmEnvelopeSnapshot } from './types'
import type { AutomationChange } from '@shared/mixtapeTransitionMove'

export const quickStyles = [
  'equalPower',
  'bassSwap',
  'highToLow',
  'lowToHigh',
  'linear',
  'smooth'
] as const
export const strengths = [25, 50, 75, 100] as const
export type QuickStyle = (typeof quickStyles)[number]
export type Strength = (typeof strengths)[number]
export type BandFade = 'fadeIn' | 'fadeOut' | 'crossfade'
export const swapGaps = [0, 1, 2, 4] as const
export type SwapTiming = { beat: number; gap: (typeof swapGaps)[number] }
export type LaneSwap = { param: QuickLane; timing: SwapTiming; strength: Strength }

// Persisted boundaries round to 0.1 ms, so a nominal 48 beats can read as 48.00009.
export const lastSwapBeat = (beats: number) => Math.ceil(beats - 0.002) - 1
export function withSwapGap(beat: number, gap: SwapTiming['gap']): SwapTiming {
  return { beat: beat <= gap + 0.01 ? gap + 1 : beat, gap }
}
function validTiming(timing: SwapTiming, beats: number) {
  return (
    Number.isFinite(timing.beat) && timing.beat - timing.gap > 0.01 && timing.beat < beats - 0.002
  )
}
export function fitSwap(timing: SwapTiming, from: number, to: number, scale: boolean): SwapTiming {
  const { beat, gap } = timing
  const pivot =
    Math.abs(beat - from / 2) < 0.002 ? to / 2 : scale ? Math.round((beat * to) / from) : beat
  return withSwapGap(pivot >= to - 0.002 ? lastSwapBeat(to) : pivot, gap)
}
const lanes: QuickLane[] = ['volume', 'low', 'mid', 'high']

// Read the audible windows, so handwritten curves, older projects and undo all describe themselves.
export function studioHandoffStyle(
  row: Pick<TransitionDirectoryRow, 'items' | 'start' | 'end'>,
  durationOf: (track: MixtapeTrack) => number,
  previewClock?: MixtapeProjectBpmEnvelopeSnapshot
) {
  if (row.items.length !== 2) return
  const beatClock =
    (previewClock && masterClock(0, previewClock.bpmEnvelope)) ||
    transitionMusicalClock(row.items[0], durationOf)
  const sides = row.items.map((item, i) => {
    const track =
      item.track.startSec === item.startSec
        ? item.track
        : { ...item.track, startSec: item.startSec }
    const snapshot = buildTrackRuntimeTempoSnapshot({
      track,
      sourceDurationSec: durationOf(track),
      previewClock
    })
    const clock = {
      start: item.startSec,
      base: snapshot.baseDurationSec,
      duration: snapshot.durationSec,
      cuts: snapshot.timeMapInput.localCuts
    }
    const windows = curveWindows(track, clock.start, clock.base, row, clock.cuts)
    const channels = lanes.map((param) => {
      const source = normalizeMixEnvelopePoints(
        param,
        track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]],
        clock.base
      )
      const edge = i === 0 ? windows[0]?.start : windows.at(-1)?.end
      const level =
        edge === undefined ? 1 : boundaryGain(param, source, edge, i === 0 ? 'left' : 'right')
      const actual = windows.map((w) => ({
        window: w,
        points: sliceEnvelope(param, source, w.start, w.end)
      }))
      return { param, level, actual }
    })
    return { track, clock, windows, channels, out: i === 0 }
  })
  const firstBeat = beatClock.beatAt(row.start)
  const beats = beatClock.beatAt(row.end) - firstBeat
  const middle: SwapTiming = { beat: beats / 2, gap: 0 }
  const timeAt = (beat: number) => beatClock.timeAt(firstBeat + beat)
  function curve(
    style: QuickStyle,
    strength: Strength,
    param: QuickLane,
    out: boolean,
    level: number,
    timing: SwapTiming = middle
  ) {
    if (style === 'highToLow' || style === 'lowToHigh') {
      // The outer band disappears first. The midrange follows and the other
      // deck opens in reverse order, leaving the anchor band across the mix.
      if (param === 'volume') return fadePoints('equalPower', row, out, level)
      const first = style === 'highToLow' ? 'high' : 'low'
      const keep = style === 'highToLow' ? 'low' : 'high'
      if (param !== keep) {
        const [from, to] = param === first ? [0, 0.5] : [0.25, 0.75]
        const cut = Math.max(0.0001, level * (1 - strength / 100))
        const at = (position: number) => timeAt(beats * (out ? position : 1 - position))
        const anchors = [
          { sec: out ? row.start : row.end, gain: level },
          ...(from > 0 ? [{ sec: at(from), gain: level }] : []),
          { sec: at(to), gain: cut },
          { sec: out ? row.end : row.start, gain: cut }
        ]
        return out ? anchors : anchors.reverse()
      }
    } else if (style !== 'bassSwap' && param === 'volume')
      return fadePoints(style, row, out, level, strength)
    const lane =
      style === 'bassSwap' &&
      clubCraftMixPresetLanes('bassSwap').find(
        (l) => l.param === param && (l.side === 'outgoing') === out
      )
    if (!lane)
      return [
        { sec: row.start, gain: level },
        { sec: row.end, gain: level }
      ]
    const swapFraction = (timing.beat - (out ? timing.gap : 0)) / beats
    const shape =
      param === 'low'
        ? lane.points.map(
            ([fraction, gain, lead]) =>
              [fraction === 0.5 ? swapFraction : fraction, gain, lead] as const
          )
        : lane.points
    const depth = param === 'low' && timing.gap ? 100 : strength
    const pts = projectClubCraftCurve(param, shape, row, beatClock).map((p) => ({
      sec:
        param === 'volume'
          ? out
            ? row.end - ((row.end - p.sec) * strength) / 100
            : row.start + ((p.sec - row.start) * strength) / 100
          : p.sec,
      gain: Math.max(
        0.0001,
        level * (param === 'volume' ? p.gain : 1 + ((p.gain - 1) * depth) / 100)
      )
    }))
    if (pts[0].sec > row.start) pts.unshift({ ...pts[0], sec: row.start })
    if (pts.at(-1)!.sec < row.end) pts.push({ ...pts.at(-1)!, sec: row.end })
    return pts
  }
  function matches(
    {
      points,
      window
    }: { points: MixtapeGainPoint[]; window: ReturnType<typeof curveWindows>[number] },
    timeline: MixtapeGainPoint[],
    param: QuickLane
  ) {
    const ideal = projectOverlapWindow(param, timeline, window)
    const first = points[0].sec,
      last = points.at(-1)!.sec
    const times = [
      ...new Set([...points, ...ideal].map((p) => p.sec).filter((t) => t >= first && t <= last))
    ].sort((a, b) => a - b)
    const near = (a: number, b: number) => Math.abs(a - b) < 0.0012
    return (
      points.every((p) => near(p.gain, sampleMixEnvelopeAtSec(param, ideal, p.sec))) &&
      times.every((time, i) =>
        [time, (time + (times[i + 1] ?? time)) / 2].every((t) =>
          near(sampleMixEnvelopeAtSec(param, points, t), sampleMixEnvelopeAtSec(param, ideal, t))
        )
      )
    )
  }
  function readTiming(param: QuickLane): SwapTiming | undefined {
    const switches = sides.map(({ channels, out }) => {
      const channel = channels.find((c) => c.param === param)!
      const points = channel.actual.flatMap(({ points, window }) =>
        points.map((p) => ({ time: window.begin + p.sec - window.start, gain: p.gain }))
      )
      const target = points.at(-1)?.gain
      if (
        target === undefined ||
        !points.length ||
        (out ? points[0].gain - target : target - points[0].gain) < 0.001
      )
        return
      const edge = points.find((p) => Math.abs(p.gain - target) < 0.00001)
      return edge ? beatClock.beatAt(edge.time) - firstBeat : undefined
    })
    const [out, into] = switches
    if (out === undefined || into === undefined) return
    const gap = swapGaps.find((g) => Math.abs(into - out - g) < 0.002)
    if (gap === undefined) return
    // Dragged pivots land on beats. The original preset can have a fractional midpoint.
    const beat = Math.abs(into - middle.beat) < 0.002 ? middle.beat : Math.round(into)
    if (Math.abs(beat - into) > 0.002) return
    return { beat, gap }
  }
  // A full-depth swap uses the bass preset's short anti-click ramp on every lane.
  const swapCurve = (out: boolean, level: number, timing: SwapTiming, strength: Strength) =>
    curve('bassSwap', strength, 'low', out, level, timing)
  const swaps: LaneSwap[] = []
  for (const param of lanes) {
    const timing = readTiming(param)
    if (!timing) continue
    const strength = (param === 'low' && !timing.gap ? strengths : ([100] as const)).find((s) =>
      sides.every(({ channels, out }) => {
        const channel = channels.find((c) => c.param === param)!
        const ideal = swapCurve(out, channel.level, timing, s)
        return (
          channel.actual.length && channel.actual.every((points) => matches(points, ideal, param))
        )
      })
    )
    if (strength) swaps.push({ param, timing, strength })
  }
  const savedTiming = swaps.find((s) => s.param === 'low')?.timing
  function identify() {
    for (const style of quickStyles)
      for (const strength of strengths) {
        if (
          sides.every(
            ({ windows, channels, out }) =>
              windows.length &&
              channels.every(({ param, level, actual }) => {
                const ideal = curve(style, strength, param, out, level, savedTiming)
                return actual.every((points) => matches(points, ideal, param))
              })
          )
        )
          return { style, strength }
      }
    return null
  }
  function plan(style: QuickStyle, strength: Strength, timing?: SwapTiming) {
    if (timing && !validTiming(timing, beats)) return null
    const edits: AutomationChange[] = []
    for (const { track, clock, out, channels } of sides)
      for (const { param, level, actual } of channels) {
        const ideal = curve(style, strength, param, out, level, timing)
        if (actual.length && actual.every((points) => matches(points, ideal, param))) continue
        if (!replaceOverlapLane(track, clock, row, out, param, () => ideal, edits)) return null
      }
    return edits
  }
  function planSwap(
    param: QuickLane,
    timing: SwapTiming,
    strength: Strength = 100,
    edits: AutomationChange[] = []
  ) {
    if (!validTiming(timing, beats)) return null
    for (const { track, clock, out } of sides) {
      if (
        !replaceOverlapLane(
          track,
          clock,
          row,
          out,
          param,
          (level) => swapCurve(out, level, timing, strength),
          edits
        )
      )
        return null
    }
    return edits
  }
  function bandCurve(param: QuickLane, out: boolean, level: number, strength: Strength) {
    // A volume fade still reaches silence. For EQ, strength controls how much
    // of this band is cut relative to the level outside the handoff.
    if (param === 'volume') return fadePoints('linear', row, out, level, strength)
    const cut = Math.max(0.0001, level * (1 - strength / 100))
    return [
      { sec: row.start, gain: out ? level : cut },
      { sec: row.end, gain: out ? cut : level }
    ]
  }
  function bandFades(param: QuickLane): Partial<Record<BandFade, Strength>> {
    const result: Partial<Record<BandFade, Strength>> = {}
    for (const { out, channels } of sides) {
      const { level, actual } = channels.find((c) => c.param === param)!
      if (!actual.length || level <= 0.001) continue
      const strength = strengths.find((s) => {
        const ideal = bandCurve(param, out, level, s)
        return actual.every((part) => matches(part, ideal, param))
      })
      if (strength) result[out ? 'fadeOut' : 'fadeIn'] = strength
    }
    if (result.fadeOut && result.fadeOut === result.fadeIn) result.crossfade = result.fadeIn
    return result
  }
  function planBand(param: QuickLane, shape: BandFade, strength: Strength = 100) {
    const edits: AutomationChange[] = []
    for (const { track, clock, out } of sides) {
      if ((out && shape === 'fadeIn') || (!out && shape === 'fadeOut')) continue
      if (
        !replaceOverlapLane(
          track,
          clock,
          row,
          out,
          param,
          (level) => bandCurve(param, out, level, strength),
          edits
        )
      )
        return null
    }
    return edits
  }
  function untouched() {
    return sides.every(
      ({ channels, track }) =>
        !hasStudioStemAutomation(track) &&
        !hasStemRangeEdits(track) &&
        channels.every(
          ({ actual }) =>
            actual.length &&
            actual.every(({ points }) => points.every((p) => Math.abs(p.gain - 1) < 0.0001))
        )
    )
  }
  return {
    identify,
    planBand,
    bandFades,
    planSwap,
    swaps,
    volumeSwap: swaps.find((s) => s.param === 'volume')?.timing,
    plan,
    untouched,
    timing: savedTiming ?? middle,
    beats,
    timeAt,
    beatAt: (sec: number) => beatClock.beatAt(sec) - firstBeat
  }
}
