// pnpm exec vitest run studioSampleVst
import { expect, it, vi } from 'vitest'
import { readMixtapeSampleClips, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import type { VstSlot } from '@shared/mixtapeVst'
import { sampleVstWindow, storeSampleVst } from './studioSampleVst'
import { prepareSampleVstEntry } from './studioSampleVstAudio'
import { quantizeSample } from './studioSampleQuantize'
import { externalSampleAudio } from './externalSampleAudio'
import { projectSampleClip, samplePlaybackEntries } from './timelineSampleClips'
import { buildTransportPlaybackSequence } from './timelineTransportPlaybackSequence'
import { resolveEntryPlaybackOffsetSourceSec } from './timelineTransportPositionMapping'

const slot: VstSlot = {
  uid: 'A'.repeat(32),
  id: 'gain',
  name: 'Gain',
  mix: 1,
  bypass: false,
  range: { start: 1, end: 5 },
  lanes: [
    {
      id: -1,
      points: [
        [1, 0],
        [5, 1]
      ]
    },
    { id: 1, points: [[0, 0.75]] }
  ]
}
const take: MixtapeSampleClip = {
  id: 'a',
  trackId: '',
  externalSource: { filePath: 'voice.wav', durationSec: 8 },
  kind: 'full',
  startSec: 62,
  sourceStartSec: 2,
  sourceEndSec: 4,
  gainDb: 0,
  studioVst: [slot]
}
const audio = (clip: MixtapeSampleClip) => externalSampleAudio(clip, false, () => true)!
it('clips blocks, interpolates boundary values and restores the complete take after untrim', () => {
  const hidden = { ...slot, id: 'hidden', range: { start: 0, end: 2 } }
  const clip = { ...take, studioVst: [hidden, slot] }
  const visible = sampleVstWindow(clip, 2)
  expect(visible).toEqual([
    {
      ...slot,
      range: { start: 0, end: 2 },
      lanes: [
        {
          id: -1,
          points: [
            [0, 0.25],
            [2, 0.75]
          ]
        },
        { id: 1, points: [[0, 0.75]] }
      ]
    }
  ])
  visible[0].bypass = true
  visible[0].lanes[1].points[0][1] = 0.2
  const next = storeSampleVst(clip, 2, visible)
  expect(next.studioVst).toEqual([
    hidden,
    { ...slot, bypass: true, lanes: [slot.lanes[0], { id: 1, points: [[2, 0.2]] }] }
  ])
  expect(readMixtapeSampleClips([next])).toEqual([next])
  expect(storeSampleVst(next, 2, []).studioVst).toEqual([hidden])
  expect(storeSampleVst(take, 2, []).studioVst).toBeUndefined()
  expect(readMixtapeSampleClips([{ ...clip, studioVst: [slot, slot] }])).toEqual([])
})
it('keeps a source insert out of copied excerpts and preserves full-track vocal echo coordinates', () => {
  const source = { ...audio(take).source, trackId: 'song', studioVst: [slot] }
  const linked = { ...take, trackId: source.trackId, externalSource: undefined }
  expect(projectSampleClip({ ...linked, studioVst: undefined }, source)?.studioVst).toBeUndefined()
  const copy = projectSampleClip(linked, source)!
  expect(copy.studioVst?.[0].range).toEqual({ start: 0, end: 2 })
  const echo = { ...source, sampleClip: true as const, echoTap: { sourceId: 'song', level: 0.5 } }
  expect(prepareSampleVstEntry(echo)).toBe(echo)
})
it('moves automation with quantized audio and seeks through the plugin in native seconds', () => {
  const grid = { beatAt: (s: number) => 2 * s, timeAt: (b: number) => b / 2 }
  const warped = quantizeSample(take, 90, grid)!
  expect(warped.studioVst?.[0].range).toEqual({ start: 0.75, end: 3.75 })
  const entry = prepareSampleVstEntry(audio(warped).sample)
  expect(resolveEntryPlaybackOffsetSourceSec(entry, 0.75)).toBeCloseTo(1)
  expect(entry.studioVst?.[0].range).toEqual({ start: 0, end: 2 })
  expect(entry.sampleVstLanes?.(sampleVstWindow(warped, 1.5))).toEqual(entry.studioVst)
  expect(quantizeSample(warped, null, grid)?.studioVst).toEqual(take.studioVst)
})
it('flattens the selected repeat occurrences and offsets echo taps inside the processed buffer', () => {
  class Buffer {
    data: Float32Array
    sampleRate: number
    numberOfChannels = 1
    constructor(opts: AudioBufferOptions) {
      this.sampleRate = opts.sampleRate
      this.data = new Float32Array(opts.length)
    }
    getChannelData() {
      return this.data
    }
  }
  vi.stubGlobal('AudioBuffer', Buffer)
  try {
    const { source } = audio(take)
    const loop = { startSec: 2, endSec: 4, repeatCount: 1 }
    const buf = new AudioBuffer({ sampleRate: 2, length: 12 })
    buf.getChannelData(0).set(Array.from({ length: 12 }, (_, i) => i + 2))
    const song = {
      ...source,
      windowOrigin: 1,
      trackDuration: 10,
      trackId: 'song',
      audioRef: { ...source.audioRef!, audioBuffer: buf },
      tempoSnapshot: { ...source.tempoSnapshot, durationSec: 10, loopSegments: [loop] },
      playbackSequence: buildTransportPlaybackSequence({
        baseDurationSec: 8,
        loopSegments: [loop],
        mapBaseLocalToSource: (t) => t
      })
    }
    const clip = {
      ...take,
      externalSource: undefined,
      trackId: 'song',
      sourceStartSec: 3,
      sourceEndSec: 6.5,
      lastBeatEcho: true as const
    }
    const raw = projectSampleClip(clip, song)!
    const [main, tap] = samplePlaybackEntries(clip, raw, 120).map(prepareSampleVstEntry)
    expect(Array.from(main.audioRef!.audioBuffer!.getChannelData(0))).toEqual([6, 7, 4, 5, 6, 7, 8])
    expect(main.playbackSequence).toBeUndefined()
    expect(main.windowOrigin).toBeUndefined()
    expect(resolveEntryPlaybackOffsetSourceSec(main, 2)).toBeCloseTo(2)
    expect(tap.sourceOffsetSec).toBeCloseTo(3)
    expect(tap.studioVst).toEqual(main.studioVst)
    expect(prepareSampleVstEntry(main)).toBe(main)
    expect(raw.audioRef?.audioBuffer).toBe(buf)
  } finally {
    vi.unstubAllGlobals()
  }
})
