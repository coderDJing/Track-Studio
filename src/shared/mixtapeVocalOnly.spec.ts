import { planStemRangeEdit } from './mixtapeVocalOnly'
import { expect, it } from 'vitest'
import {
  isStemRangeField,
  toggleTrackRange,
  trackRangeLabels,
  excludeTrackRange,
  mergeTrackRanges,
  readVocalOnlyRanges
} from './mixtapeVocalOnly'

it('merges touching solo ranges and restores only the clicked subrange', () => {
  const range = { startSec: 8, endSec: 16 }
  const sides = [
    { startSec: 4, endSec: 8 },
    { startSec: 16, endSec: 24 }
  ]
  const merged = mergeTrackRanges([...sides, range])
  expect(merged).toEqual([{ startSec: 4, endSec: 24 }])
  expect(excludeTrackRange(merged, range)).toEqual(sides)
  expect(sides).toEqual([
    { startSec: 4, endSec: 8 },
    { startSec: 16, endSec: 24 }
  ])
})

it('accepts old projects without any ranges and ignores degenerate saved ranges', () => {
  expect(readVocalOnlyRanges(undefined)).toEqual([])
  expect(
    readVocalOnlyRanges([{ startSec: 1, endSec: 1.00001 }, { startSec: -1, endSec: 2 }, null])
  ).toEqual([])
})

it('keeps overlapping edits independent and releases only the covered subrange', () => {
  const range = { startSec: 10, endSec: 14 }
  const bassMuteRanges = toggleTrackRange([], range)
  const drumsMuteRanges = toggleTrackRange([], { startSec: 12, endSec: 15 })
  expect(trackRangeLabels({ bassMuteRanges, drumsMuteRanges })).toEqual([
    { startSec: 10, endSec: 12, fields: ['bassMuteRanges'] },
    { startSec: 12, endSec: 14, fields: ['drumsMuteRanges', 'bassMuteRanges'] },
    { startSec: 14, endSec: 15, fields: ['drumsMuteRanges'] }
  ])
  expect(toggleTrackRange(bassMuteRanges, { startSec: 11, endSec: 13 })).toEqual([
    { startSec: 10, endSec: 11 },
    { startSec: 13, endSec: 14 }
  ])
  expect(isStemRangeField('filePath')).toBe(false)
})

it('applies vocal-only, backing-only and reset to just the selection as a single edit', () => {
  const mask = [{ startSec: 2, endSec: 9 }]
  const selected = { startSec: 4, endSec: 6 }
  const sides = [
    { startSec: 2, endSec: 4 },
    { startSec: 6, endSec: 9 }
  ]
  const track = { vocalMuteRanges: mask, bassMuteRanges: mask }
  expect(planStemRangeEdit(track, selected, 'vocalOnlyRanges')).toEqual([
    { field: 'vocalMuteRanges', before: mask, after: sides },
    { field: 'vocalOnlyRanges', before: [], after: [selected] }
  ])
  const changes = planStemRangeEdit(track, selected, 'backingOnly')
  expect(changes.map((c) => c.field)).toEqual([
    'bassMuteRanges',
    'vocalMuteRanges',
    'instrumentalRanges'
  ])
  expect(changes[2].after).toEqual([selected])
  expect(planStemRangeEdit(track, selected, 'clear')).toEqual(changes.slice(0, 2))
})
