import { mixtapeChapterInputs } from './mixtapeChapterEntry'
import { buildMixCueSheet } from '@shared/mixtapeCueSheet'
import { describe, expect, it } from 'vitest'
import type { DjStudioTrack } from '@shared/mixtapeDjStudio'
import { buildDjStudioArrangement } from '@shared/djStudioArrangement'
import { sampleVolumeAt } from '@shared/mixtapeSampleVolume'
import { externalSampleAudio } from './externalSampleAudio'
import {
  resolveTransportEntryPlaybackRate,
  resolveTransportEntryTimeMap
} from './timelineTransportPlaybackRate'

function track(key: string, bpm: number, entry: number, exit: number): DjStudioTrack {
  const beat = 60 / bpm
  return {
    key,
    location: key,
    audio: {
      filePath: key + '.wav',
      title: key,
      artist: '',
      duration: '0:12',
      durationSec: 24 * beat
    },
    hotCues: [],
    memoryCues: [],
    edit: {
      beats: Array.from({ length: 24 }, (_, index) => ({
        time: index * beat,
        duration: beat,
        index
      })),
      entry,
      exit,
      tempo: bpm,
      gain: 0,
      omissions: [],
      transition: {
        beats: 4,
        rampStart: 0.5,
        rampEnd: 1,
        sides: [{}, {}],
        effects: [
          { name: 'AE_CrossFade', params: { range: 0.5 } },
          { name: 'AE_Bass_Swap', params: { effectCenter: 0.5 } }
        ]
      }
    }
  }
}
const ids = () => {
  let i = 0
  return () => String(++i)
}

describe('DJ.Studio arrangement', () => {
  it('places each occurrence independently, trims both sources and maps crossfade and bass swap to editable points', () => {
    const a = track('same', 120, 4, 8),
      b = track('same', 120, 6, 16)
    const [out, incoming] = buildDjStudioArrangement([a, b], ids())!.clips
    expect([out.startSec, out.sourceStartSec, out.sourceEndSec]).toEqual([0, 0, 6])
    expect([incoming.startSec, incoming.sourceStartSec, incoming.sourceEndSec]).toEqual([4, 3, 12])
    expect(out.externalSource?.warp).toBeUndefined()
    expect(sampleVolumeAt(incoming.volumePoints!, 3)).toBe(-20)
    expect(sampleVolumeAt(incoming.volumePoints!, 4)).toBe(0)
    expect(sampleVolumeAt(out.volumePoints!, 5)).toBe(0)
    expect(sampleVolumeAt(out.volumePoints!, 6)).toBe(-20)
    expect(sampleVolumeAt(out.eqPoints!.low!, 5.1)).toBeCloseTo(-28, 1)
    expect(sampleVolumeAt(incoming.eqPoints!.low!, 4.1)).toBe(0)
  })
  it('locks unequal source tempos to the same project beat in playback, waveform and export for either mode', () => {
    const a = track('A', 120, 0, 8),
      b = track('B', 150, 3, 16)
    a.edit!.fixedTempo = b.edit!.fixedTempo = 100
    const clips = buildDjStudioArrangement([a, b], ids())!.clips
    for (const stem of [true, false])
      for (const [i, clip] of clips.entries()) {
        const entry = externalSampleAudio(clip, stem, () => true)!.sample
        const map = resolveTransportEntryTimeMap(entry),
          beat = i ? 0.4 : 0.5
        expect(entry.masterTempo).toBe(true)
        expect(entry.startSec).toBeCloseTo(i ? 4.8 : 0)
        expect(map.mapLocalToSource(entry.localStartSec + 1.2)).toBeCloseTo(
          (i ? 1.2 : 0) + 2 * beat,
          4
        )
        expect(resolveTransportEntryPlaybackRate(entry, entry.localStartSec + 0.5)).toBeCloseTo(
          beat / 0.6
        )
      }
  })
  it('uses the same transition beat clock on each side of a tempo glide and splits discontinuous source beats', () => {
    const a = track('A', 120, 0, 8),
      b = track('B', 150, 2, 16)
    const clips = buildDjStudioArrangement([a, b], ids())!.clips
    const maps = clips.map((c) =>
      resolveTransportEntryTimeMap(externalSampleAudio(c, false, () => true)!.sample)
    )
    const duration = 1 + (60 * 2 * Math.log(150 / 120)) / 30
    expect(maps[0].mapLocalToSource(4 + duration)).toBeCloseTo(6, 3)
    expect(maps[1].mapLocalToSource(clips[1].sourceStartSec + duration)).toBeCloseTo(2.4, 3)
    a.edit!.beats.splice(4, 2)
    a.edit!.pitchSemitones = -2
    const cut = buildDjStudioArrangement([a, b], ids())!.clips
    expect(cut).toHaveLength(3)
    for (const stem of [false, true])
      expect(
        cut.map((c) => externalSampleAudio(c, stem, () => true)!.sample.pitchSemitones)
      ).toEqual([-2, -2, undefined])
    const sheet = buildMixCueSheet(
      'mix.wav',
      mixtapeChapterInputs([], () => 0, cut)
    )
    expect(sheet).toContain('INDEX 01 00:04:00')
    expect(sheet.match(/TRACK \d+ AUDIO/g)).toHaveLength(2)
    expect(cut[0].sourceEndSec).toEqual(2)
    expect(cut[1].sourceStartSec).toEqual(3)
    expect(cut[1].startSec).toEqual(2)
  })
  it('keeps missing audio and unsupported overlapping transitions out of the arrangement', () => {
    const a = track('A', 120, 0, 8),
      b = track('B', 120, 4, 5),
      c = track('C', 120, 0, 10)
    expect(buildDjStudioArrangement([a, b, c], ids())).toBeUndefined()
    a.audio = null
    expect(buildDjStudioArrangement([a, b], ids())).toBeUndefined()
  })
})

