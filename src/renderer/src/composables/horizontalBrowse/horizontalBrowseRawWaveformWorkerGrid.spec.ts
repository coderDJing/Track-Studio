import { describe, expect, it } from 'vitest'
import { resolveRekordboxBeatGridEntriesForHorizontalBrowseWorker } from './horizontalBrowseRawWaveformWorkerGrid'

const SAMPLE_ENTRIES = [
  { timeMs: 31, bpm: 178, beatNumber: 4 },
  { timeMs: 368, bpm: 178, beatNumber: 1 }
]

describe('resolveRekordboxBeatGridEntriesForHorizontalBrowseWorker', () => {
  it('显式 override 返回 undefined 时不回落到歌曲自带的 rekordboxGridEntries', () => {
    expect(
      resolveRekordboxBeatGridEntriesForHorizontalBrowseWorker(() => undefined, SAMPLE_ENTRIES)
    ).toBeUndefined()
  })

  it('显式 override 返回条目时克隆返回该条目', () => {
    const preview = [
      { timeMs: 50, bpm: 178, beatNumber: 4 },
      { timeMs: 387, bpm: 178, beatNumber: 1 }
    ]
    expect(
      resolveRekordboxBeatGridEntriesForHorizontalBrowseWorker(() => preview, SAMPLE_ENTRIES)
    ).toEqual(preview)
  })

  it('未传 override 时才回落到歌曲自带的 rekordboxGridEntries', () => {
    expect(
      resolveRekordboxBeatGridEntriesForHorizontalBrowseWorker(undefined, SAMPLE_ENTRIES)
    ).toEqual(SAMPLE_ENTRIES)
  })
})
