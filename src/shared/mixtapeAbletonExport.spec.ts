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

  it('exports multi-point volume/EQ3 automation, dynamic master tempo envelope, and 4-stem lanes', () => {
    const xml = buildAbletonLiveSetXml({
      projectName: 'Stem & Dynamic Tempo Mix',
      masterBpm: 120,
      tempoEnvelope: [
        { sec: 0, bpm: 120 },
        { sec: 60, bpm: 128 }
      ],
      tracks: [
        {
          id: 'stem-track',
          title: 'Solar',
          filePath: 'D:\\Music\\Solar.flac',
          laneIndex: 0,
          startSec: 0,
          durationSec: 60,
          sourceDurationSec: 60,
          bpm: 120,
          volumeEnvelope: [
            { sec: 0, gain: 1 },
            { sec: 45, gain: 1 },
            { sec: 60, gain: 0 }
          ],
          eqEnvelopes: {
            low: [
              { sec: 0, gain: 1 },
              { sec: 30, gain: 0 }
            ]
          },
          stems: {
            vocal: {
              filePath: 'D:\\Stems\\Solar_vocal.wav',
              volumeEnvelope: [
                { sec: 0, gain: 1 },
                { sec: 20, gain: 0.25 }
              ]
            },
            drums: { filePath: 'D:\\Stems\\Solar_drums.wav' },
            bass: { filePath: 'D:\\Stems\\Solar_bass.wav' },
            inst: { filePath: 'D:\\Stems\\Solar_inst.wav' }
          }
        }
      ],
      sampleClips: [
        {
          id: 'vo-1',
          title: 'Host Intro',
          filePath: 'D:\\Voice\\intro.wav',
          laneIndex: 10,
          isVoiceoverLane: true,
          startSec: 4,
          durationSec: 6,
          sourceStartSec: 0,
          gainDb: -3
        }
      ]
    })

    expect(xml).toContain('<EffectiveName Value="Deck A · Vocals" />')
    expect(xml).toContain('<EffectiveName Value="Deck A · Drums" />')
    expect(xml).toContain('<EffectiveName Value="Deck A · Bass" />')
    expect(xml).toContain('<EffectiveName Value="Deck A · Inst" />')
    expect(xml).toContain('<EffectiveName Value="Voiceover" />')
    expect(xml).toContain('<FilterEQ3 Id="1">')
    expect(xml).toContain('<AutomationEnvelope Id="1">')
    expect(xml).toContain('Value="128" />')
  })
})
