// Transition lanes adapted from ClubCraft crates/core/src/mix.rs at 9afec47.
// Copyright (c) 2026 The ClubCraft contributors. MIT license, see THIRD_PARTY_NOTICES.md.
import type { StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import type { SampleEffectPoint } from '@shared/mixtapeSampleEffect'
import type { MixtapeTrack } from './types'
import { masterClock, sampleEchoBeatSec, transitionMusicalClock } from './timelineBeatNavigation'
import { mixtapeGlobalTempoPhaseOffsetSec } from './mixtapeGlobalTempoState'

type Position = { track: MixtapeTrack; startSec: number }
export type StudioFxWindow = {
  start: number
  end: number
  lanes: Partial<Record<StudioTransitionEffect, SampleEffectPoint[]>>
  beats: number[]
}

export function studioEffectLane(
  effect: StudioTransitionEffect,
  length: number
): [number, number][] {
  const edge = Math.min(0.01, length * 0.01)
  const bar = Math.min(4, length * 0.25)
  switch (effect) {
    case 'filter':
      return [
        [0, 0.5],
        [length, 0.92]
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
  if (!tracks.some((track) => Object.keys(track.studioTransitionFx ?? {}).length))
    return effectsById
  const positioned: Position[] = tracks.map((track) => {
    const startSec = positionOf(track)
    return { track: { ...(trackOverrides?.get(track.id) ?? track), startSec }, startSec }
  })
  const items = new Map(positioned.map((item) => [item.track.id, item]))
  for (const outgoing of positioned) {
    const windows: StudioFxWindow[] = []
    for (const [incomingId, effects] of Object.entries(outgoing.track.studioTransitionFx ?? {})) {
      const incoming = items.get(incomingId)
      if (!incoming || incoming.startSec < outgoing.startSec) continue
      const start = incoming.startSec
      const end = Math.min(
        outgoing.startSec + durationOf(outgoing.track),
        incoming.startSec + durationOf(incoming.track)
      )
      if (end <= start + 0.001) continue
      const clock = transitionMusicalClock(outgoing, sourceDurationOf)
      const first = clock.beatAt(start)
      const length = clock.beatAt(end) - first
      const lanes = Object.fromEntries(
        effects.map((effect) => [
          effect,
          studioEffectLane(effect, length).map(([beat, amount]) => ({
            sec: clock.timeAt(first + beat),
            amount
          }))
        ])
      )
      const phase = masterClock(mixtapeGlobalTempoPhaseOffsetSec.value) ?? clock
      const beats: number[] = []
      if (effects.includes('pump')) {
        const lastBeat = Math.ceil(phase.beatAt(end)) + 1
        for (let beat = Math.floor(phase.beatAt(start)); beat <= lastBeat; beat++)
          beats.push(phase.timeAt(beat))
      }
      windows.push({ start, end, lanes, beats })
    }
    if (windows.length)
      effectsById.set(
        outgoing.track.id,
        windows.sort((a, b) => a.start - b.start)
      )
  }
  return effectsById
}

export function withStudioFxTail<
  T extends { startSec: number; duration: number; bpm: number; studioFx?: StudioFxWindow[] }
>(entry: T): T {
  const echoEnd = entry.studioFx?.filter(({ lanes }) => lanes.echo).at(-1)?.end
  if (echoEnd === undefined || echoEnd <= entry.startSec) return entry
  const dryEnd = entry.startSec + entry.duration
  const end = Math.min(echoEnd, dryEnd)
  const effectTailSec = Math.max(0, end + 4 * sampleEchoBeatSec(end, entry.bpm) + 0.05 - dryEnd)
  return { ...entry, effectTailSec }
}
