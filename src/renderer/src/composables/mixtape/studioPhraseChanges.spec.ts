// pnpm exec vitest run studioPhraseChanges
import { expect, it } from 'vitest'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import { createPhraseSnap } from './studioPhraseSnap'
import { studioTrackPhrases } from './studioTrackPhrases'
import { changeStudioPhrase, phraseSourcePoint } from './studioPhraseChanges'
import type { StudioPhrase } from '@shared/mixtapeStudioPhrases'
import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'

const list: StudioPhrase[] = [
  { kind: 'intro', variant: 0, startSec: 0, endSec: 24 },
  { kind: 'lift', variant: 1, startSec: 24, endSec: 48, fillStartSec: 44 },
  { kind: 'outro', variant: 0, startSec: 48, endSec: 64 }
]
const song = (id: string) => ({
  ...parseSnapshot(
    { id, filePath: id + '.wav', infoJson: JSON.stringify({ studioPhrases: list }) },
    0,
    ''
  ),
  bpm: 120,
  originalBpm: 120,
  startSec: 0,
  beatGridMap:
    createSongBeatGridMapV2FromFixedGrid({
      bpm: 120,
      firstBeatMs: 0,
      downbeatBeatOffset: 0,
      source: 'manual'
    }) ?? undefined
})
it('splits a source annotation in every loop pass and maps a click in the second pass back to source', () => {
  const track = {
    ...song('a'),
    studioSourceWindow: { startSec: 24, endSec: 48 },
    loopSegment: { startSec: 0, endSec: 24, repeatCount: 1 }
  }
  const left = studioTrackPhrases(track, 64)
  expect(left.map((p) => p.index)).toEqual([1, 1])
  const at = phraseSourcePoint(track, 64, left[1], 0.51, false)
  expect(at.local).toBeCloseTo(36)
  expect(at.source).toBeCloseTo(36)
  expect(phraseSourcePoint(track, 64, left[1], 0.51, true).source).toBeCloseTo(36.24)
  const manual = changeStudioPhrase(list, 1, { action: 'split', at: at.source })!
  const split = studioTrackPhrases({ ...track, studioPhrases: manual }, 64)
  expect(split.map((p) => [p.start, p.fillStart])).toEqual([
    [0, undefined],
    [12, 20],
    [24, undefined],
    [36, 44]
  ])
  expect(list[1].endSec).toBe(48)
})
it('shifts the shared edges without crossing neighbours, deleting audio or filling a deliberate gap', () => {
  const edit = (startSec: number, endSec: number) =>
    changeStudioPhrase(list, 1, { action: 'update', value: { ...list[1], startSec, endSec } })
  expect(edit(0, 44)).toBeNull()
  expect(edit(25, 65)).toBeNull()
  const changed = edit(28, 43)!
  expect(changed[0].endSec).toBe(28)
  expect(changed[2].startSec).toBe(43)
  expect(changed[1].fillStartSec).toBeUndefined()
  const removed = changeStudioPhrase(changed, 1, { action: 'remove' })!
  expect(removed).toEqual([changed[0], changed[2]])
  expect(
    changeStudioPhrase(removed, 1, {
      action: 'update',
      value: { ...removed[1], startSec: 41 }
    })?.[0].endSec
  ).toBe(28)
})
it('retains the fill across a split within the fill and supports clearing it separately', () => {
  const split = changeStudioPhrase(list, 1, { action: 'split', at: 46 })!
  expect(split.map((p) => p.fillStartSec)).toEqual([undefined, 44, 46, undefined])
  const clear = changeStudioPhrase(split, 2, { action: 'clearFill' })!
  expect(clear[2].fillStartSec).toBeUndefined()
  expect(changeStudioPhrase(clear, 2, { action: 'fill', at: 48 })).toBeNull()
  expect(changeStudioPhrase(clear, 2, { action: 'fill', at: 47 })?.[2].fillStartSec).toBe(47)
})
it('uses reloaded project markers for snap guides even without a library structure', () => {
  const a = song('a'),
    b = song('b')
  expect(a.studioPhrases).toEqual(list)
  const snap = createPhraseSnap(
    [a, b],
    [{ id: 'a', startSec: 0, endSec: 64, laneIndex: 0 }],
    'b',
    () => 64
  )!
  expect(snap(23.9, 1, new Set(), 12)?.guide).toEqual({ time: 24, from: 'DROP 1', to: 'INTRO' })
  expect(createPhraseSnap([a, { ...b, studioPhrases: [] }], [], 'b', () => 64)).toBeUndefined()
})
