import { describe, expect, it } from 'vitest'
import {
  classifyDuplicateDuration,
  compareDuplicateKeep,
  recommendDuplicateKeep,
  parseHealthDurationSeconds
} from './collectionHealthRank'
import type { CollectionHealthQuality } from './collectionHealth'

describe('曲库体检重复分级', () => {
  it('解析分秒和时分秒', () => {
    expect(parseHealthDurationSeconds('03:30')).toBe(210)
    expect(parseHealthDurationSeconds('1:02:03')).toBe(3723)
    expect(parseHealthDurationSeconds('')).toBeNull()
    expect(parseHealthDurationSeconds('abc')).toBeNull()
  })

  it('按时长极差分成确定、可能和版本', () => {
    expect(classifyDuplicateDuration(['03:30', '03:30'])).toEqual({
      confidence: 'sure',
      durationSpreadSeconds: 0
    })
    expect(classifyDuplicateDuration(['03:30', '03:31']).confidence).toBe('sure')
    expect(classifyDuplicateDuration(['03:30', '03:32']).confidence).toBe('likely')
    expect(classifyDuplicateDuration(['03:30', '03:34']).confidence).toBe('versions')
    expect(classifyDuplicateDuration(['03:30', undefined])).toEqual({
      confidence: 'likely',
      durationSpreadSeconds: null
    })
  })

  it('无损优先于更高码率的有损文件', () => {
    const flac = { fileName: 'song.flac', bitrate: 900, size: 20 }
    const mp3 = { fileName: 'song.mp3', bitrate: 320, size: 8 }
    expect(compareDuplicateKeep(flac, mp3)).toBeLessThan(0)
    expect(compareDuplicateKeep(mp3, flac)).toBeGreaterThan(0)
    expect(
      compareDuplicateKeep(
        { fileName: 'a.mp3', bitrate: 320, size: 5 },
        { fileName: 'b.mp3', bitrate: 192, size: 9 }
      )
    ).toBeLessThan(0)
  })
})

describe('体检保留建议', () => {
  const checked = (checks: CollectionHealthQuality['checks'], bitrate = 320) => ({
    bitrate,
    quality: {
      overall: checks.some((c) => c.verdict === 'fail') ? 'suspicious' : 'looksOk',
      checks,
      cutoffHz: null
    } satisfies CollectionHealthQuality
  })
  const cleanLossless = checked([
    { kind: 'fakeLossless', verdict: 'pass', messageCode: 'losslessLooksOk' }
  ])
  const mp3 = checked([{ kind: 'fakeHighBitrate', verdict: 'pass', messageCode: 'lossyLooksOk' }])
  const transcode = checked([
    { kind: 'fakeLossless', verdict: 'fail', messageCode: 'losslessLikelyTranscode' }
  ])

  it('keeps the specs default only until the first measurement', () => {
    expect(recommendDuplicateKeep([{}, {}])).toEqual({ reason: 'specs', index: 0 })
    expect(recommendDuplicateKeep([{}, mp3])).toEqual({ reason: 'partial', index: null })
    expect(recommendDuplicateKeep([mp3, { qualityFailed: true }])).toEqual({
      reason: 'failed',
      index: null
    })
    const unsure = { quality: { ...mp3.quality, overall: 'inconclusive' as const } }
    expect(recommendDuplicateKeep([unsure, cleanLossless]).index).toBeNull()
  })

  it('prefers a verified lossless copy or a clear high-bitrate copy to a suspected transcode', () => {
    expect(recommendDuplicateKeep([transcode, mp3])).toEqual({ reason: 'cleaner', index: 1 })
    expect(recommendDuplicateKeep([transcode, cleanLossless])).toEqual({
      reason: 'lossless',
      index: 1
    })
  })

  it('does not rank equally clean copies, low-bitrate files, only padded depth or all-suspect groups', () => {
    expect(recommendDuplicateKeep([cleanLossless, cleanLossless]).index).toBeNull()
    expect(recommendDuplicateKeep([cleanLossless, mp3]).index).toBeNull()
    expect(recommendDuplicateKeep([mp3, transcode, cleanLossless]).index).toBeNull()
    expect(recommendDuplicateKeep([transcode, { ...mp3, bitrate: 128 }]).index).toBeNull()
    const padded = checked([
      { kind: 'fake24Bit', verdict: 'fail', messageCode: 'bitDepthLikelyPadded' }
    ])
    expect(recommendDuplicateKeep([mp3, padded]).index).toBeNull()
    expect(recommendDuplicateKeep([transcode, transcode]).index).toBeNull()
  })
})
