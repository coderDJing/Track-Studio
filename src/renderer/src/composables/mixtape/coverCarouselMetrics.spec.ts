import { describe, expect, it } from 'vitest'
import {
  computeCoverJoinGapState,
  computeCoverPairMetrics,
  computeTimelineSampleSpans
} from './coverCarouselMetrics'
import type { MixtapeTrack } from './types'

function makeTrack(id: string, overrides: Partial<MixtapeTrack> = {}): MixtapeTrack {
  return {
    id,
    mixOrder: 1,
    filePath: `D:/music/${id}.flac`,
    originPath: `D:/music/${id}.flac`,
    title: id,
    artist: 'DJ Test',
    duration: '03:00',
    ...overrides
  }
}

describe('coverCarouselMetrics', () => {
  it('computes timeline sample spans and distinguishes sample bridges from dead-air gaps', () => {
    const tracks = [makeTrack('t1'), makeTrack('t2')]
    const spans = computeTimelineSampleSpans(
      tracks,
      [
        {
          id: 'vo-1',
          trackId: '',
          kind: 'full',
          gainDb: 0,
          laneIndex: 3,
          startSec: 59,
          sourceStartSec: 0,
          sourceEndSec: 14,
          fadeInSec: 0.2,
          fadeOutSec: 0.2,
          externalSource: { filePath: 'D:/voice/intro.wav', label: 'VO', durationSec: 14 }
        }
      ],
      () => 180
    )
    expect(spans).toEqual([{ startSec: 59, endSec: 73 }])

    const bridged = computeCoverJoinGapState(60, 72, false, spans)
    expect(bridged.sampleBridge).toBe(true)
    expect(bridged.uncoveredGapSec).toBe(0)

    const deadAir = computeCoverJoinGapState(60, 78, false, spans)
    expect(deadAir.sampleBridge).toBe(false)
    expect(deadAir.uncoveredGapSec).toBeCloseTo(5, 5)
  })

  it('summarizes BPM jump warnings and energy transition arrows', () => {
    const metrics = computeCoverPairMetrics(
      { originalBpm: 120, energyScore: 0.52 },
      { originalBpm: 132, energyScore: 0.78 },
      'Energy'
    )
    expect(metrics.bpmDiff).toBe(12)
    expect(metrics.bpmWarn).toBe(true)
    expect(metrics.energyLabel).toBe('Energy 52%')
    expect(metrics.energyTransition).toBe('Energy 52% → 78% ↑')
  })
})
