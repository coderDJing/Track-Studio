// Studio dimensions adapted from ClubCraft studio_timeline.rs at 9afec47 (MIT).
import { STUDIO_INPUT_LANE, STUDIO_SAMPLE_LANE_LIMIT } from '@shared/mixtapeSampleClips'
import {
  LANE_GAP,
  LANE_PADDING_TOP,
  TRACK_LANE_BORDER_PX,
  normalizeMixtapeLaneCount,
  resolveMixtapeTrackLaneBaseHeight
} from './constants'

export const STUDIO_HEADER_GAP = 4
export const STUDIO_OVERVIEW_HEIGHT = 36
export const STUDIO_RULER_HEIGHT = 24
export const STUDIO_TRANSITION_STRIP_HEIGHT = 21
export const STUDIO_SAMPLE_LANE_HEIGHT = 30
export const STUDIO_TEMPO_GAP = 4
export const STUDIO_TRACK_MIN_HEIGHT = 68
export const STUDIO_TRACK_MAX_HEIGHT = 480

export const studioTempoLaneHeight = (expanded: boolean) => (expanded ? 58 : 24)

export const studioLaneStride = (laneHeight: number) => laneHeight + TRACK_LANE_BORDER_PX + LANE_GAP

export const studioSampleOffset = (laneCount: number, laneHeight: number) =>
  LANE_PADDING_TOP + laneCount * studioLaneStride(laneHeight)

export const studioSampleAreaHeight = (sampleCount: number) =>
  sampleCount * (STUDIO_SAMPLE_LANE_HEIGHT + LANE_GAP)

export const studioTrackAreaHeight = (
  laneCount: number,
  laneHeight: number,
  tempoHeight: number,
  sampleCount = 2
) =>
  studioSampleOffset(laneCount, laneHeight) +
  studioSampleAreaHeight(sampleCount) -
  LANE_GAP +
  STUDIO_TEMPO_GAP +
  tempoHeight

// The splitter must leave the overview, ruler, transition strip and both decks reachable.
export const studioMinimumTimelineHeight =
  STUDIO_OVERVIEW_HEIGHT +
  STUDIO_RULER_HEIGHT +
  STUDIO_TRANSITION_STRIP_HEIGHT +
  studioSampleOffset(2, STUDIO_TRACK_MIN_HEIGHT)

export const studioLaneHeightForViewport = (
  height: number,
  laneCount: number,
  tempoHeight: number,
  sampleCount = 2
) =>
  Math.floor(
    (height -
      STUDIO_OVERVIEW_HEIGHT -
      STUDIO_RULER_HEIGHT -
      STUDIO_TRANSITION_STRIP_HEIGHT -
      studioTrackAreaHeight(laneCount, 0, tempoHeight, sampleCount)) /
      laneCount
  )

export const studioLaneSizes = [
  STUDIO_TRACK_MIN_HEIGHT,
  96,
  128,
  160,
  200,
  256,
  320,
  400,
  STUDIO_TRACK_MAX_HEIGHT
]

export function stepStudioLaneHeight(height: number, direction: 1 | -1) {
  return direction > 0
    ? (studioLaneSizes.find((size) => size > height) ?? STUDIO_TRACK_MAX_HEIGHT)
    : ([...studioLaneSizes].reverse().find((size) => size < height) ?? STUDIO_TRACK_MIN_HEIGHT)
}

export function visibleSampleRows(
  placements: ReadonlyMap<string, number>,
  collapse: boolean,
  count = 2,
  showInput = false
) {
  const used = new Set(placements.values())
  used.delete(STUDIO_INPUT_LANE)
  const input = showInput ? [STUDIO_INPUT_LANE] : []
  if (collapse) return [...used].sort((a, b) => a - b).concat(input)
  const length = Math.min(STUDIO_SAMPLE_LANE_LIMIT, Math.max(1, count, Math.max(-1, ...used) + 1))
  return Array.from({ length }, (_, i) => i).concat(input)
}

export const studioViewportScale = (
  height: number,
  laneCount: number,
  tempoExpanded: boolean,
  fixedHeight = 0,
  sampleCount = 2
) => {
  const count = normalizeMixtapeLaneCount(laneCount)
  const available =
    fixedHeight ||
    studioLaneHeightForViewport(height, count, studioTempoLaneHeight(tempoExpanded), sampleCount)
  return (
    Math.max(STUDIO_TRACK_MIN_HEIGHT, Math.min(STUDIO_TRACK_MAX_HEIGHT, available)) /
    resolveMixtapeTrackLaneBaseHeight(count)
  )
}

export const studioTimelineStyle = {
  '--studio-header-gap': `${STUDIO_HEADER_GAP}px`,
  '--studio-overview-height': `${STUDIO_OVERVIEW_HEIGHT}px`,
  '--studio-ruler-height': `${STUDIO_RULER_HEIGHT}px`,
  '--studio-transition-height': `${STUDIO_TRANSITION_STRIP_HEIGHT}px`,
  '--studio-sample-height': `${STUDIO_SAMPLE_LANE_HEIGHT}px`,
  '--studio-lane-gap': `${LANE_GAP}px`,
  '--studio-row-inset': `${LANE_PADDING_TOP}px`,
  '--studio-tempo-gap': `${STUDIO_TEMPO_GAP}px`
}
