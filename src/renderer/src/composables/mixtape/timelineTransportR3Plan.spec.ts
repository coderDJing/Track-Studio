import { describe, expect, it } from 'vitest'
import { createTransportPlanBuffer } from './timelineTransportR3Plan'
import type { TransportPlaybackSequence } from './timelineTransportPlaybackSequence'

const createTestBuffer = (channels: number[][], sampleRate = 10) => {
  const channelData = channels.map((channel) => Float32Array.from(channel))
  return {
    numberOfChannels: channelData.length,
    length: channelData[0]?.length || 0,
    sampleRate,
    getChannelData: (channelIndex: number) => channelData[channelIndex]
  } as AudioBuffer
}

const createTestContext = () => ({
  createBuffer(channels: number, frameCount: number, sampleRate: number) {
    return createTestBuffer(
      Array.from({ length: channels }, () => Array.from({ length: frameCount }, () => 0)),
      sampleRate
    )
  }
})

describe('createTransportPlanBuffer', () => {
  it('concatenates playback sequence source ranges in plan order', () => {
    const buffer = createTestBuffer([
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      [10, 11, 12, 13, 14, 15, 16, 17, 18, 19]
    ])
    const sequence: TransportPlaybackSequence = {
      totalPlanSec: 0.6,
      segments: [
        {
          key: 'first',
          localStartSec: 0,
          localEndSec: 0.3,
          baseLocalStartSec: 0.1,
          baseLocalEndSec: 0.4,
          sourceStartSec: 0.1,
          sourceEndSec: 0.4,
          planStartSec: 0,
          planEndSec: 0.3
        },
        {
          key: 'second',
          localStartSec: 0.3,
          localEndSec: 0.6,
          baseLocalStartSec: 0.6,
          baseLocalEndSec: 0.9,
          sourceStartSec: 0.6,
          sourceEndSec: 0.9,
          planStartSec: 0.3,
          planEndSec: 0.6
        }
      ]
    }

    const result = createTransportPlanBuffer(createTestContext(), buffer, sequence)

    const single = { ...sequence, segments: sequence.segments.slice(1) }
    const cropped = createTransportPlanBuffer(createTestContext(), buffer, single, true)
    expect(Array.from(cropped.getChannelData(0))).toEqual([6, 7, 8])
    expect(createTransportPlanBuffer(createTestContext(), buffer, single)).toBe(buffer)
    expect(result.length).toBe(6)
    expect(Array.from(result.getChannelData(0))).toEqual([1, 2, 3, 6, 7, 8])
    expect(Array.from(result.getChannelData(1))).toEqual([11, 12, 13, 16, 17, 18])
  })

  it('reuses the source buffer when no internal sequence is needed', () => {
    const buffer = createTestBuffer([[0, 1, 2]])
    expect(createTransportPlanBuffer(createTestContext(), buffer)).toBe(buffer)
  })

  it('applies duration-preserving equal-power micro-crossfade across splice seams when spliceCrossfadeMs is set', () => {
    // 100 Hz sample rate, 20ms crossfade => halfFade = 1 frame (2-frame window across seam)
    const buffer = createTestBuffer([Array.from({ length: 20 }, (_, i) => (i < 10 ? 1 : -1))], 100)
    const sequence: TransportPlaybackSequence = {
      totalPlanSec: 0.12,
      spliceCrossfadeMs: 20,
      segments: [
        {
          key: 'first',
          localStartSec: 0,
          localEndSec: 0.06,
          baseLocalStartSec: 0,
          baseLocalEndSec: 0.06,
          sourceStartSec: 0.02, // frame 2..8 (all +1, with frame 8 also +1 lookahead)
          sourceEndSec: 0.08,
          planStartSec: 0,
          planEndSec: 0.06
        },
        {
          key: 'second',
          localStartSec: 0.06,
          localEndSec: 0.12,
          baseLocalStartSec: 0.12,
          baseLocalEndSec: 0.18,
          sourceStartSec: 0.12, // frame 12..18 (all -1, with frame 11 also -1 preroll)
          sourceEndSec: 0.18,
          planStartSec: 0.06,
          planEndSec: 0.12
        }
      ]
    }
    const blended = createTransportPlanBuffer(createTestContext(), buffer, sequence)
    const ch = blended.getChannelData(0)
    expect(blended.length).toBe(12)
    // Away from seam: pure +1 and pure -1; across seam (frames 5 and 6): smoothly interpolated between +1 and -1
    expect(ch[0]).toBe(1)
    expect(ch[4]).toBe(1)
    expect(ch[5]).toBeLessThan(1)
    expect(ch[5]).toBeGreaterThan(0)
    expect(ch[6]).toBeLessThan(0)
    expect(ch[6]).toBeGreaterThan(-1)
    expect(ch[7]).toBe(-1)
    expect(ch[11]).toBe(-1)
  })
})
