import { it, expect } from 'vitest'
import { sampleRowLayout, splitSampleWaveform, waveformSources } from './studioSampleViews'
import { externalSampleAudio } from './externalSampleAudio'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { LANE_GAP } from './constants'
const clip: MixtapeSampleClip = {
  id: 'loop',
  kind: 'full',
  trackId: '',
  gainDb: 0,
  sourceStartSec: 0,
  sourceEndSec: 1,
  startSec: 0,
  externalSource: { filePath: 'file.wav', durationSec: 1 }
}
it('only expands the tallest view on each visible row, including sparse sample lanes and input', () => {
  const layout = sampleRowLayout(
    [2, 4, 9, 10],
    new Map([
      ['a', 2],
      ['b', 2],
      ['c', 9],
      ['d', 6]
    ]),
    new Map([
      ['a', 'pair'],
      ['b', 'stems'],
      ['c', 'pair'],
      ['d', 'stems']
    ])
  )
  expect(layout.extra).toBe(96)
  expect(layout.metrics.get(4)).toEqual({ top: 94 + LANE_GAP, height: 30 })
  expect(layout.metrics.get(10)).toEqual({ top: 94 + 30 + 62 + 3 * LANE_GAP, height: 30 })
})
it('requests one aligned window and measures backing peaks after summing the three instruments', () => {
  const { clips } = waveformSources(clip, true, false)
  expect(clips.map((c) => c.kind)).toEqual(['vocal', 'inst', 'drums', 'bass'])
  expect(clip.kind).toBe('full')
  const sample = externalSampleAudio(clip, false, () => true)!.sample
  sample.stemAudioById = {}
  for (const kind of ['vocal', 'drums', 'bass', 'inst'] as const) {
    const gain = { vocal: 0.5, drums: 0.25, bass: -0.25, inst: 0.125 }[kind]
    const buffer: AudioBuffer = {
      duration: 1,
      length: 100,
      copyFromChannel: () => {
        throw Error('unexpected read')
      },
      copyToChannel: () => {
        throw Error('unexpected write')
      },
      sampleRate: 100,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array(100).fill(gain)
    }
    sample.stemAudioById[kind] = {
      stemId: kind,
      decodeMode: 'ipc',
      filePath: kind,
      audioBuffer: buffer
    }
  }
  expect(splitSampleWaveform(clip, sample, 1, 'pair')).toEqual([0.5, 0.125])
  expect(splitSampleWaveform(clip, sample, 1, 'stems')).toEqual([0.5, 0.25, 0.25, 0.125])
})
