import { describe, expect, it } from 'vitest'
import { buildSetJourneyGraph } from './setJourneyGraph'

describe('setJourneyGraph', () => {
  it('returns null when fewer than 2 tracks exist', () => {
    expect(buildSetJourneyGraph([])).toBeNull()
    expect(
      buildSetJourneyGraph([{ id: 't1', order: 1, title: 'A', bpm: 124, key: '8A' }])
    ).toBeNull()
  })

  it('computes BPM and energy polylines and coordinates across tracks', () => {
    const model = buildSetJourneyGraph([
      { id: 't1', order: 1, title: 'Warmup', bpm: 120, key: '8A', energy: 0.35 },
      { id: 't2', order: 2, title: 'Build', bpm: 124, key: '9A', energy: 0.65 },
      { id: 't3', order: 3, title: 'Peak', bpm: 128, key: '9A', energy: 0.92, hasAlert: true }
    ])
    expect(model).not.toBeNull()
    expect(model?.minBpm).toBe(120)
    expect(model?.maxBpm).toBe(128)
    expect(model?.hasEnergy).toBe(true)
    expect(model?.nodes).toHaveLength(3)
    // Higher BPM maps to smaller SVG y coordinate (higher visually)
    expect(model!.nodes[2].bpmY).toBeLessThan(model!.nodes[0].bpmY)
    expect(model!.nodes[2].energyY!).toBeLessThan(model!.nodes[0].energyY!)
    expect(model?.energyArea.split(' ').length).toBe(5)
  })
})
