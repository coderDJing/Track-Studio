import { ref } from 'vue'
import { expect, it } from 'vitest'
import type { MixtapeTrack } from './types'
import { useMixtapeOutputAvailability } from './useMixtapeOutputAvailability'

it('lets a track with a valid grid render its stem windows at export quality', () => {
  const tracks = ref<MixtapeTrack[]>([
    {
      id: 'song',
      filePath: '/music/song.wav',
      bpm: 120,
      firstBeatMs: 0,
      downbeatBeatOffset: 0,
      stemStatus: 'pending'
    } as MixtapeTrack
  ])
  const outputRunning = ref(false)
  const { canOutput } = useMixtapeOutputAvailability({
    tracks,
    hasSamples: () => false,
    outputRunning,
    mixtapeItemsLoading: ref(false),
    bpmAnalysisActive: ref(false),
    transportDecoding: ref(false),
    transportPreloading: ref(false),
    resolveTrackSourceDurationSeconds: () => 60
  })
  expect(canOutput.value).toBe(true)
  outputRunning.value = true
  expect(canOutput.value).toBe(false)
  outputRunning.value = false
  tracks.value[0].bpm = undefined
  expect(canOutput.value).toBe(false)
})
