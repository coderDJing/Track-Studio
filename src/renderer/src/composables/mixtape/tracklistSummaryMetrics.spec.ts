import { describe, expect, it } from 'vitest'
import {
  computeTracklistMixHealthSummary,
  computeTracklistStemProgressSummary,
  findAdjacentAlertTrackId,
  resolveTracklistRowStepIndex
} from './tracklistSummaryMetrics'
import type { MixtapeTrack } from './types'

describe('tracklistSummaryMetrics', () => {
  it('summarizes BPM range, harmonic match ratio, and average energy', () => {
    const summary = computeTracklistMixHealthSummary([
      { track: { bpm: 124, originalBpm: 124, energyScore: 0.6 } },
      { track: { bpm: 126, originalBpm: 126, energyScore: 0.8 }, move: 'adjacent' },
      { track: { bpm: 128, originalBpm: 128, energyScore: 0.7 }, move: 'distant' }
    ])
    expect(summary).toEqual({
      bpmRangeText: '124–128 BPM',
      avgBpmText: '126',
      harmonicMatches: 1,
      harmonicTotal: 2,
      harmonicPct: 50,
      avgEnergyPct: 70
    })
  })

  it('summarizes missing and running stem progress while deduplicating idle paths', () => {
    const tracks = [
      {
        id: 't1',
        filePath: '/a.mp3',
        stemStatus: 'ready',
        stemVocalPath: '/v.wav',
        stemInstPath: '/i.wav',
        stemBassPath: '/b.wav',
        stemDrumsPath: '/d.wav'
      },
      { id: 't2', filePath: '/b.mp3', stemStatus: 'running' },
      { id: 't3', filePath: '/c.mp3', stemStatus: 'idle' },
      { id: 't4', filePath: '/c.mp3', stemStatus: 'idle' }
    ] as unknown as MixtapeTrack[]
    const summary = computeTracklistStemProgressSummary(tracks, { t2: { percent: 60 } })
    expect(summary).toEqual({
      total: 4,
      missingCount: 3,
      pendingCount: 1,
      percent: 40,
      idlePaths: ['/c.mp3']
    })
  })

  it('cycles forward and backward across alert rows', () => {
    const rows = [
      { track: { id: 'a' }, hasAlert: false },
      { track: { id: 'b' }, hasAlert: true },
      { track: { id: 'c' }, hasAlert: false },
      { track: { id: 'd' }, hasAlert: true }
    ]
    expect(findAdjacentAlertTrackId(rows, 'a', 1)).toBe('b')
    expect(findAdjacentAlertTrackId(rows, 'b', 1)).toBe('d')
    expect(findAdjacentAlertTrackId(rows, 'd', 1)).toBe('b')
    expect(findAdjacentAlertTrackId(rows, 'b', -1)).toBe('d')
  })

  it('resolves single-row, bracket, PageUp/PageDown, and Home/End row navigation indices', () => {
    expect(
      resolveTracklistRowStepIndex({ total: 20, currentIdx: 3, key: 'PageDown', code: 'PageDown' })
    ).toBe(11)
    expect(
      resolveTracklistRowStepIndex({ total: 20, currentIdx: 3, key: 'PageUp', code: 'PageUp' })
    ).toBe(0)
    expect(
      resolveTracklistRowStepIndex({ total: 5, currentIdx: 1, key: ']', code: 'BracketRight' })
    ).toBe(2)
    expect(
      resolveTracklistRowStepIndex({ total: 5, currentIdx: -1, key: 'End', code: 'End' })
    ).toBe(4)
  })
})