it('keeps song envelopes on original beats across cuts and uses each transition control only inside its window', () => {
  const a = track('same', 120, 0, 8),
    b = track('same', 150, 3, 16)
  a.edit!.fixedTempo = b.edit!.fixedTempo = 100
  a.edit!.beats.splice(4, 2)
  a.edit!.automation = {
    volume: [
      { time: 0, value: -18 },
      { time: 4, value: -18 },
      { time: 6, value: -6 }
    ],
    high: [{ time: 0, value: 0.25 }]
  }
  b.edit!.automation = {
    volume: [
      { time: 3, value: -20 },
      { time: 5, value: 0 },
      { time: 7, value: -9 }
    ],
    mid: [
      { time: 3, value: 1 },
      { time: 7, value: 0.1 }
    ]
  }
  const [first, cut, incoming] = buildDjStudioArrangement([a, b], ids())!.clips
  expect(sampleVolumeAt(first.volumePoints!, first.sourceEndSec)).toBe(-18)
  expect(sampleVolumeAt(cut.volumePoints!, cut.sourceStartSec)).toBe(-6)
  expect(sampleVolumeAt(cut.volumePoints!, cut.sourceStartSec + 2.4)).toBe(0)
  expect(sampleVolumeAt(cut.eqPoints!.high!, cut.sourceEndSec)).toBe(-12)
  const at = incoming.sourceStartSec
  expect(sampleVolumeAt(incoming.volumePoints!, at)).toBe(-20)
  expect(sampleVolumeAt(incoming.volumePoints!, at + 1.2)).toBe(0)
  expect(sampleVolumeAt(incoming.volumePoints!, at + 2.401)).toBe(-9)
  expect(sampleVolumeAt(incoming.eqPoints!.mid!, at + 1.2)).toBeCloseTo(20 * Math.log10(0.55), 1)
})

it('preserves coincident envelope points as a step, including a repeat of the same source beats', () => {
  const a = track('A', 120, 0, 8)
  a.edit!.beats.splice(4, 0, ...a.edit!.beats.slice(0, 4))
  a.edit!.automation = {
    volume: [
      { time: 0, value: 0 },
      { time: 2, value: 0 },
      { time: 2, value: -12 }
    ]
  }
  const clips = buildDjStudioArrangement([a], ids())!.clips
  expect(clips).toHaveLength(2)
  for (const c of clips) {
    expect(sampleVolumeAt(c.volumePoints!, 0.999)).toBe(0)
    expect(sampleVolumeAt(c.volumePoints!, 1)).toBe(-12)
    expect(c.eqPoints).toBeUndefined()
  }
})
