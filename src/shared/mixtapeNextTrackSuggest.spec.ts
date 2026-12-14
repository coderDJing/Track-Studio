import { describe, expect, it } from 'vitest'
import { rankNextTrackCandidates } from './mixtapeNextTrackSuggest'

describe('mixtapeNextTrackSuggest', () => {
  it('ranks harmonically and tempo-compatible candidates highest and filters out huge BPM jumps', () => {
    const ranked = rankNextTrackCandidates({ bpm: 126, key: '8A', energy: 0.65 }, [
      { filePath: '/a.mp3', title: 'Way Too Fast', bpm: 160, key: '8A', energyScore: 0.65 },
      { filePath: '/b.mp3', title: 'Distant Key', bpm: 126, key: '3B', energyScore: 0.65 },
      { filePath: '/c.mp3', title: 'Perfect Match', bpm: 126.5, key: '8A', energyScore: 0.68 },
      { filePath: '/d.mp3', title: 'Energy Boost', bpm: 128, key: '9A', energyScore: 0.72 }
    ])
    expect(ranked.map((r) => r.title)).toEqual(['Perfect Match', 'Energy Boost', 'Distant Key'])
    expect(ranked[0].move).toBe('same')
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score)
    expect(ranked[1].move).toBe('boost')
    expect(ranked[2].move).toBe('distant')
  })

  it('recognizes half-time / double-time compatible tracks', () => {
    const ranked = rankNextTrackCandidates({ bpm: 128, key: '9A' }, [
      { filePath: '/half.mp3', title: 'Half Time Groove', bpm: 64, key: '9A' }
    ])
    expect(ranked).toHaveLength(1)
    expect(ranked[0].halfOrDouble).toBe(true)
    expect(ranked[0].bpmDiff).toBe(0)
  })
})
