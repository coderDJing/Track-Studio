// Adapted from ClubCraft crates/core/src/planner.rs and timeline.rs at 9afec47.
// Copyright (c) 2026 the ClubCraft contributors. MIT license, see THIRD_PARTY_NOTICES.md.
import {
  hasStudioSourceTailEdits,
  readStudioSourceWindow,
  resolveStudioSourceWindow,
  type StudioSourceWindow
} from '@shared/mixtapeStudioSourceWindow'
import {
  resolveMixtapeAudioBeatGridMap,
  resolveMixtapeAudioFirstBeatSec
} from './mixtapeAudioGridBasis'
import {
  buildFlatMixtapeGlobalBpmEnvelope,
  resolveDefaultGlobalBpmFromTracks
} from './mixtapeGlobalTempoModel'
import { chooseStudioJoin, defaultMixSettings, type StudioMixSettings } from './studioMixPoints'
import { studioSourceSections, finalOutroStart } from './studioSourceSections'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { createTrackSourceBeatClock } from './trackTimeMapCore'
import { resolveTrackGridSourceBpm, roundTrackTempoSec } from './trackTempoModel'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import type { MixtapeProjectBpmEnvelopeSnapshot, MixtapeTrack } from './types'

const EPSILON = 0.0001
const BEATS_PER_BAR = 4

export type StudioTrackPlacement = {
  itemId: string
  startSec: number
  expectedStartSec: number | null
  studioSourceWindow: StudioSourceWindow
}

function transitionBeats(roomOut: number, roomIn: number) {
  let beats = 32
  while (beats > 8 && (beats > roomOut - 1 || beats > Math.max(roomIn, 16) + 0.5)) {
    beats /= 2
  }
  return beats
}

function cueAt(track: MixtapeTrack, label: 'mixin' | 'mixout') {
  const labelsMatch = (value: unknown) =>
    typeof value === 'string' &&
    value
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '') === label
  const cue = [...(track.hotCues ?? []), ...(track.memoryCues ?? [])].find(
    (item) =>
      !item.isLoop &&
      (labelsMatch('label' in item ? item.label : undefined) || labelsMatch(item.comment))
  )
  return cue?.sec
}

function planSource(track: MixtapeTrack, index: number, duration: number) {
  const map = resolveMixtapeAudioBeatGridMap(track, duration)
  const clock = createTrackSourceBeatClock(map, duration, 60 / resolveTrackGridSourceBpm(track))
  const firstBeat = resolveMixtapeAudioFirstBeatSec(track)
  const downbeat = clock.dynamic?.lines.find((line) => line.level === 'downbeat')
  const mixIn =
    (index > 0 ? cueAt(track, 'mixin') : undefined) ?? (map ? firstBeat : (downbeat?.sec ?? 0))
  const startSec = mixIn >= 0 && mixIn < duration - EPSILON ? roundTrackTempoSec(mixIn) : 0
  const endBeat = clock.beatAt(duration)
  const sections = studioSourceSections(track.studioSongStructure, track.studioPhrases)
  const outro = finalOutroStart(sections)
  const mixOut = cueAt(track, 'mixout') ?? outro
  const barOrigin = downbeat?.beatOrdinal ?? clock.beatAt(firstBeat)
  const lastBar = Math.floor((endBeat - barOrigin) / BEATS_PER_BAR + EPSILON)
  const exitBar = Math.max(0, Math.floor((lastBar - 32) / 8) * 8)
  // An excerpt shorter than the count-back has no useful default exit near its start.
  const fallbackExit = exitBar > 0 ? clock.timeAt(barOrigin + exitBar * BEATS_PER_BAR) : undefined
  const exit =
    mixOut !== undefined && mixOut > startSec && mixOut < duration ? mixOut : fallbackExit
  const firstDrop = sections.find(
    (section) => section.role === 'drop' && section.startSec > startSec + 1
  )
  return {
    duration,
    first: startSec,
    sections,
    startSec,
    clock,
    mixOutSec: exit !== undefined && exit >= startSec + 1 && exit < duration ? exit : undefined,
    firstDropSec: Math.min(duration, firstDrop?.startSec ?? duration)
  }
}

function canTrimSavedTail(track: MixtapeTrack, protectedIds: ReadonlySet<string>) {
  return Boolean(
    track.studioSourceWindow &&
    track.studioSourceWindow.endSec === undefined &&
    !track.fileMissing &&
    !protectedIds.has(track.id) &&
    !hasStudioSourceTailEdits(track)
  )
}

