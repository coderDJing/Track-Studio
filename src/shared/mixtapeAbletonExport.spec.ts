import { describe, expect, it } from 'vitest'
import { gzipSync, gunzipSync } from 'node:zlib'
import { buildAbletonLiveSetXml } from './mixtapeAbletonExport'

describe('mixtapeAbletonExport', () => {
  it('builds valid Ableton Live XML with deck lanes, sample lanes, warp markers, and fades', () => {
    const xml = buildAbletonLiveSetXml({
      projectName: 'Club Set & Live <2026>',
      masterBpm: 120,
      tracks: [
        {
          id: 't1',
          title: 'Track "A" & Intro',
          filePath: 'D:\\Music\\TrackA.wav',
          laneIndex: 0,
          startSec: 0,
          durationSec: 60,
          sourceDurationSec: 60,
          bpm: 120,
          fadeOutSec: 8
        },
        {
          id: 't2',
          title: 'Track B',
          filePath: 'D:\\Music\\TrackB.flac',
          laneIndex: 1,
          startSec: 52,
          durationSec: 60,
          sourceDurationSec: 60,
          bpm: 124,
          pitchSemitones: 2,
          fadeInSec: 8
        }
      ],
      sampleClips: [
        {
          id: 's1',
          title: 'Vocal Drop',
          filePath: 'D:\\Samples\\drop.wav',
          laneIndex: 0,
          startSec: 50,
          durationSec: 4,
          sourceStartSec: 1
        }
      ]
    })

    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>')
    expect(xml).toContain('<Annotation Value="Club Set &amp; Live &lt;2026&gt;" />')
    expect(xml).toContain('<Manual Value="120" />')
    expect(xml).toContain('<EffectiveName Value="Deck A" />')
    expect(xml).toContain('<EffectiveName Value="Deck B" />')
    expect(xml).toContain('<EffectiveName Value="Sample 1" />')
    expect(xml).toContain('<Name Value="Track &quot;A&quot; &amp; Intro" />')
    expect(xml).toContain('<Path Value="D:/Music/TrackA.wav" />')
    expect(xml).toContain('<CurrentStart Value="104" />')
    expect(xml).toContain('<PitchCoarse Value="2" />')
    expect(xml).toContain('<FadeOutLength Value="16" />')
    expect(xml).toContain('<FadeInLength Value="16" />')
    expect(xml).toContain('<ClipFadesAreEnabled Value="true" />')

    // Verify gzip roundtrip (standard .als format)
    const compressed = gzipSync(Buffer.from(xml, 'utf8'))
    expect(gunzipSync(compressed).toString('utf8')).toBe(xml)
  })
})
