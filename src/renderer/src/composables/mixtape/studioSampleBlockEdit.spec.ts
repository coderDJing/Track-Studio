// pnpm exec vitest run studioSampleBlockEdit
import { it, expect } from 'vitest'
import { readMixtapeSampleClips, type MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { sampleFxScope, visibleSampleBlocks, sampleFxAudio } from './studioSampleFx'
import { sampleBlockGap, editSampleBlock, boundSampleBlock } from './studioSampleBlockEdit'
import { splitStudioSample, joinStudioSamples } from './studioSampleSplit'
import { bounceSources } from './sampleBounce'
import { quantizeSample } from './studioSampleQuantize'
import { monitorWindows, isolateStudioEffect } from './studioFxMonitor'
const clip: MixtapeSampleClip = {
  id: 'a',
  laneIndex: 0,
  trackId: '',
  kind: 'full',
  gainDb: 0,
  sourceStartSec: 3,
  sourceEndSec: 11,
  startSec: 99,
  externalSource: { filePath: 'D:/fixture.wav', durationSec: 12 },
  studioFxRanges: {
    scratch: { start: 4, end: 6, scratch: { pattern: 'EA', easing: 0, incoming: false } }
  }
}
const grid = sampleFxScope(clip, 8)
function second() {
  const { updated } = editSampleBlock(clip, grid, 'scratch', undefined, {
    start: 0.5,
    end: 0.75,
    scratch: { pattern: 'R<', easing: 0.6, incoming: true }
  })!
  return readMixtapeSampleClips([updated])[0]
}
it('keeps distinct source coordinates and drops invalid or duplicate IDs', () => {
  const saved = second()
  const extra = saved.studioFxBlocks![0]
  expect(extra.range).toMatchObject({ start: 7, end: 9, scratch: { pattern: 'R<' } })
  const [again] = readMixtapeSampleClips([
    {
      ...saved,
      studioFxBlocks: [
        extra,
        extra,
        { ...extra, id: 'bad', effect: 'unknown' },
        { ...extra, id: 'short', range: { start: 6, end: 6 } }
      ]
    }
  ])
  expect(again).toEqual(saved)
  expect(bounceSources([saved], 'dry')[0].studioFxBlocks).toBeUndefined()
  expect(bounceSources([saved], 'processed')[0].studioFxBlocks).toEqual([extra])
})
it('isolates the second occurrence and keeps it audible after deleting the first', () => {
  const saved = second()
  const windows = sampleFxAudio(saved, 8)!.studioFx
  expect(windows.map((w) => [w.start, w.end, w.scratch?.pattern])).toEqual([
    [100, 102, 'EA'],
    [103, 105, 'R<']
  ])
  const release = isolateStudioEffect({
    trackId: 'sample:a',
    effect: 'scratch',
    blockId: saved.studioFxBlocks![0].id
  })
  try {
    expect(monitorWindows('sample:a', windows, true)).toEqual([windows[1]])
  } finally {
    release()
  }
  const first = visibleSampleBlocks(saved, grid)[0]
  const removed = editSampleBlock(saved, grid, 'scratch', first)!.updated
  expect(removed.studioFxRanges).toBeUndefined()
  expect(sampleFxAudio(removed, 8)?.studioFx).toEqual([windows[1]])
})
it('keeps the gestures through a split, join and quantization', () => {
  const saved = second()
  const change = splitStudioSample(saved, 103, 8, 0)!
  const [left, right] = change.samples!.map((s) => s.after!)
  expect(sampleFxAudio(left, 4)?.studioFx.map((w) => w.scratch?.pattern)).toEqual(['EA'])
  expect(sampleFxAudio(right, 4)?.studioFx.map((w) => w.scratch?.pattern)).toEqual(['R<'])
  expect(joinStudioSamples(left, right, 0)?.samples?.[0].after?.studioFxBlocks).toEqual(
    saved.studioFxBlocks
  )
  const warped = quantizeSample(saved, 100, { beatAt: (s) => 2 * s, timeAt: (b) => b / 2 })!
  expect(warped.studioFxBlocks![0].range.end).toBeCloseTo(7.5)
})
it('trims inserts at the next block, bounds drags, and preserves independent effects', () => {
  const saved = second()
  const blocks = visibleSampleBlocks(saved, grid)
  expect(sampleBlockGap(blocks, 0.25, () => 0.5, 8)).toEqual({ start: 0.375, end: 0.5 })
  expect(boundSampleBlock(blocks, blocks[0], { start: 0.6, end: 0.85 })).toMatchObject({
    start: 0.25,
    end: 0.5
  })
  expect(boundSampleBlock(blocks, blocks[1], { start: 0, end: 1 })).toMatchObject({
    start: 0.375,
    end: 1
  })
  const result = editSampleBlock(saved, grid, 'echo', undefined, { start: 0.25, end: 0.5 })!.updated
  expect(result.studioFxRanges?.echo).toMatchObject({ start: 5, end: 7 })
  expect(result.studioFxBlocks).toEqual(saved.studioFxBlocks)
})
