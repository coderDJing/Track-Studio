import { ref } from 'vue'
import {
  readFreeTempoPairs,
  type FreeTempoPair,
  readStudioTempoPreset,
  type StudioTempoPreset
} from '@shared/mixtapeArrangement'
import type {
  MixtapeBpmPoint,
  MixtapeProjectBpmEnvelopeSnapshot
} from '@renderer/composables/mixtape/types'

export type MixtapeGlobalTempoSource = 'empty' | 'persisted' | 'generated' | 'user'

export const mixtapeGlobalTempoPlaylistId = ref('')
export const mixtapeGlobalTempoEnvelope = ref<MixtapeBpmPoint[]>([])
const mixtapeGlobalTempoDurationSec = ref(0)
export const mixtapeGlobalTempoPhaseOffsetSec = ref(0)
export const mixtapeGlobalTempoSource = ref<MixtapeGlobalTempoSource>('empty')
export const mixtapeFreeTempoPairs = ref<FreeTempoPair[]>([])
export const mixtapeStudioTempoPreset = ref<StudioTempoPreset>()

export const resetMixtapeGlobalTempoState = (playlistId: string = '') => {
  mixtapeGlobalTempoPlaylistId.value = typeof playlistId === 'string' ? playlistId.trim() : ''
  mixtapeGlobalTempoEnvelope.value = []
  mixtapeGlobalTempoDurationSec.value = 0
  mixtapeGlobalTempoPhaseOffsetSec.value = 0
  mixtapeGlobalTempoSource.value = 'empty'
  mixtapeFreeTempoPairs.value = []
  mixtapeStudioTempoPreset.value = undefined
}

export const applyMixtapeGlobalTempoSnapshot = (params: {
  playlistId: string
  snapshot: MixtapeProjectBpmEnvelopeSnapshot
  source: MixtapeGlobalTempoSource
}) => {
  if (
    params.snapshot.freeTempoPairs !== undefined ||
    mixtapeGlobalTempoPlaylistId.value !== params.playlistId
  ) {
    mixtapeFreeTempoPairs.value = readFreeTempoPairs(params.snapshot.freeTempoPairs)
  }
  if (
    params.snapshot.studioTempo !== undefined ||
    mixtapeGlobalTempoPlaylistId.value !== params.playlistId
  ) {
    mixtapeStudioTempoPreset.value = readStudioTempoPreset(params.snapshot.studioTempo)
  }
  mixtapeGlobalTempoPlaylistId.value =
    typeof params.playlistId === 'string' ? params.playlistId.trim() : ''
  mixtapeGlobalTempoEnvelope.value = Array.isArray(params.snapshot?.bpmEnvelope)
    ? params.snapshot.bpmEnvelope.map((point) => ({
        sec: Number(point.sec),
        bpm: Number(point.bpm),
        source: point.source === 'auto' || point.source === 'manual' ? point.source : undefined
      }))
    : []
  mixtapeGlobalTempoDurationSec.value = Math.max(
    0,
    Number(params.snapshot?.bpmEnvelopeDurationSec) || 0
  )
  mixtapeGlobalTempoPhaseOffsetSec.value = Math.max(
    0,
    Number(params.snapshot?.gridPhaseOffsetSec) || 0
  )
  mixtapeGlobalTempoSource.value = params.source
}

export function masterVstTempo(bpm: number): import('@shared/mixtapeVst').VstTempo {
  const points = mixtapeGlobalTempoEnvelope.value
  return {
    phase: mixtapeGlobalTempoPhaseOffsetSec.value,
    points: points.length ? points.map((p) => [p.sec, p.bpm]) : [[0, bpm]]
  }
}

export const isMixtapeGlobalTempoReady = () => mixtapeGlobalTempoEnvelope.value.length >= 2

export const readMixtapeGlobalTempoSnapshot = (): MixtapeProjectBpmEnvelopeSnapshot => ({
  bpmEnvelope: mixtapeGlobalTempoEnvelope.value.map((point) => ({ ...point })),
  bpmEnvelopeDurationSec: mixtapeGlobalTempoDurationSec.value,
  gridPhaseOffsetSec: mixtapeGlobalTempoPhaseOffsetSec.value,
  freeTempoPairs: readFreeTempoPairs(mixtapeFreeTempoPairs.value),
  studioTempo: mixtapeStudioTempoPreset.value ? { ...mixtapeStudioTempoPreset.value } : undefined
})