export function planMixtapeStudioPlacement(input: {
  tracks: MixtapeTrack[]
  tempo: MixtapeProjectBpmEnvelopeSnapshot
  sourceDurationOf: (track: MixtapeTrack) => number
  protectedIds?: ReadonlySet<string>
  mix?: StudioMixSettings
}) {
  const { tracks, tempo, sourceDurationOf, protectedIds = new Set() } = input
  const fallbackBpm = resolveDefaultGlobalBpmFromTracks(tracks)
  const bpmEnvelope =
    tempo.bpmEnvelope.length >= 2
      ? tempo.bpmEnvelope
      : buildFlatMixtapeGlobalBpmEnvelope(0, fallbackBpm)
  const masterGrid = createMixtapeMasterGrid({
    points: bpmEnvelope,
    fallbackBpm,
    phaseOffsetSec: tempo.gridPhaseOffsetSec
  })
  const sources = tracks.map((track, index) => {
    const duration = sourceDurationOf(track)
    return planSource(track, index, Number.isFinite(duration) ? Math.max(0, duration) : 0)
  })
  const persistedEntries: StudioTrackPlacement[] = []
  const appendedIds = new Set<string>()
  const endByLane = [0, 0]
  const projectOriginBeat = masterGrid.mapSecToBeats(0)
  let nextStartBeat = projectOriginBeat
  const plannedTracks = tracks.map((track, index): MixtapeTrack => {
    const source = sources[index]
    if (!source.duration) return track
    const incoming = tracks[index + 1]
    const incomingSource = sources[index + 1]
    const saved = typeof track.startSec === 'number' && Number.isFinite(track.startSec)
    const lane = (track.laneIndex ?? index) % 2
    const startSec = saved
      ? track.startSec!
      : roundTrackTempoSec(masterGrid.mapBeatsToSec(nextStartBeat))
    const startBeat = masterGrid.mapSecToBeats(startSec)
    const sourceWindow = saved
      ? resolveStudioSourceWindow(track.studioSourceWindow, source.duration)
      : { startSec: source.startSec, endSec: source.duration }
    const inBeat = source.clock.beatAt(sourceWindow.startSec)
    const available = source.clock.beatAt(sourceWindow.endSec) - inBeat
    let endBeat = startBeat + available
    if (saved && (track.mixOutSec || track.loopSegment || track.loopSegments?.length)) {
      const runtime = buildTrackRuntimeTempoSnapshot({
        track,
        sourceDurationSec: source.duration,
        previewClock: { ...tempo, bpmEnvelope }
      })
      endBeat = masterGrid.mapSecToBeats(
        startSec + Math.min(runtime.durationSec, track.mixOutSec ?? Infinity)
      )
    }
    let outSec: number | undefined
    nextStartBeat = endBeat
    if (incoming && incoming.startSec === undefined && incomingSource.duration > 0) {
      const incomingLane = (incoming.laneIndex ?? index + 1) % 2
      const laneEnd = endByLane[incomingLane]
      const earliest = Math.min(endBeat, Math.max(startBeat + BEATS_PER_BAR, laneEnd))
      const canTrim = !saved || canTrimSavedTail(track, protectedIds)
      const point =
        canTrim && cueAt(track, 'mixout') === undefined && cueAt(incoming, 'mixin') === undefined
          ? chooseStudioJoin(source, incomingSource, input.mix ?? defaultMixSettings)
          : undefined
      // Preserve existing cue and count-back placement for older, unanalysed
      // libraries until the user chooses defaults in Auto transitions.
      const join =
        point &&
        (input.mix || point.basis === 'overlap') &&
        startBeat + source.clock.beatAt(point.out) - inBeat >= earliest - EPSILON
          ? point
          : undefined
      if (join) incomingSource.startSec = join.into
      const incomingStart = incomingSource.clock.beatAt(incomingSource.startSec)
      const incomingBeats = incomingSource.clock.beatAt(incomingSource.duration) - incomingStart
      const roomBeforeDrop =
        incomingSource.clock.beatAt(incomingSource.firstDropSec) - incomingStart
      const mixOut = join?.out ?? source.mixOutSec
      if (canTrim && mixOut !== undefined) {
        const mixOutBeat = startBeat + source.clock.beatAt(mixOut) - inBeat
        nextStartBeat = Math.min(endBeat, Math.max(earliest, mixOutBeat))
        const beats = Math.min(
          join ? join.bars * 4 : transitionBeats(endBeat - nextStartBeat, roomBeforeDrop),
          incomingBeats
        )
        const end = Math.min(endBeat, nextStartBeat + beats)
        if (end < endBeat - EPSILON) {
          const bounds = readStudioSourceWindow({
            startSec: sourceWindow.startSec,
            endSec: source.clock.timeAt(inBeat + end - startBeat)
          })
          outSec = bounds?.endSec
          if (outSec !== undefined) endBeat = end
        }
      } else {
        // Short excerpts with no usable outro keep their length and join at the tail.
        const room = Math.min(endBeat - earliest, incomingBeats / 2)
        nextStartBeat = Math.max(
          earliest,
          endBeat - Math.min(room, transitionBeats(room, roomBeforeDrop))
        )
      }
      nextStartBeat = Math.max(nextStartBeat, laneEnd)
    }
    endByLane[lane] = Math.max(endByLane[lane], endBeat)
    if (saved && outSec === undefined) return track
    const studioSourceWindow = {
      startSec: sourceWindow.startSec,
      ...(outSec === undefined ? {} : { endSec: outSec })
    }
    if (!saved) appendedIds.add(track.id)
    persistedEntries.push({
      itemId: track.id,
      startSec,
      expectedStartSec: saved ? startSec : null,
      studioSourceWindow
    })
    return { ...track, startSec, studioSourceWindow }
  })
  const firstSource = sources[0]
  const firstDownbeat = firstSource?.clock.dynamic?.lines.find(
    (line) => line.level === 'downbeat' && line.sec >= firstSource.startSec - EPSILON
  )
  const gridPhaseOffsetSec = tracks.every((track) => track.startSec === undefined)
    ? firstDownbeat
      ? masterGrid.mapBeatsToSec(
          projectOriginBeat +
            firstDownbeat.beatOrdinal -
            firstSource.clock.beatAt(firstSource.startSec)
        )
      : 0
    : tempo.gridPhaseOffsetSec
  return { tracks: plannedTracks, persistedEntries, appendedIds, gridPhaseOffsetSec }
}
