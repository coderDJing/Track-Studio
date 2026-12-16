import { describe, expect, it } from 'vitest'
import { buildMixtapeExportFlightCheck } from './mixtapeExportFlightCheck'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack } from './types'

function makeTrack(
  id: string,
  mixOrder: number,
  overrides: Partial<MixtapeTrack> = {}
): MixtapeTrack {
  return {
    id,
    mixOrder,
    filePath: `D:/music/${id}.mp3`,
    originPath: `D:/music/${id}.mp3`,
    duration: '01:00',
    title: `Track ${id.toUpperCase()}`,
    artist: 'DJ',
    bpm: 128,
    originalBpm: 128,
    ...overrides
  }
}

describe('mixtapeExportFlightCheck', () => {
  it('detects missing files, excessive BPM stretch, unready stems, timeline gaps, and review flags', () => {
    const t1 = makeTrack('a', 0, {
      bpm: 142,
      originalBpm: 128, // +10.9% > 8%
      vocalEnvelope: [{ sec: 0, gain: 0.4 }] // stem automation without stemStatus: 'ready'
    })
    const t2 = makeTrack('b', 1)
    const t3 = makeTrack('c', 2, { fileMissing: true })

    const row: TransitionDirectoryRow = {
      start: 40,
      end: 48,
      items: [
        {
          track: t1,
          laneIndex: 0,
          startSec: 0,
          endSec: 48,
          widthPx: 480,
          offsetPx: 0
        },
        {
          track: t2,
          laneIndex: 1,
          startSec: 65,
          endSec: 125,
          widthPx: 600,
          offsetPx: 650
        }
      ] as unknown as TransitionDirectoryRow['items'],
      keys: ['8A', '8A'],
      bpms: [142, 128],
      compatible: true
    }

    const report = buildMixtapeExportFlightCheck({
      tracks: [t1, t2, t3],
      layoutItems: [
        { track: t1, startSec: 0 },
        { track: t2, startSec: 65 }, // 60 -> 65 = 5.0s gap
        { track: t3, startSec: 120 }
      ],
      studioRows: [row],
      isStemMixMode: false,
      resolveTrackDurationSeconds: () => 60,
      resolveTrackSourceDurationSeconds: () => 60,
      hasReviewFlag: (ids) => ids.includes('a') && ids.includes('b')
    })

    expect(report.missingCount).toBe(1)
    expect(report.stretchCount).toBe(1)
    expect(report.unreadyStemCount).toBe(1)
    expect(report.unreadyStemFilePaths).toEqual(['D:/music/a.mp3'])
    expect(report.gapCount).toBe(1)
    expect(report.reviewFlagCount).toBe(1)
    expect(report.issues[0].kind).toBe('missing')
    expect(report.issues[0].severity).toBe('error')
    expect(report.issues.map((item) => item.kind)).toEqual(
      expect.arrayContaining(['missing', 'bpmStretch', 'unreadyStem', 'gap', 'reviewFlag'])
    )
  })

  it('suppresses false-positive gap warnings when a voiceover/sample clip bridges consecutive tracks and detects global BPM envelope ramps', () => {
    const t1 = makeTrack('a', 0, { bpm: 120, originalBpm: 120 })
    const t2 = makeTrack('b', 1, { bpm: 120, originalBpm: 120 })

    const report = buildMixtapeExportFlightCheck({
      tracks: [t1, t2],
      layoutItems: [
        { track: t1, startSec: 0 }, // 0..60
        { track: t2, startSec: 68 } // 68..128 (8s track interval bridged by voiceover 58..70)
      ],
      sampleSpans: [{ startSec: 58, endSec: 70 }],
      globalBpmEnvelope: [
        { sec: 0, bpm: 120 },
        { sec: 100, bpm: 136 } // +13.3% > 8% during t2!
      ],
      studioRows: [],
      resolveTrackDurationSeconds: () => 60,
      resolveTrackSourceDurationSeconds: () => 60
    })

    expect(report.gapCount).toBe(0)
    expect(report.stretchCount).toBe(1)
    expect(report.issues).toHaveLength(1)
    expect(report.issues[0]).toMatchObject({
      kind: 'bpmStretch',
      trackId: 'b'
    })
  })

  it('returns zero issues for a clean ready project', () => {
    const t1 = makeTrack('a', 0, {
      stemStatus: 'ready',
      stemVocalPath: 'D:/stems/a-vocal.wav',
      stemInstPath: 'D:/stems/a-inst.wav',
      stemBassPath: 'D:/stems/a-bass.wav',
      stemDrumsPath: 'D:/stems/a-drums.wav'
    })
    const t2 = makeTrack('b', 1, {
      bpm: 130,
      originalBpm: 128, // +1.56% <= 8%
      stemStatus: 'ready',
      stemVocalPath: 'D:/stems/b-vocal.wav',
      stemInstPath: 'D:/stems/b-inst.wav',
      stemBassPath: 'D:/stems/b-bass.wav',
      stemDrumsPath: 'D:/stems/b-drums.wav'
    })

    const report = buildMixtapeExportFlightCheck({
      tracks: [t1, t2],
      layoutItems: [
        { track: t1, startSec: 0 },
        { track: t2, startSec: 48 }
      ],
      studioRows: [],
      isStemMixMode: true,
      resolveTrackDurationSeconds: () => 60,
      resolveTrackSourceDurationSeconds: () => 60
    })

    expect(report.issues).toEqual([])
    expect(report.clashCount).toBe(0)
    expect(report.gapCount).toBe(0)
    expect(report.missingCount).toBe(0)
    expect(report.stretchCount).toBe(0)
    expect(report.unreadyStemCount).toBe(0)
    expect(report.reviewFlagCount).toBe(0)
  })
})
