import type { ISongInfo } from 'src/types/globals'
import { isHarmonicMixCompatible, normalizeCamelotKey } from '@shared/keyDisplay'
import {
  getSongEnergyAnalysisScore,
  hasUsableSongEnergyAnalysis,
  normalizeSongEnergyScore
} from '@shared/songEnergy'
import { isQqVirtualTrackPath } from '@shared/qqMusic'
import { hasUsableSongStructureAnalysis } from '@shared/songStructure'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import type { NextTrackSpeedRange } from '@shared/uiSettings'
import { parseHorizontalBrowseDurationToSeconds } from './horizontalBrowseShellState'

export type NextTrackEnergyDirection = 'steady' | 'raise' | 'lower'

type TrackWindow = {
  startSec: number
  endSec: number
  bpm: number
}

export type NextTrackMatch = {
  id: string
  song: ISongInfo
  bpm: number
  speedChange: number
  tempoMultiplier: number
  keyMatch: 'same' | 'compatible' | 'unknown'
  energyDifference: number | null
  overlapBars: number
  gridNeedsReview: boolean
  tempoVaries: boolean
  transitionEnergyDifference: number | null
}

// Allow round-off at exact percentage boundaries, e.g. (103 / 100 - 1) * 100.
export const withinNextTrackSpeedRange = (speedChange: number, range: NextTrackSpeedRange) =>
  Math.abs(speedChange) <= range + 1e-9
const MIX_WINDOW_BEATS = 64
const INTRO_START_TOLERANCE_BEATS = 4
const TRUSTED_SECTION_CONFIDENCE = 0.6
const ENERGY_TARGETS: Record<NextTrackEnergyDirection, number> = {
  steady: 0,
  raise: 12,
  lower: -12
}

export const nextTrackSongId = (song: ISongInfo) =>
  rendererFilePathKey(song.neteaseLocalPath || song.filePath)

export const isNextTrackCandidatePlayable = (song: ISongInfo) =>
  Boolean(song.filePath?.trim()) &&
  !song.fileMissing &&
  !isQqVirtualTrackPath(song.filePath) &&
  song.neteaseDownloaded !== false &&
  !song.neteasePendingDownload &&
  !song.filePath.startsWith('netease-pending:')

