import { describe, expect, it } from 'vitest'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import {
  computeSampleClipKeyboardEdit,
  formatSampleClipDisplayTitle,
  formatSampleClipDragReadout,
  stepSampleClipGainDb,
  stepSampleCurveChannel,
  stepSampleLoopQuantizeBpm
} from './sampleClipDragMath'
import type { MixtapeTrack } from './types'

const baseClip: MixtapeSampleClip = {
  id: 's1',
  trackId: 't1',
  kind: 'vocal',
  sourceStartSec: 4,
  sourceEndSec: 10,
  startSec: 20,
  laneIndex: 0,
  gainDb: 0
}

describe('sampleClipDragMath', () => {
  it('cycles sample curve channels, gain dB, quantize BPM, and display title', () => {
    expect(stepSampleCurveChannel('', 1)).toBe('volume')
    expect(stepSampleCurveChannel('reverb', 1, true)).toBe('')
    expect(stepSampleClipGainDb(0, -1.5)).toBe(-1.5)
    expect(stepSampleLoopQuantizeBpm(128, 0.5)).toBe(128.5)
    expect(
      formatSampleClipDisplayTitle(
        baseClip,
        { id: 't1', title: 'Anthem' } as unknown as MixtapeTrack,
        (k) => k.toUpperCase()
      )
    ).toBe('Anthem · VOCAL')
  })

  it('nudges sample clip position, lane, and trim edges with minimum-length clamping', () => {
    const moved = computeSampleClipKeyboardEdit({
      clip: baseClip,
      duration: 60,
      mode: 'move',
      deltaSec: 0.5,
      deltaLane: 1,
      currentLane: 0,
      sourceStarts: new Map()
    })
    expect(moved?.startSec).toBe(20.5)
    expect(moved?.laneIndex).toBe(1)

    const trimmedLeft = computeSampleClipKeyboardEdit({
      clip: baseClip,
      duration: 60,
      mode: 'left',
      deltaSec: 1,
      currentLane: 0,
      sourceStarts: new Map()
    })
    expect(trimmedLeft?.startSec).toBe(21)
    expect(trimmedLeft?.sourceStartSec).toBe(5)

    const trimmedRight = computeSampleClipKeyboardEdit({
      clip: baseClip,
      duration: 60,
      mode: 'right',
      deltaSec: -100,
      currentLane: 0,
      sourceStarts: new Map()
    })
    expect(trimmedRight && trimmedRight.sourceEndSec > baseClip.sourceStartSec).toBe(true)
  })

  it('formats live move lane readout and trim length delta readout', () => {
    expect(
      formatSampleClipDragReadout({
        baseClip,
        draftClip: { ...baseClip, startSec: 65 },
        duration: 60,
        mode: 'move',
        baseLane: 0,
        displayLane: 2
      })
    ).toBe('1:05 · L3')

    expect(
      formatSampleClipDragReadout({
        baseClip,
        draftClip: { ...baseClip, sourceEndSec: 11.25 },
        duration: 60,
        mode: 'right',
        baseLane: 0,
        displayLane: 0
      })
    ).toBe('7.25 s (+1.25 s)')
  })
})
