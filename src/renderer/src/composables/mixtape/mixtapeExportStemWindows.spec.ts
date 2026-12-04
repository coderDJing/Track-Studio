import { describe, expect, it, vi } from 'vitest'
import {
  exportSourceWindows,
  prepareExportVoice,
  stemAutomationSpans
} from './mixtapeExportStemWindows'
import { externalSampleAudio } from './externalSampleAudio'
import type { RenderPart, StreamOptions } from './mixtapeStreamRender'
import { buildTransportPlaybackSequence } from './timelineTransportPlaybackSequence'
import { stemBusLevels } from './timelineStemResidual'

vi.mock('./mixtapeStreamRender', () => ({ streamCommand: vi.fn() }))

const { source } = externalSampleAudio(
  {
    id: 'clip',
    trackId: '',
    kind: 'full',
    startSec: 0,
    sourceStartSec: 0,
    sourceEndSec: 60,
    gainDb: 0,
    externalSource: { filePath: '/a.wav', durationSec: 60 }
  },
  true,
  () => true
)!
const part: RenderPart = {
  entry: { ...source, startSec: 10, windowSource: '/a.wav' },
  start: 10,
  end: 70,
  sampleRate: 48000,
  targets: []
}
const options: StreamOptions = {
  id: 'example',
  shouldAbort: () => false,
  onProgress: () => {},
  destination: { outputPath: '/tmp', outputFilename: 'mix', outputFormat: 'wav' }
}

describe('master export stem windows', () => {
  it('keeps equal automated faders on the original bus without a model request', async () => {
    const gain = (_entry: typeof source, _stem: string, offset: number) => offset / 60
    const result = await prepareExportVoice(part, options, 'ultra', gain)
    expect(result.entry.originalOnly).toBe(true)
    expect(result.entry.audioRef).toBe(source.audioRef)
    expect(stemBusLevels(['original'], () => 0.38)).toEqual([0.38])
  })
  it('separates just the two affected ranges with context for automation and stretching', () => {
    const spans = stemAutomationSpans(part, (_, id, t) =>
      id === 'vocal' && ((t >= 10 && t < 12) || (t >= 40 && t < 42)) ? 0 : 1
    )
    expect(exportSourceWindows(part, spans)).toEqual([
      { start: 8, end: 14 },
      { start: 38, end: 44 }
    ])
  })
  it('uses the scheduled speed and seeks relative to the source offset', () => {
    const faster = {
      ...part,
      entry: { ...part.entry, sourceOffsetSec: 4 },
      targets: [{ time: 10, value: 2, timeConstant: 0.04 }]
    }
    const [window] = exportSourceWindows(faster, [{ start: 10, end: 12 }])
    expect(window).toEqual({ start: 22, end: 29 })
  })
  it('maps repeated sample occurrences back to the same source audio', () => {
    const sample = {
      ...source,
      startSec: 10,
      duration: 1,
      localStartSec: 6,
      sampleClip: true as const,
      playbackSequence: buildTransportPlaybackSequence({
        baseDurationSec: 60,
        loopSegments: [{ startSec: 2, endSec: 4, repeatCount: 2 }],
        mapBaseLocalToSource: (s) => s
      })
    }
    const slice = { ...part, entry: sample }
    expect(
      exportSourceWindows(
        slice,
        stemAutomationSpans(slice, () => 1)
      )
    ).toEqual([{ start: 1, end: 4 }])
  })
  it('reuses existing separated assets and leaves full-mix sample clips on their own source', async () => {
    const ready = { ...part, entry: { ...source, windowSource: undefined } }
    expect(
      await prepareExportVoice(ready, options, 'quality', (_, id) => Number(id === 'bass'))
    ).toBe(ready)
    const clip = { ...part, entry: { ...source, sampleClip: true as const } }
    expect(await prepareExportVoice(clip, options, 'ultra', () => 1)).toBe(clip)
  })
})

it('exports an isolated external clip using only its trimmed frames at a late source offset', async () => {
  const clip = {
    id: 'late',
    trackId: '',
    kind: 'drums' as const,
    gainDb: -3,
    sourceStartSec: 3600,
    sourceEndSec: 3602,
    startSec: 14,
    externalSource: { filePath: '/long.wav', durationSec: 7200 }
  }
  const entry = externalSampleAudio(clip, true, () => true, true)!.sample
  const { streamCommand } = await import('./mixtapeStreamRender')
  vi.mocked(streamCommand).mockImplementation(async (_id, _action, args) => {
    const { start, end, profile } = args!.window as { start: number; end: number; profile: string }
    expect([start, end, profile]).toEqual([3598, 3604, 'quality'])
    const data = new Float32Array(2 * 44100 * (end - start)).fill(0.25)
    return { drums: new Uint8Array(data.buffer) }
  })
  class TestBuffer {
    channels: Float32Array[]
    constructor(readonly options: AudioBufferOptions) {
      this.channels = Array.from(
        { length: options.numberOfChannels ?? 1 },
        () => new Float32Array(options.length)
      )
    }
    getChannelData(channel: number) {
      return this.channels[channel]
    }
  }
  vi.stubGlobal('AudioBuffer', TestBuffer)
  try {
    const result = await prepareExportVoice(
      { ...part, entry, start: 14, end: 16 },
      options,
      'quality',
      () => 1
    )
    expect(result.entry.windowOrigin).toBe(3599)
    const buffers = result.entry.stemAudioById!
    expect(Object.keys(buffers)).toEqual(['drums'])
    expect(buffers.drums!.audioBuffer!.getChannelData(0)).toHaveLength(44100 * 4)
    expect(buffers.drums!.audioBuffer!.getChannelData(1)[44100]).toBe(0.25)
  } finally {
    vi.unstubAllGlobals()
  }
})
