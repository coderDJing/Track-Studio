import { it, expect } from 'vitest'
import { filterSongColumns } from './songListColumnFilters'
import { sortSongColumns } from './songListColumnSort'
import { normalizeIcloudColumns } from './icloudColumns'
import { applyColumnFilter } from './songColumnFilterEdit'
import { captureColumnFilters, applySavedColumnFilters } from '@renderer/stores/savedSongFilters'
import { buildSavedFilterConditionColumns } from '@renderer/pages/modules/songsArea/composables/songColumnStorage'
import type { ISongInfo, ISongsAreaColumn } from 'src/types/globals'
const rows = Array.from({ length: 450 }, (_, index) => ({
  filePath: `${index}.wav`,
  fileName: `${index}.wav`,
  title: `Track ${index}`,
  ...(index === 449
    ? { artist: 'Real artist', album: 'Real album', duration: '2:34', bpm: 124, key: 'Am' }
    : {})
})) as ISongInfo[]
it('ordinary playlists and cloud use the same full-collection text/exclude/duration/BPM/key filters without inventing unknown metadata', () => {
  const col = (key: string, patch: Partial<ISongsAreaColumn>) => ({
    ...normalizeIcloudColumns(null).find((column) => column.key === key)!,
    filterActive: true,
    ...patch
  })
  for (const column of [
    col('artist', { filterValue: 'real' }),
    col('duration', { filterOp: 'gte', filterDuration: '2:00' }),
    col('bpm', { filterOp: 'gte', filterNumber: '120' }),
    col('key', { filterValue: 'Am' })
  ])
    expect(filterSongColumns(rows, [column]).map((row) => row.fileName)).toEqual(['449.wav'])
  expect(filterSongColumns(rows, [col('artist', { filterExcludeValue: 'real' })])).toHaveLength(449)
  expect(rows[0].bpm).toBeUndefined()
  expect(rows[0].artist).toBeUndefined()
})
it('shared stable sorting keeps unknown values last in both directions across the complete directory', () => {
  for (const order of ['asc', 'desc'] as const) {
    const columns = [{ ...normalizeIcloudColumns(null).find((col) => col.key === 'bpm')!, order }]
    const sorted = sortSongColumns(rows, columns)
    expect(sorted[0].fileName).toBe('449.wav')
    expect(sorted.slice(1).map((song) => song.fileName)).toEqual(
      rows.slice(0, 449).map((song) => song.fileName)
    )
  }
})

it('restores tag conditions by ID and combines them with existing conditions across all rows', () => {
  const defaults = buildSavedFilterConditionColumns('FilterLibrary')
  const column = defaults.find((item) => item.key === 'myTags')!
  const tags = [
    { id: 'mood-1', name: 'Warm' },
    { id: 'vocals', name: 'Vocals' }
  ]
  const filter = applyColumnFilter(column, { type: 'tags', tags })
  const saved = JSON.parse(JSON.stringify(captureColumnFilters([filter])))
  const restored = applySavedColumnFilters([{ ...column, show: false }], saved, false)
  expect(restored[0].show).toBe(false)
  const tagMembership = new Map([
    ['0.wav', ['mood-1']],
    ['1.wav', ['same-name-in-another-category', 'vocals']],
    ['2.wav', ['vocals', 'mood-1']],
    ['449.wav', ['mood-1', 'vocals']]
  ])
  expect(filterSongColumns(rows, restored, { tagMembership })).toEqual([rows[2], rows[449]])
  const bpm = defaults.find((item) => item.key === 'bpm')!
  const columns = [...restored, applyColumnFilter(bpm, { type: 'bpm', op: 'eq', value: '124' })]
  expect(filterSongColumns(rows, columns, { tagMembership })).toEqual([rows[449]])
  tagMembership.delete('449.wav')
  expect(filterSongColumns(rows, columns, { tagMembership })).toEqual([])
  expect(filterSongColumns(rows, [applyColumnFilter(column, { type: 'tags', tags: [] })])).toBe(
    rows
  )
})
