import { effectScope, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { hasStudioStemAssets, hasStudioStemAutomation } from './mixtapeStudioStem'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import { useMixtapeMixParamUi } from './useMixtapeMixParamUi'
import type { MixtapeMixMode } from './types'

describe('Studio Stem editing', () => {
  it('keeps the original audio for a neutral envelope, even with a complete cached split', () => {
    const original = parseSnapshot({ filePath: '/music/song.wav' }, 0, 'Unknown')
    const track = {
      ...original,
      stemStatus: 'ready' as const,
      stemVocalPath: '/stem/vocal.wav',
      stemInstPath: '/stem/other.wav',
      stemBassPath: '/stem/bass.wav',
      stemDrumsPath: '/stem/drums.wav',
      vocalEnvelope: [
        { sec: 0, gain: 1 },
        { sec: 12, gain: 1 }
      ],
      lowEnvelope: [{ sec: 0, gain: 0.5 }]
    }
    expect(hasStudioStemAssets(original)).toBe(false)
    expect(hasStudioStemAssets(track)).toBe(true)
    expect(hasStudioStemAutomation(track)).toBe(false)
    expect(hasStudioStemAutomation({ ...track, vocalEnvelope: [{ sec: 4, gain: 0.3 }] })).toBe(true)
  })

  it('offers EQ and Stem curves together and edits the selected stem on the waveform', () => {
    const scope = effectScope()
    try {
      scope.run(() => {
        const studio = useMixtapeMixParamUi({
          mixtapeMixMode: ref<MixtapeMixMode>('eq')
        })
        expect(studio.mixParamOptions.value.map(({ id }) => id)).toEqual(
          expect.arrayContaining(['low', 'vocal', 'drums'])
        )
        studio.selectedMixParam.value = 'vocal'
        expect(studio.showEnvelopeCurve.value).toBe(true)
        expect(studio.isSegmentSelectionActive.value).toBe(false)
      })
    } finally {
      scope.stop()
    }
  })
})
