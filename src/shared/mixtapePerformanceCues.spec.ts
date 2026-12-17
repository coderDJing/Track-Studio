import { describe, expect, it } from 'vitest'
import {
  buildTrackPerformanceCueMarkers,
  mergeTrackCuesWithPerformanceMarkers
} from './mixtapePerformanceCues'

describe('mixtapePerformanceCues', () => {
  it('generates guided countdown prep cues and technique labels without overwriting user hot cues', () => {
    const merged = mergeTrackCuesWithPerformanceMarkers({
      bpm: 120, // 1 bar = 2s, 8 bars = 16s
      cueMode: 'guided',
      hotCues: [
        { slot: 0, sec: 32, label: 'Vocal Hook', color: '#00aaff' },
        { slot: 1, sec: 64, label: 'Main Drop', color: '#ff00aa' }
      ],
      memoryCues: [{ sec: 8, comment: 'Intro Beat' }],
      mixInSec: 16,
      mixOutSec: 180,
      mixOutEndSec: 212,
      mixInAction: { bars: 16, styleTag: 'Equal Power' },
      mixOutAction: { bars: 16, styleTag: 'Bass Swap' },
      assignPrepHotCue: true
    })

    // Slots 0 and 1 remain untouched; performance cues land in free slots 2, 3, 4
    expect(merged.hotCues.find((c) => c.slot === 0)?.label).toBe('Vocal Hook')
    expect(merged.hotCues.find((c) => c.slot === 1)?.label).toBe('Main Drop')
    expect(merged.hotCues.some((c) => c.label === 'IN 16B · Equal Power')).toBe(true)
    expect(merged.hotCues.some((c) => c.label === 'OUT 16B · Bass Swap')).toBe(true)
    expect(merged.hotCues.some((c) => c.label === 'PREP 8B -> Bass Swap' && c.sec === 164)).toBe(
      true
    )

    // Memory cues include user memory cue + guided markers sorted chronologically
    expect(merged.memoryCues.map((m) => m.comment)).toEqual([
      'Intro Beat',
      'IN 16B · Equal Power',
      'PREP 8B -> Bass Swap',
      'OUT 16B · Bass Swap',
      'OUT-END · Cut A'
    ])
  })

  it('keeps concise MIX-IN / MIX-OUT / OUT-END labels in expert mode', () => {
    const markers = buildTrackPerformanceCueMarkers({
      bpm: 128,
      cueMode: 'expert',
      mixInSec: 8,
      mixOutSec: 160,
      mixOutEndSec: 176,
      mixOutAction: { bars: 8, styleTag: 'Filter' }
    })
    expect(markers.map((m) => m.label)).toEqual(['MIX-IN', 'MIX-OUT', 'OUT-END'])
  })
})
