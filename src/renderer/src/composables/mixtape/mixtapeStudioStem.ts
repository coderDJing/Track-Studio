import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM, MIXTAPE_STEM_SEGMENT_PARAMS } from './gainEnvelope'
import type { MixtapeTrack } from './types'

export type StudioStemPreparation = {
  stage: 'needed' | 'preparing' | 'retry'
  percent?: number
}

export function hasStudioStemAssets(track: MixtapeTrack) {
  return (
    track.stemStatus === 'ready' &&
    Boolean(track.stemVocalPath && track.stemInstPath && track.stemBassPath && track.stemDrumsPath)
  )
}

export function hasStudioStemAutomation(track: MixtapeTrack) {
  return MIXTAPE_STEM_SEGMENT_PARAMS.some((id) =>
    track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[id]]?.some(
      ({ gain }) => Math.abs(gain - 1) > 0.000001
    )
  )
}
