// Studio dimensions adapted from ClubCraft studio_timeline.rs at 9afec47 (MIT).
import {
  LANE_GAP,
  LANE_PADDING_TOP,
  TRACK_LANE_BORDER_PX,
  normalizeMixtapeLaneCount,
  resolveMixtapeTrackLaneBaseHeight
} from './constants'

const STUDIO_HEADER_WIDTH = 150
export const STUDIO_HEADER_GAP = 4
export const STUDIO_OVERVIEW_HEIGHT = 36
export const STUDIO_RULER_HEIGHT = 24
export const STUDIO_TRANSITION_STRIP_HEIGHT = 21
export const STUDIO_SAMPLE_LANE_HEIGHT = 30
export const STUDIO_TEMPO_GAP = 4
export const STUDIO_TRACK_MAX_HEIGHT = 300

export const studioTempoLaneHeight = (expanded: boolean) => (expanded ? 58 : 24)

export const studioLaneStride = (laneHeight: number) => laneHeight + TRACK_LANE_BORDER_PX + LANE_GAP

export const studioSampleOffset = (laneCount: number, laneHeight: number) =>
  LANE_PADDING_TOP + laneCount * studioLaneStride(laneHeight)

export const studioTrackAreaHeight = (laneCount: number, laneHeight: number, tempoHeight: number) =>
  studioSampleOffset(laneCount, laneHeight) +
  2 * STUDIO_SAMPLE_LANE_HEIGHT +
  LANE_GAP +
  STUDIO_TEMPO_GAP +
  tempoHeight

export const studioLaneHeightForViewport = (
  height: number,
  laneCount: number,
  tempoHeight: number
) =>
  Math.floor(
    (height -
      STUDIO_OVERVIEW_HEIGHT -
      STUDIO_RULER_HEIGHT -
      STUDIO_TRANSITION_STRIP_HEIGHT -
      studioTrackAreaHeight(laneCount, 0, tempoHeight)) /
      laneCount
  )

export const studioViewportScale = (height: number, laneCount: number, tempoExpanded: boolean) =>
  studioLaneHeightForViewport(
    height,
    normalizeMixtapeLaneCount(laneCount),
    studioTempoLaneHeight(tempoExpanded)
  ) / resolveMixtapeTrackLaneBaseHeight(laneCount)

export const studioMaxViewportScale = (laneCount: number) =>
  STUDIO_TRACK_MAX_HEIGHT / resolveMixtapeTrackLaneBaseHeight(laneCount)

export const studioTimelineStyle = {
  '--studio-header-width': `${STUDIO_HEADER_WIDTH + STUDIO_HEADER_GAP}px`,
  '--studio-header-gap': `${STUDIO_HEADER_GAP}px`,
  '--studio-overview-height': `${STUDIO_OVERVIEW_HEIGHT}px`,
  '--studio-ruler-height': `${STUDIO_RULER_HEIGHT}px`,
  '--studio-transition-height': `${STUDIO_TRANSITION_STRIP_HEIGHT}px`,
  '--studio-sample-height': `${STUDIO_SAMPLE_LANE_HEIGHT}px`,
  '--studio-lane-gap': `${LANE_GAP}px`,
  '--studio-row-inset': `${LANE_PADDING_TOP}px`,
  '--studio-tempo-gap': `${STUDIO_TEMPO_GAP}px`
}
