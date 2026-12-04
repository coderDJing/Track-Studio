import { describe, expect, it } from 'vitest'
import { readMixtapeSampleClips, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { planArrangementMove, reverseArrangementChange } from './arrangementMove'
import { externalSampleAudio } from './externalSampleAudio'
import { resolveEntryStemIds, sampleTimelineEnd } from './timelineSampleClips'
import { resolveSampleLanePlacements } from './mixtapeSamplePlacement'

const tracks = [
  { id: 'a', start: 4, lane: 0, duration: 4, positionLockIds: ['pair'] },
  { id: 'b', start: 6, lane: 1, duration: 4, positionLockIds: ['pair'] },
  { id: 'c', start: 10, lane: 0, duration: 4 }
]
const raw: MixtapeSampleClip = {
  id: 's',
  trackId: 'b',
  kind: 'full',
  startSec: 2,
  sourceStartSec: 1,
  sourceEndSec: 3,
  gainDb: 0,
  followOffsetSec: 1
}
const linked = { ...raw, startSec: 7 }
const wav: MixtapeSampleClip = {
  id: 'wav',
  trackId: '',
  kind: 'full',
  startSec: 1,
  sourceStartSec: 0.2,
  sourceEndSec: 0.7,
  gainDb: -3,
  laneIndex: 3,
  externalSource: { filePath: '/audio/kick.wav', durationSec: 0.71 }
}
describe('arrangement group edits', () => {
  it('moves connected tracks and an independent clip by one constrained delta; linked clips follow only once', () => {
    const plan = planArrangementMove(
      tracks,
      [linked, wav],
      [raw, wav],
      new Set(['a', 'sample:s', 'sample:wav']),
      4,
      false
    )
    expect(plan.clamp(-9)).toBe(-1)
    expect(plan.clamp(5)).toBe(2)
    const change = plan.change(5)
    expect(change.positions.map((p) => p.after)).toEqual([6, 8])
    expect(change.samples.map((p) => [p.id, p.after?.startSec])).toEqual([['wav', 3]])
    expect(reverseArrangementChange(reverseArrangementChange(change))).toEqual(change)
  })
  it('rebases only the selected clip when the source stays put and retains its stored undo value', () => {
    const plan = planArrangementMove(tracks, [linked], [raw], new Set(['sample:s']), 7, false)
    expect(plan.change(2).samples).toEqual([
      { id: 's', before: raw, after: { ...linked, startSec: 9, followOffsetSec: 3 } }
    ])
  })
  it('moves a selected linked clip already pinned at zero by exactly the group delta', () => {
    const pinned = { ...raw, startSec: 0, followOffsetSec: -9 }
    const change = planArrangementMove(
      tracks,
      [pinned],
      [pinned],
      new Set(['a', 'sample:s']),
      4,
      false
    ).change(1)
    expect(change.samples[0].after).toEqual({ ...pinned, startSec: 1, followOffsetSec: -6 })
  })
  it('includes later tracks for ripple', () => {
    expect(
      planArrangementMove(tracks, [], [], new Set(['a']), 4, true)
        .change(1)
        .positions.map((p) => p.id)
    ).toEqual(['a', 'b', 'c'])
  })
})
describe('external audio in existing lanes', () => {
  it('round-trips a sub-second file and rejects external follow links and out-of-file trims', () => {
    expect(readMixtapeSampleClips([wav])).toEqual([wav])
    expect(
      readMixtapeSampleClips([
        { ...wav, followOffsetSec: 0 },
        { ...wav, sourceEndSec: 3 }
      ])
    ).toEqual([])
    expect(sampleTimelineEnd([wav], [], () => 0)).toBe(1.5)
    expect(resolveSampleLanePlacements([wav], [[], [], [], []], () => 0).get('wav')).toBe(3)
  })
  it.each([true, false])(
    'plays once, at native rate, with the trimmed offset (stem = %s)',
    (stem) => {
      const entry = externalSampleAudio(wav, stem, () => true)!.sample
      expect(entry.tempoRatio).toBe(1)
      expect(entry.duration).toBeCloseTo(0.5)
      expect(entry.sourceOffsetSec).toBeCloseTo(0.2)
      expect(entry.masterTempo).toBe(false)
      expect(entry.audioRef?.filePath).toBe(stem ? undefined : wav.externalSource!.filePath)
      expect(resolveEntryStemIds(entry, ['vocal', 'bass', 'drums', 'inst'])).toEqual(
        stem ? ['inst'] : []
      )
    }
  )
})
