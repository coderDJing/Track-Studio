import { describe, expect, it } from 'vitest'
import {
  assessConversionQualityRisk,
  collectConversionQualityRisks
} from './audioConversionQuality'

describe('audio conversion quality guard', () => {
  it('does not warn for lossless to lossy exports', () => {
    expect(
      assessConversionQualityRisk({
        filePath: 'C:/music/track.flac',
        targetFormat: 'mp3',
        targetBitrateKbps: 320
      })
    ).toEqual([])
    expect(
      assessConversionQualityRisk({
        filePath: 'C:/music/track.wav',
        targetFormat: 'mp3',
        targetBitrateKbps: 320
      })
    ).toEqual([])
  })

  it('warns for lossy-to-lossy converts and keeps same-format silent', () => {
    expect(
      assessConversionQualityRisk({
        filePath: 'C:/music/track.mp3',
        targetFormat: 'aac',
        sourceBitrateKbps: 320,
        targetBitrateKbps: 320
      })
    ).toEqual(['lossyToLossy', 'bitrateNotHigher'])
    expect(
      assessConversionQualityRisk({
        filePath: 'C:/music/track.mp3',
        targetFormat: 'mp3',
        sourceBitrateKbps: 320,
        targetBitrateKbps: 256
      })
    ).toEqual([])
  })

  it('adds bitrate warnings only when both sides are known', () => {
    expect(
      assessConversionQualityRisk({
        filePath: 'C:/music/track.mp3',
        targetFormat: 'aac',
        sourceBitrateKbps: 320,
        targetBitrateKbps: 256
      })
    ).toEqual(['lossyToLossy', 'bitrateNotHigher'])
    expect(
      assessConversionQualityRisk({
        filePath: 'C:/music/track.mp3',
        targetFormat: 'aac',
        targetBitrateKbps: 256
      })
    ).toEqual(['lossyToLossy'])
    expect(
      assessConversionQualityRisk({
        filePath: 'C:/music/track.mp3',
        targetFormat: 'aac',
        sourceBitrateKbps: 192,
        targetBitrateKbps: 320
      })
    ).toEqual(['lossyToLossy'])
  })

  it('treats m4a/mp4 targets as lossy encodes', () => {
    expect(
      assessConversionQualityRisk({
        filePath: 'C:/music/track.mp3',
        targetFormat: 'm4a',
        sourceBitrateKbps: 320,
        targetBitrateKbps: 256
      })
    ).toEqual(['lossyToLossy', 'bitrateNotHigher'])
  })

  it('does not scare on ambiguous containers without a lossy probe', () => {
    expect(
      assessConversionQualityRisk({
        filePath: 'C:/music/track.m4a',
        targetFormat: 'mp3',
        targetBitrateKbps: 320
      })
    ).toEqual([])
    expect(
      assessConversionQualityRisk({
        filePath: 'C:/music/track.m4a',
        targetFormat: 'mp3',
        sourceLossy: false,
        targetBitrateKbps: 320
      })
    ).toEqual([])
    expect(
      assessConversionQualityRisk({
        filePath: 'C:/music/track.m4a',
        targetFormat: 'mp3',
        sourceLossy: true,
        sourceBitrateKbps: 256,
        targetBitrateKbps: 256
      })
    ).toEqual(['lossyToLossy', 'bitrateNotHigher'])
  })

  it('collects only risky files for a batch summary', () => {
    expect(
      collectConversionQualityRisks(['C:/music/a.flac', 'C:/music/b.mp3', 'C:/music/c.mp3'], {
        targetFormat: 'aac',
        bitrateKbps: 320
      })
    ).toEqual([
      { filePath: 'C:/music/b.mp3', reasons: ['lossyToLossy'] },
      { filePath: 'C:/music/c.mp3', reasons: ['lossyToLossy'] }
    ])
    expect(
      collectConversionQualityRisks(
        ['C:/music/a.flac', 'C:/music/b.mp3', 'C:/music/c.mp3'],
        { targetFormat: 'aac', bitrateKbps: 256 },
        new Map([
          ['C:/music/b.mp3', { sourceBitrateKbps: 320 }],
          ['C:/music/c.mp3', { sourceBitrateKbps: 192 }]
        ])
      )
    ).toEqual([
      { filePath: 'C:/music/b.mp3', reasons: ['lossyToLossy', 'bitrateNotHigher'] },
      { filePath: 'C:/music/c.mp3', reasons: ['lossyToLossy'] }
    ])
  })
})
