import { computed, type Ref } from 'vue'
import {
  buildMixtapeBpmTargets,
  resolveMissingBpmTrackCount
} from '@renderer/composables/mixtape/mixtapeBpmAnalysis'
import type { MixtapeTrack } from './types'

type UseMixtapeOutputAvailabilityParams = {
  hasSamples: () => boolean
  tracks: Ref<MixtapeTrack[]>
  mixtapeItemsLoading: Ref<boolean>
  bpmAnalysisActive: Ref<boolean>
  transportDecoding: Ref<boolean>
  transportPreloading: Ref<boolean>
  outputRunning: Ref<boolean>
  resolveTrackSourceDurationSeconds: (track: MixtapeTrack) => number
}

export const useMixtapeOutputAvailability = (params: UseMixtapeOutputAvailabilityParams) => {
  const missingBpmTrackCount = computed(() => {
    const bpmTargets = new Set(buildMixtapeBpmTargets(params.tracks.value))
    return resolveMissingBpmTrackCount(params.tracks.value, bpmTargets)
  })

  const missingDurationTrackCount = computed(
    () =>
      params.tracks.value.filter((track) => {
        const filePath = String(track.filePath || '').trim()
        if (!filePath) return false
        const sourceDuration = Number(params.resolveTrackSourceDurationSeconds(track))
        return !Number.isFinite(sourceDuration) || sourceDuration <= 0
      }).length
  )

  const canOutput = computed(() => {
    if (params.outputRunning.value || params.mixtapeItemsLoading.value) return false
    if (params.transportDecoding.value || params.transportPreloading.value) return false
    if (params.tracks.value.length <= 0 && !params.hasSamples()) return false
    if (params.bpmAnalysisActive.value || missingBpmTrackCount.value > 0) return false
    if (missingDurationTrackCount.value > 0) return false
    return true
  })

  return {
    canOutput,
    missingBpmTrackCount,
    missingDurationTrackCount
  }
}
