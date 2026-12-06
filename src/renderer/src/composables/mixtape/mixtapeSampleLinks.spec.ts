import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { readMixtapeSampleClips, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import {
  createSampleArrangement,
  placeSampleAt,
  positionLinkedSamples,
  sampleSourceStarts,
  toggleSampleLink
} from './mixtapeSampleLinks'
import type { TimelineTrackLayout } from './types'

const source = {
  id: 'song',
  title: 'Song',
  artist: '',
  duration: '24',
  filePath: 'song.wav',
  originPath: '',
  mixOrder: 1
}
const clip: MixtapeSampleClip = {
  id: 'cue',
  trackId: source.id,
  kind: 'rhythm',
  sourceStartSec: 4,
  sourceEndSec: 6,
  startSec: 9,
  gainDb: -4,
  fadeInSec: 0.2,
  fadeOutSec: 0.1,
  laneIndex: 3
}
const row = (startSec: number, laneIndex = 0): TimelineTrackLayout => ({
  track: source,
  startSec,
  laneIndex,
  startX: 18 + startSec * 10,
  width: 240
})

describe('samples linked to their source track', () => {
  it('keeps the absolute placement in older projects and stores signed offsets for linked clips', () => {
    expect(readMixtapeSampleClips([clip])).toEqual([clip])
    expect(positionLinkedSamples([clip], sampleSourceStarts([row(12)]))[0]).toBe(clip)
    const linked = toggleSampleLink(clip, 12)
    expect(readMixtapeSampleClips([linked])).toEqual([{ ...clip, followOffsetSec: -3 }])
    expect(readMixtapeSampleClips([{ ...clip, followOffsetSec: Infinity }])).toEqual([])
    const placed = positionLinkedSamples([linked], sampleSourceStarts([row(6)]))[0]
    expect(placed).toEqual({ ...linked, startSec: 3 })
    expect(toggleSampleLink(placed, 6)).toEqual({ ...clip, startSec: 3 })
  })
  it('retains the signed offset at the project boundary and ignores lane folding', () => {
    const linked = { ...clip, followOffsetSec: -3 }
    expect(positionLinkedSamples([linked], sampleSourceStarts([row(1)]))[0]).toMatchObject({
      startSec: 0,
      followOffsetSec: -3
    })
    for (const laneIndex of [1, 3]) {
      expect(positionLinkedSamples([linked], sampleSourceStarts([row(14, laneIndex)]))[0]).toEqual({
        ...linked,
        startSec: 11
      })
    }
    expect(linked.startSec).toBe(9)
    expect(positionLinkedSamples([linked], sampleSourceStarts([]))[0]).toBe(linked)
  })
  it('rebases a moved or copied clip without changing its audio or lane', () => {
    const linked = toggleSampleLink(clip, 6)
    const moved = placeSampleAt(linked, 2, 6)
    expect(moved).toEqual({ ...linked, startSec: 2, followOffsetSec: -4 })
    expect(positionLinkedSamples([moved], sampleSourceStarts([row(8)]))[0].startSec).toBe(4)
    expect(placeSampleAt(clip, 11, 6)).toEqual({ ...clip, startSec: 11 })
  })
  it('extends the arrangement to the audible end of a linked sample after moving its song', () => {
    const start = ref(8),
      zoom = ref(1)
    const saved = { ...clip, followOffsetSec: 26 }
    const { arrangedSamples, sampleEnd, laneTracks } = createSampleArrangement({
      clips: () => [saved],
      layout: () => ({
        layout: [row(start.value)],
        totalWidth: 500 * zoom.value,
        startOffsets: [0],
        endOffsets: [500]
      }),
      lanes: () => [0, 1, 2, 3],
      durationOf: () => 24
    })
    expect(sampleEnd.value).toBe(36)
    const atOriginalZoom = arrangedSamples.value
    zoom.value = 2
    expect(arrangedSamples.value).toBe(atOriginalZoom)
    start.value = 18
    expect(arrangedSamples.value[0].startSec).toBe(44)
    expect(sampleEnd.value).toBe(46)
    expect(laneTracks.value[0][0].startSec).toBe(18)
    expect(saved.startSec).toBe(9)
  })
})