const positiveNumber = (value: number | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

const bpmAt = (song: ISongInfo, seconds: number) => {
  let bpm = positiveNumber(song.bpm)
  for (const clip of song.beatGridMap?.clips ?? []) {
    if (clip.startSec > seconds + 0.000001) break
    bpm = positiveNumber(clip.bpm) || bpm
  }
  return bpm
}

const structureSections = (song: ISongInfo) =>
  hasUsableSongStructureAnalysis(song) ? (song.songStructure?.sections ?? []) : []

const measureBars = (song: ISongInfo, start: number, end: number) => {
  let cursor = start
  let bpm = bpmAt(song, start)
  let beats = 0
  for (const clip of song.beatGridMap?.clips ?? []) {
    if (clip.startSec <= start) continue
    if (clip.startSec >= end) break
    beats += ((clip.startSec - cursor) * bpm) / 60
    cursor = clip.startSec
    bpm = clip.bpm
  }
  return Math.floor((beats + (Math.max(0, end - cursor) * bpm) / 60 + 0.000001) / 4)
}

const makeWindow = (song: ISongInfo, startSec: number, bpm: number, sectionEnd?: number) => {
  const duration = parseHorizontalBrowseDurationToSeconds(song.duration)
  return {
    startSec,
    endSec: Math.min(
      startSec + (MIX_WINDOW_BEATS * 60) / bpm,
      sectionEnd ?? (duration || Infinity)
    ),
    bpm
  }
}

const gridNeedsReview = (song: ISongInfo, { endSec }: TrackWindow) => {
  const quality = song.beatGridQuality
  if (quality?.status !== 'unsure') return false
  const driftStart =
    quality.sinceSec ??
    (quality.clipIndex === undefined
      ? undefined
      : song.beatGridMap?.clips[quality.clipIndex]?.startSec)
  return driftStart === undefined || driftStart < endSec
}

const tempoVaries = (song: ISongInfo, { startSec, endSec, bpm }: TrackWindow) =>
  (song.beatGridMap?.clips ?? []).some(
    (clip) =>
      clip.startSec > startSec && clip.startSec < endSec && Math.abs(clip.bpm / bpm - 1) > 0.005
  )

const readEnergy = (song: ISongInfo) => {
  if (!hasUsableSongEnergyAnalysis(song)) return {}
  if (
    song.energySourceGridSignature &&
    song.energySourceGridSignature !== song.beatGridMap?.signature
  ) {
    return {}
  }
  return {
    main: normalizeSongEnergyScore(
      getSongEnergyAnalysisScore(song.energyAnalysis, 'mainSectionScore') ?? song.energyScore
    ),
    curve: song.energyAnalysis?.energyCurve
  }
}

const windowEnergy = (energy: ReturnType<typeof readEnergy>, { startSec, endSec }: TrackWindow) => {
  const points = energy.curve?.filter(
    (point) => point.timeMs >= startSec * 1000 && point.timeMs < endSec * 1000
  )
  return points?.length
    ? points.reduce((sum, point) => sum + point.score, 0) / points.length
    : undefined
}

const difference = (reference: number | undefined, candidate: number | undefined) =>
  reference === undefined || candidate === undefined ? null : candidate - reference

const matchTempo = (referenceBpm: number, candidateBpm: number) => {
  let tempoMultiplier = 0.5
  for (const multiplier of [1, 2]) {
    if (
      Math.abs(Math.log(referenceBpm / (candidateBpm * multiplier))) <
      Math.abs(Math.log(referenceBpm / (candidateBpm * tempoMultiplier)))
    ) {
      tempoMultiplier = multiplier
    }
  }
  return {
    tempoMultiplier,
    speedChange: (referenceBpm / (candidateBpm * tempoMultiplier) - 1) * 100
  }
}

export function collectNextTrackMatches({
  reference,
  currentSec,
  playbackRate,
  songs,
  speedRange = 6
}: {
  reference: ISongInfo
  currentSec: number
  playbackRate: number
  songs: readonly ISongInfo[]
  speedRange?: NextTrackSpeedRange
}): NextTrackMatch[] {
  const duration = parseHorizontalBrowseDurationToSeconds(reference.duration)
  const playhead = Math.max(0, Math.min(duration || Infinity, currentSec || 0))
  const outgoing = structureSections(reference).find(
    (section) =>
      (section.kind === 'outro' || ['breakdown', 'bridge'].includes(section.kind)) &&
      (!('confidence' in section) || section.confidence >= TRUSTED_SECTION_CONFIDENCE) &&
      section.endSec > playhead
  )
  const exitSec = Math.max(playhead, outgoing?.startSec ?? 0)
  const outgoingBpm = bpmAt(reference, exitSec)
  if (!outgoingBpm) return []

  const referenceBpm = outgoingBpm * (positiveNumber(playbackRate) || 1)
  const referenceKey = normalizeCamelotKey(reference.key ?? '')
  const outgoingWindow = makeWindow(reference, exitSec, outgoingBpm, outgoing?.endSec)
  const outgoingBars = outgoing ? measureBars(reference, exitSec, outgoingWindow.endSec) : 0
  const outgoingNeedsReview = gridNeedsReview(reference, outgoingWindow)
  const outgoingTempoVaries = tempoVaries(reference, outgoingWindow)
  const referenceEnergy = readEnergy(reference)
  const outgoingEnergy = windowEnergy(referenceEnergy, outgoingWindow)
  const matches: NextTrackMatch[] = []
  const seen = new Set([nextTrackSongId(reference)])
  for (const song of songs) {
    const id = nextTrackSongId(song)
    if (!id || seen.has(id) || !isNextTrackCandidatePlayable(song)) continue

    const bpm = bpmAt(song, 0)
    if (!bpm) continue
    const tempo = matchTempo(referenceBpm, bpm)
    if (!withinNextTrackSpeedRange(tempo.speedChange, speedRange)) continue

    const key = normalizeCamelotKey(song.key ?? '')
    if (key && referenceKey && !isHarmonicMixCompatible(referenceKey, key)) continue
    const keyMatch =
      !key || !referenceKey ? 'unknown' : key === referenceKey ? 'same' : 'compatible'
    seen.add(id)

    const intro = structureSections(song).find(
      (section) =>
        section.kind === 'intro' &&
        (!('confidence' in section) || section.confidence >= TRUSTED_SECTION_CONFIDENCE) &&
        section.startSec <= (INTRO_START_TOLERANCE_BEATS * 60) / bpm
    )
    const incoming = makeWindow(song, intro?.startSec ?? 0, bpm, intro?.endSec)
    const incomingBars = intro ? measureBars(song, incoming.startSec, incoming.endSec) : 0
    const energy = readEnergy(song)
    matches.push({
      id,
      song,
      bpm,
      ...tempo,
      keyMatch,
      energyDifference: difference(referenceEnergy.main, energy.main),
      overlapBars: Math.min(outgoingBars, incomingBars),
      gridNeedsReview: outgoingNeedsReview || gridNeedsReview(song, incoming),
      tempoVaries: outgoingTempoVaries || tempoVaries(song, incoming),
      transitionEnergyDifference: difference(outgoingEnergy, windowEnergy(energy, incoming))
    })
  }
  return matches
}

export function rankNextTrackMatches(
  matches: readonly NextTrackMatch[],
  direction: NextTrackEnergyDirection
) {
  const target = ENERGY_TARGETS[direction]
  const rankCost = (match: NextTrackMatch) =>
    Math.abs(match.speedChange) * 1.4 +
    (match.keyMatch === 'unknown' ? 3 : match.keyMatch === 'compatible' ? 0.65 : 0) +
    (match.tempoMultiplier === 1 ? 0 : 0.5) +
    (match.gridNeedsReview ? 3 : match.tempoVaries ? 1.5 : 0) +
    (match.energyDifference === null
      ? 2
      : Math.min(5, Math.abs(match.energyDifference - target) / 5)) +
    (match.transitionEnergyDifference === null
      ? 0
      : Math.min(2, Math.abs(match.transitionEnergyDifference) / 18)) -
    Math.min(2, match.overlapBars / 8)

  return matches
    .map((match) => ({ match, cost: rankCost(match) }))
    .sort((left, right) => left.cost - right.cost)
    .map(({ match }) => match)
}
