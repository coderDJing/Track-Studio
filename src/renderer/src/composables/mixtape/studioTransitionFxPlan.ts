// Transition lanes adapted from ClubCraft crates/core/src/mix.rs at 9afec47.
// Copyright (c) 2026 The ClubCraft contributors. MIT license, see THIRD_PARTY_NOTICES.md.
import {
  studioAmbience,
  defaultDelaySettings,
  type StudioDelaySettings,
  STUDIO_FILTER_Q,
  studioFxGroups
} from '@shared/mixtapeStudioTransitionFx'
import type {
  StudioFxRanges,
  StudioFxRange,
  StudioFxPoint,
  StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import { readScratch, type ScratchSettings } from '@shared/mixtapeScratch'
import { traceFxCurve } from './studioFxBend'
import { REVERB_TAIL_SEC } from './timelineSampleEffects'
import type { SampleEffectPoint } from '@shared/mixtapeSampleEffect'
import type { MixtapeTrack } from './types'
import { sampleEchoBeatSec, transitionMusicalClock } from './timelineBeatNavigation'
import { studioFxGrid } from './studioFxGrid'
import { studioKeyWindows } from './studioKeyWindows'

type Position = { track: MixtapeTrack; startSec: number }
export type StudioFxWindow = {
  scratch?: ScratchSettings
  blockId?: string
  start: number
  end: number
  lanes: Partial<
    Record<
      StudioTransitionEffect | 'resonance',
      (SampleEffectPoint & { feedbackScale?: number; pitch?: number; gateWidth?: number })[]
    >
  >
  bounded?: boolean
  periods?: Partial<Record<StudioTransitionEffect, number>>
  bands?: Partial<Record<StudioTransitionEffect, number>>
  delays?: Partial<Record<StudioTransitionEffect, StudioDelaySettings>>
  beatOrigin?: number
  beats: number[]
}

export function studioEffectLane(
  effect: StudioTransitionEffect,
  length: number
): [number, number][] {
  const edge = Math.min(0.01, length * 0.01)
  const bar = Math.min(4, length * 0.25)
  switch (effect) {
    case 'scratch':
      return [
        [0, 1],
        [length, 1]
      ]
    case 'filter':
      return [
        [0, 0.5],
        [length, 0.92]
      ]
    case 'reverb':
      return [
        [0, 0],
        [length * 0.65, 0.58],
        [length - edge, 0.42],
        [length, 0]
      ]
    case 'echo': {
      const send = Math.max(0, length - 4)
      return [
        [0, 0],
        [send, 0],
        [send + edge, 0.8],
        [length - edge, 0.8],
        [length, 0]
      ]
    }
    case 'brake':
      return [
        [0, 0],
        [length - bar, 0],
        [length, 1]
      ]
    case 'builder':
    case 'liftOff':
    case 'riser':
      return [
        [0, 0],
        [length * 0.25, 0.28],
        [length * 0.75, 0.66],
        [length - edge, 1],
        [length, 0]
      ]
    case 'noise':
      return [
        [0, 0],
        [length * 0.5, 0],
        [length - edge, 1],
        [length, 0]
      ]
    case 'pump':
      return [
        [0, 0],
        [length, 0.85]
      ]
    default: {
      const amount =
        effect === 'trans' ? 1 : effect === 'gate' ? 0.96 : effect === 'alarm' ? 0.45 : 0.65
      const ramp = Math.min(0.04, length * 0.1)
      return [
        [0, 0],
        [ramp, amount],
        [length - ramp, amount],
        [length, 0]
      ]
    }
  }
}

// Store positions as fractions of the musical length so resizing a block or
// changing tempo keeps the control points on the same relative beats.
export function defaultFxCurve(effect: StudioTransitionEffect, length: number): StudioFxPoint[] {
  const beats = Math.max(0.001, length)
  const points = new Map<number, number>()
  for (const [beat, value] of studioEffectLane(effect, beats)) {
    points.set(beat / beats, effect === 'filter' ? (value - 0.5) * 2 : value)
  }
  return [...points].map(([at, amount]) => ({ at, amount }))
}
export function renderFxCurve(
  effect: StudioTransitionEffect,
  length: number,
  range?: StudioFxRange,
  expanded = range?.curve ? traceFxCurve(range.curve) : undefined
): [number, number][] {
  if (!range?.curve && range?.mix === undefined) return studioEffectLane(effect, length)
  const mix = range.mix ?? 1
  const curve = expanded ?? defaultFxCurve(effect, length)
  const result: [number, number][] = curve.map(({ at, amount }) => [
    at * length,
    effect === 'filter' ? 0.5 + 0.5 * amount * mix : amount * mix
  ])
  // The sends of each effect share a bus across blocks.
  // Bound both ends to zero to avoid a send between two distant blocks.
  if (effect === 'echo' || effect === 'reverb' || studioAmbience.some((key) => key === effect)) {
    if (result[0][1] !== 0) {
      result[0][0] = Math.min(0.01, result[1][0] / 2)
      result.unshift([0, 0])
    }
    if (result.at(-1)![1] !== 0) {
      result.at(-1)![0] = length - Math.min(0.01, (length - result.at(-2)![0]) / 2)
      result.push([length, 0])
    }
  }
  return result
}

export function renderStudioFxWindow(
  clock: ReturnType<typeof transitionMusicalClock>,
  start: number,
  end: number,
  group: StudioTransitionEffect[],
  bounded: boolean,
  ranges?: StudioFxRanges
): StudioFxWindow {
  const first = clock.beatAt(start)
  const length = clock.beatAt(end) - first
  const lanes: StudioFxWindow['lanes'] = {}
  for (const effect of group) {
    const range = ranges?.[effect]
    const delay = studioFxGroups.time.some((key) => key === effect)
    const expanded = range?.curve ? traceFxCurve(range.curve) : undefined
    lanes[effect] = renderFxCurve(effect, length, range, expanded).map(([beat, amount], index) => {
      const pitch = effect === 'pitch' ? expanded?.[index]?.pitch : undefined
      const gateWidth = effect === 'trans' ? expanded?.[index]?.gateWidth : undefined
      const feedbackScale = delay ? expanded?.[index]?.feedbackScale : undefined
      return {
        sec: clock.timeAt(first + beat),
        amount,
        ...(gateWidth !== undefined && { gateWidth }),
        ...(pitch !== undefined && { pitch }),
        ...(feedbackScale !== undefined && { feedbackScale })
      }
    })
  }
  const curve = ranges?.filter?.curve
  if (group.includes('filter') && curve?.some((p) => p.q !== undefined)) {
    lanes.resonance = curve.map((p) => ({
      sec: clock.timeAt(first + length * p.at),
      amount: p.q ?? STUDIO_FILTER_Q
    }))
  }
  const periods: StudioFxWindow['periods'] = {}
  const bands: StudioFxWindow['bands'] = {}
  for (const effect of group) {
    const period = ranges?.[effect]?.period
    if (period !== undefined) periods[effect] = period
    const mask = ranges?.[effect]?.bands
    if (mask !== undefined) bands[effect] = mask
  }
  const delays = Object.fromEntries(
    studioFxGroups.time
      .filter((key) => group.includes(key))
      .map((key) => [key, { ...(ranges?.[key]?.delay ?? defaultDelaySettings(key)) }])
  )
  return {
    start,
    end,
    lanes,
    ...studioFxGrid(clock, start, end, group),
    ...(group.includes('scratch') && { scratch: readScratch(ranges?.scratch?.scratch) }),
    bounded,
    ...(Object.keys(periods).length && { periods }),
    ...(Object.keys(bands).length && { bands }),
    ...(Object.keys(delays).length && { delays })
  }
}
export function planStudioTransitionFx(
  tracks: MixtapeTrack[],
  durationOf: (track: MixtapeTrack) => number,
  sourceDurationOf: (track: MixtapeTrack) => number,
  positionOf: (track: MixtapeTrack) => number,
  trackOverrides?: ReadonlyMap<string, MixtapeTrack>
) {
  const effectsById = new Map<string, StudioFxWindow[]>()
  if (
    !tracks.some((track) => {
      const item = trackOverrides?.get(track.id) ?? track
      return (
        item.studioTrackBlocks?.length ||
        Object.keys(item.studioTransitionFx ?? {}).length ||
        Object.keys(item.studioKeyChanges ?? {}).length
      )
    })
  )
    return effectsById
  const positioned: Position[] = tracks.map((track) => {
    const startSec = positionOf(track)
    return { track: { ...(trackOverrides?.get(track.id) ?? track), startSec }, startSec }
  })
  const items = new Map(positioned.map((item) => [item.track.id, item]))
  for (const outgoing of positioned) {
    const windows = effectsById.get(outgoing.track.id) ?? []
    const blocks = outgoing.track.studioTrackBlocks ?? []
    const changes = Object.entries(outgoing.track.studioKeyChanges ?? {})
    if (
      !blocks.length &&
      !changes.length &&
      !Object.keys(outgoing.track.studioTransitionFx ?? {}).length
    )
      continue
    const clock = transitionMusicalClock(outgoing, sourceDurationOf)
    const origin = clock.beatAt(outgoing.startSec)
    const stop = outgoing.startSec + durationOf(outgoing.track)
    for (const [id, change] of changes) {
      const incoming = items.get(id)
      if (!incoming || id === outgoing.track.id || incoming.startSec < outgoing.startSec) continue
      const end = Math.min(stop, incoming.startSec + durationOf(incoming.track))
      if (end <= incoming.startSec + 0.001) continue
      const pair = studioKeyWindows(
        clock,
        incoming.startSec,
        end,
        outgoing.track,
        incoming.track,
        change
      )
      const a = pair.get(outgoing.track.id),
        b = pair.get(id)
      if (a) windows.push(a)
      if (b) {
        const target = effectsById.get(id) ?? []
        target.push(b)
        effectsById.set(id, target)
      }
    }
    const scopes: {
      start: number
      end: number
      effects: StudioTransitionEffect[]
      ranges?: StudioFxRanges
      trackBlock?: string
    }[] = []
    for (const {
      id,
      startBeat,
      endBeat,
      effect,
      mix,
      curve,
      delay,
      bands,
      period,
      scratch
    } of blocks) {
      const start = clock.timeAt(origin + startBeat)
      const end = Math.min(stop, clock.timeAt(origin + endBeat))
      if (end > start + 0.001)
        scopes.push({
          start,
          end,
          effects: [effect],
          ranges: { [effect]: { start: 0, end: 1, mix, curve, delay, bands, period, scratch } },
          trackBlock: id
        })
    }
    for (const [incomingId, effects] of Object.entries(outgoing.track.studioTransitionFx ?? {})) {
      const incoming = items.get(incomingId)
      if (!incoming || incoming.startSec < outgoing.startSec) continue
      const start = incoming.startSec
      const end = Math.min(
        outgoing.startSec + durationOf(outgoing.track),
        incoming.startSec + durationOf(incoming.track)
      )
      if (end <= start + 0.001) continue
      const ranges = outgoing.track.studioTransitionFxRanges?.[incomingId]
      const scratch = ranges?.scratch
      if (scratch?.scratchDeck === 'incoming' && effects.includes('scratch')) {
        const target = effectsById.get(incomingId) ?? []
        target.push(
          renderStudioFxWindow(
            transitionMusicalClock(incoming, sourceDurationOf),
            start + scratch.start * (end - start),
            start + scratch.end * (end - start),
            ['scratch'],
            true,
            ranges
          )
        )
        effectsById.set(incomingId, target)
        scopes.push({
          start,
          end,
          effects: effects.filter((effect) => effect !== 'scratch'),
          ranges
        })
      } else scopes.push({ start, end, effects, ranges })
    }
    for (const { start, end, effects, ranges, trackBlock } of scopes) {
      const groups = new Map<
        string,
        { start: number; end: number; group: StudioTransitionEffect[]; bounded: boolean }
      >()
      for (const effect of effects) {
        const range = ranges?.[effect]
        const key = range ? range.start + ':' + range.end : 'full'
        const group = groups.get(key) ?? {
          start: start + (range?.start ?? 0) * (end - start),
          end: start + (range?.end ?? 1) * (end - start),
          group: [],
          bounded: !!trackBlock || (!!range && (range.start > 0 || range.end < 1))
        }
        group.group.push(effect)
        groups.set(key, group)
      }
      for (const { start, end, group, bounded } of groups.values()) {
        const win = renderStudioFxWindow(clock, start, end, group, bounded, ranges)
        if (trackBlock) win.blockId = trackBlock
        windows.push(win)
      }
    }
    if (windows.length) effectsById.set(outgoing.track.id, windows)
  }
  for (const windows of effectsById.values()) windows.sort((a, b) => a.start - b.start)
  return effectsById
}

export const STUDIO_DELAY_TAIL = 8
export function withStudioFxTail<
  T extends { startSec: number; duration: number; bpm: number; studioFx?: StudioFxWindow[] }
>(entry: T, hardEnd = Infinity): T {
  const echoEnd = Math.max(
    0,
    ...(entry.studioFx ?? []).filter(({ lanes }) => lanes.echo).map(({ end }) => end)
  )
  const reverbEnd = Math.max(
    0,
    ...(entry.studioFx ?? [])
      .filter(({ lanes }) => lanes.reverb || studioAmbience.some((key) => lanes[key]))
      .map(({ end }) => end)
  )
  const delayEnd = Math.max(
    0,
    ...(entry.studioFx ?? [])
      .filter(({ lanes }) => studioFxGroups.time.some((key) => lanes[key]))
      .map(({ end }) => end)
  )
  if (Math.max(echoEnd, reverbEnd, delayEnd) <= entry.startSec) return entry
  const dryEnd = entry.startSec + entry.duration
  const end = Math.min(echoEnd, dryEnd)
  const effectTailSec = Math.max(
    0,
    Math.min(
      hardEnd,
      Math.max(
        echoEnd > entry.startSec ? end + 4 * sampleEchoBeatSec(end, entry.bpm) + 0.05 : 0,
        delayEnd > entry.startSec ? Math.min(dryEnd, delayEnd) + STUDIO_DELAY_TAIL : 0,
        reverbEnd > entry.startSec ? Math.min(dryEnd, reverbEnd) + REVERB_TAIL_SEC : 0
      )
    ) - dryEnd
  )
  return { ...entry, effectTailSec }
}
