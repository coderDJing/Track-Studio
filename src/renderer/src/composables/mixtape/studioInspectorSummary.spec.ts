import { describe, expect, it } from 'vitest'
import {
  detectInspectorCategoryEdits,
  summarizeInspectorTransitionMeta
} from './studioInspectorSummary'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack } from './types'

function makeTrack(overrides: Partial<MixtapeTrack> & { id: string }): MixtapeTrack {
  return {
    title: overrides.id,
    filePath: `/${overrides.id}.mp3`,
    mixOrder: 1,
    bpm: 128,
    originalBpm: 128,
    ...overrides
  } as MixtapeTrack
}

function makeRow(overrides: Partial<TransitionDirectoryRow> = {}): TransitionDirectoryRow {
  const trackA = makeTrack({ id: 'a', energyScore: 0.52 })
  const trackB = makeTrack({ id: 'b', energyScore: 0.71 })
  return {
    start: 120,
    end: 136,
    bpms: [128, 128],
    keys: ['8A', '9A'],
    compatible: true,
    items: [
      { track: trackA, startSec: 0, laneIndex: 0, startX: 0, width: 100 },
      { track: trackB, startSec: 120, laneIndex: 1, startX: 80, width: 100 }
    ],
    ...overrides
  }
}

describe('studioInspectorSummary', () => {
  it('summarizes BPM, harmonic keys, overlap time, and energy lift trend', () => {
    const meta = summarizeInspectorTransitionMeta(makeRow())
    expect(meta.overlapSec).toBe(16)
    expect(meta.overlapText).toBeTruthy()
    expect(meta.bpmText).toBe('128 BPM')
    expect(meta.bpmWarn).toBe(false)
    expect(meta.keyText).toBe('8A → 9A')
    expect(meta.energyTrend).toBe('lift')
    expect(meta.energyText).toBe('52% → 71% ↑')
    expect(meta.compatible).toBe(true)
  })

  it('flags large BPM gaps and cooling energy transitions', () => {
    const trackA = makeTrack({ id: 'a', energyScore: 0.8 })
    const trackB = makeTrack({ id: 'b', energyScore: 0.62 })
    const meta = summarizeInspectorTransitionMeta(
      makeRow({
        bpms: [120, 134],
        keys: ['5A', '5A'],
        compatible: false,
        items: [
          { track: trackA, startSec: 0, laneIndex: 0, startX: 0, width: 100 },
          { track: trackB, startSec: 120, laneIndex: 1, startX: 80, width: 100 }
        ]
      })
    )
    expect(meta.bpmText).toBe('120 → 134 BPM')
    expect(meta.bpmWarn).toBe(true)
    expect(meta.keyText).toBe('5A')
    expect(meta.energyTrend).toBe('cool')
    expect(meta.energyText).toBe('80% → 62% ↓')
    expect(meta.compatible).toBe(false)
  })

  it('detects curve, stem, and transition FX category edits independently', () => {
    const clean = detectInspectorCategoryEdits(makeRow())
    expect(clean).toEqual({ curves: false, stems: false, effects: false })

    const trackA = makeTrack({
      id: 'a',
      lowEnvelope: [
        { sec: 0, gain: 1 },
        { sec: 128, gain: 0.2 }
      ],
      studioTransitionFx: { b: ['echo'] }
    })
    const trackB = makeTrack({
      id: 'b',
      vocalEnvelope: [
        { sec: 0, gain: 0 },
        { sec: 16, gain: 1 }
      ]
    })
    const edited = detectInspectorCategoryEdits(
      makeRow({
        items: [
          { track: trackA, startSec: 0, laneIndex: 0, startX: 0, width: 100 },
          { track: trackB, startSec: 120, laneIndex: 1, startX: 80, width: 100 }
        ]
      })
    )
    expect(edited).toEqual({ curves: true, stems: true, effects: true })
  })
})
