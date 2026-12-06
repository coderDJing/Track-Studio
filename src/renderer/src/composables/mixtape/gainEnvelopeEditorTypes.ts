import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { Ref } from 'vue'
import type {
  MixtapeWaveformStemId,
  MixtapeEnvelopeParamId,
  MixtapeGainPoint,
  MixtapeMuteSegment,
  MixtapeTrack
} from '@renderer/composables/mixtape/types'

export type EnvelopePointDot = {
  index: number
  x: number
  y: number
  gainDb: number
  sec: number
  isActive: boolean
  isSelected: boolean
  isHovered: boolean
  isBoundary: boolean
}

export type MixSegmentMask = {
  key: string
  left: number
  width: number
}

export type StemEnvelopeSnapshot = {
  trackId: string
  points: MixtapeGainPoint[]
  effectsOnly?: boolean
  filterOuts?: import('@shared/mixtapeFilterOut').FilterOut[]
  echoOuts?: import('@shared/mixtapeEchoOut').EchoOut[]
}

type MixParamEdit =
  | { type: 'sample'; id: string; project: string; clip: MixtapeSampleClip | null }
  | {
      type: 'stemHandoff'
      stem: MixtapeWaveformStemId | 'low' | 'mid' | 'high' | 'volume'
      tracks: StemEnvelopeSnapshot[]
    }
  | {
      type: 'envelope'
      trackId: string
      param: MixtapeEnvelopeParamId
      points: MixtapeGainPoint[]
    }
  | {
      type: 'segment'
      trackId: string
      param: MixtapeEnvelopeParamId
      segments: MixtapeMuteSegment[]
    }
  | {
      type: 'external'
      undo: () => boolean | Promise<boolean>
      redo?: () => boolean | Promise<boolean>
    }

export type MixParamUndoEntry = MixParamEdit & { transitionPresetKey?: string }

export type CreateMixtapeGainEnvelopeEditorParams = {
  tracks: Ref<MixtapeTrack[]>
  renderZoomLevel: Ref<number>
  resolveTrackDurationSeconds: (track: MixtapeTrack) => number
  resolveTrackSourceDurationSeconds: (track: MixtapeTrack) => number
  resolveTrackFirstBeatSeconds: (track: MixtapeTrack) => number
  resolveActiveParam: () => MixtapeEnvelopeParamId | null
  isSegmentSelectionMode: () => boolean
  isEditable: () => boolean
  readSample?: (id: string) => MixtapeSampleClip | null
  restoreSample?: (id: string, project: string, clip: MixtapeSampleClip | null) => Promise<boolean>
  onTrackEffectsChanged?: () => void
  onVocalOnlySaveError?: () => void
  onStemHandoffSaveError?: (stem: MixtapeWaveformStemId | 'low' | 'mid' | 'high' | 'volume') => void
  onGestureActiveChange?: (active: boolean) => void
}
