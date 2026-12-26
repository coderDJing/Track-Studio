import { it, expect, vi } from 'vitest'
import { filterSongColumns, filterSongsBySavedFilter } from './songListColumnFilters'
import { sortSongColumns } from './songListColumnSort'
import { normalizeIcloudColumns } from './icloudColumns'
import {
  applyColumnFilter,
  describeColumnFilter,
  isLayoutOnlyColumnUpdate
} from './songColumnFilterEdit'
import {
  captureColumnFilters,
  applySavedColumnFilters,
  buildSavedFilterQueryPayload,
  getSavedFilterGroups,
  normalizeSavedFilterGroups,
  useSavedSongFiltersStore
} from '@renderer/stores/savedSongFilters'
import {
  buildSavedFilterConditionColumns,
  buildSavedFilterViewDefaultColumns,
  buildSongsAreaDefaultColumns
} from '@renderer/pages/modules/songsArea/composables/songColumnStorage'
import type { ISongInfo, ISongsAreaColumn } from 'src/types/globals'
import { createPinia, setActivePinia } from 'pinia'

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

it('loads legacy flat filters as a single AND group', () => {
  setActivePinia(createPinia())
  const storage: Record<string, string> = {}
  viStubLocalStorage(storage)
  const legacy = [
    {
      id: 'saved-filter:legacy',
      name: 'Legacy',
      scope: 'library',
      targets: [],
      sourceLibrary: 'CuratedLibrary',
      filters: [{ key: 'title', filterActive: true, filterValue: 'Track 449' }]
    }
  ]
  storage['frkb.savedSongFilters.library-id'] = JSON.stringify(legacy)
  const loaded = useSavedSongFiltersStore().list('library-id')
  expect(getSavedFilterGroups(loaded[0])).toEqual([
    { filters: [{ key: 'title', filterActive: true, filterValue: 'Track 449' }] }
  ])
  expect(loaded[0].filters).toEqual(legacy[0].filters)
})

it('ANDs conditions inside a group and ORs groups with de-duplication', () => {
  const defaults = buildSavedFilterConditionColumns('FilterLibrary')
  const songs = [
    { filePath: 'a.wav', title: 'Alpha', artist: 'One', bpm: 124 },
    { filePath: 'b.wav', title: 'Beta', artist: 'Two', bpm: 128 },
    { filePath: 'c.wav', title: 'Alpha', artist: 'Two', bpm: 124 },
    { filePath: 'd.wav', title: 'Delta', artist: 'One', bpm: 130 }
  ] as ISongInfo[]
  const titleAlpha = captureColumnFilters([
    applyColumnFilter(
      defaults.find((item) => item.key === 'title')!,
      {
        type: 'text',
        text: 'Alpha',
        excludeText: '',
        curatedOnly: false
      }
    )
  ])
  const bpm124 = captureColumnFilters([
    applyColumnFilter(
      defaults.find((item) => item.key === 'bpm')!,
      {
        type: 'bpm',
        op: 'eq',
        value: '124'
      }
    )
  ])
  const artistTwo = captureColumnFilters([
    applyColumnFilter(
      defaults.find((item) => item.key === 'artist')!,
      {
        type: 'text',
        text: 'Two',
        excludeText: '',
        curatedOnly: false
      }
    )
  ])
  const andQuery = buildSavedFilterQueryPayload({ scope: 'library', targets: [] }, [
    { filters: [...titleAlpha, ...bpm124] }
  ])
  expect(filterSongsBySavedFilter(songs, andQuery, defaults).map((song) => song.filePath)).toEqual([
    'a.wav',
    'c.wav'
  ])
  const orQuery = buildSavedFilterQueryPayload({ scope: 'library', targets: [] }, [
    { filters: titleAlpha },
    { filters: artistTwo }
  ])
  expect(filterSongsBySavedFilter(songs, orQuery, defaults).map((song) => song.filePath)).toEqual([
    'a.wav',
    'c.wav',
    'b.wav'
  ])
})

it('offers cue state only as a smart playlist rule for local tracks', () => {
  const isCueRule = (column: ISongsAreaColumn) => column.key === 'noCues'
  for (const library of ['CuratedLibrary', 'FilterLibrary'] as const) {
    expect(buildSavedFilterConditionColumns(library).filter(isCueRule)).toHaveLength(1)
  }
  for (const library of ['SetLibrary', 'MixtapeLibrary', 'PioneerUsb', 'SeratoLibrary'] as const) {
    expect(buildSavedFilterConditionColumns(library).some(isCueRule)).toBe(false)
  }
  expect(buildSavedFilterViewDefaultColumns().some(isCueRule)).toBe(false)
  expect(buildSongsAreaDefaultColumns('default').some(isCueRule)).toBe(false)
})

it('matches valid cues and saved loops of any origin, including zero seconds, after saving', () => {
  const defaults = buildSavedFilterConditionColumns('CuratedLibrary')
  const cueRule = defaults.find(({ key }) => key === 'noCues')!
  const songs: ISongInfo[] = [
    rows[0],
    { ...rows[1], hotCues: [], memoryCues: [] },
    { ...rows[2], hotCues: [{ slot: -1, sec: 0 }], memoryCues: [{ sec: NaN }] },
    { ...rows[3], hotCues: [{ slot: 0, sec: 0, source: 'rekordbox' }] },
    { ...rows[4], memoryCues: [{ sec: 0, source: 'frkb-template' }] },
    { ...rows[5], hotCues: [{ slot: 3, sec: 1, isLoop: true, loopEndSec: 5 }] },
    { ...rows[6], memoryCues: [{ sec: 2, isLoop: true, loopEndSec: 10 }] }
  ]
  for (const negated of [false, true]) {
    const active = applyColumnFilter(cueRule, { type: 'noCues', negated })
    const filters = JSON.parse(JSON.stringify(captureColumnFilters([active])))
    expect(filterSongsBySavedFilter(songs, { filters }, defaults)).toEqual(
      negated ? songs.slice(3) : songs.slice(0, 3)
    )
  }
})

it('combines missing cues and unchecked quality only after measurements load', () => {
  const defaults = buildSavedFilterConditionColumns('CuratedLibrary')
  const songs = [rows[0], rows[1], { ...rows[2], memoryCues: [{ sec: 0 }] }]
  const filters = [
    { key: 'noCues', filterActive: true },
    { key: 'audioQuality', filterActive: true, filterValue: 'unchecked' }
  ]
  const matched = filterSongsBySavedFilter(songs, { filters }, defaults, {
    qualityForPath: (path) => (path === rows[1].filePath ? undefined : null)
  })
  expect(matched).toEqual([rows[0]])
})

it('supports per-condition negation and relative added dates', () => {
  const defaults = buildSavedFilterConditionColumns('FilterLibrary')
  const now = Date.parse('2026-12-07T12:00:00')
  const songs = [
    { filePath: 'new.wav', title: 'New', addedAtMs: now - 2 * 86400000 },
    { filePath: 'old.wav', title: 'Old', addedAtMs: now - 40 * 86400000 },
    { filePath: 'named.wav', title: 'Special', addedAtMs: now - 1 * 86400000 }
  ] as ISongInfo[]
  const relative = applyColumnFilter(
    defaults.find((item) => item.key === 'addedAtMs')!,
    {
      type: 'date',
      op: 'gte',
      date: '',
      relativeDays: 7
    }
  )
  expect(filterSongColumns(songs, [relative], { nowMs: now }).map((song) => song.filePath)).toEqual(
    ['new.wav', 'named.wav']
  )
  const notSpecial = applyColumnFilter(
    defaults.find((item) => item.key === 'title')!,
    {
      type: 'text',
      text: 'Special',
      excludeText: '',
      curatedOnly: false,
      negated: true
    }
  )
  expect(filterSongColumns(songs, [notSpecial]).map((song) => song.filePath)).toEqual([
    'new.wav',
    'old.wav'
  ])
  const groups = normalizeSavedFilterGroups(
    [],
    [{ filters: captureColumnFilters([relative]) }, { filters: captureColumnFilters([notSpecial]) }]
  )
  expect(groups).toHaveLength(2)
})

it('detects layout-only column updates (width/order) without flagging filter or sort changes', () => {
  const base = buildSavedFilterConditionColumns('FilterLibrary')
  const resized = base.map((col, idx) =>
    idx === 0 ? { ...col, width: col.width + 40 } : { ...col }
  )
  const reordered = [...base.slice(1), base[0]]
  expect(isLayoutOnlyColumnUpdate(base, resized)).toBe(true)
  expect(isLayoutOnlyColumnUpdate(base, reordered)).toBe(true)

  const sorted = base.map((col, idx) =>
    idx === 0
      ? { ...col, order: col.order === 'asc' ? ('desc' as const) : ('asc' as const) }
      : { ...col }
  )
  const hidden = base.map((col, idx) => (idx === 0 ? { ...col, show: !col.show } : { ...col }))
  const filtered = base.map((col) =>
    col.key === 'title' ? { ...col, filterActive: true, filterValue: 'house' } : { ...col }
  )
  expect(isLayoutOnlyColumnUpdate(base, sorted)).toBe(false)
  expect(isLayoutOnlyColumnUpdate(base, hidden)).toBe(false)
  expect(isLayoutOnlyColumnUpdate(base, filtered)).toBe(false)
})

it('filters and sorts rating and color columns across local and DJ smart playlists with 0 values last', () => {
  const djCols = buildSavedFilterConditionColumns('PioneerUsb')
  const ratingCol = djCols.find((col) => col.key === 'rating')!
  const colorCol = djCols.find((col) => col.key === 'color')!
  expect(ratingCol).toMatchObject({ show: true, filterType: 'rating' })
  expect(colorCol).toMatchObject({ show: true, filterType: 'color' })

  const sample = [
    { filePath: 'u.wav', fileName: 'u.wav', title: 'Unrated' },
    { filePath: 'a.wav', fileName: 'a.wav', title: 'Three Pink', rating: 3, colorId: 1 },
    { filePath: 'b.wav', fileName: 'b.wav', title: 'Five Blue', rating: 5, colorId: 7 },
    { filePath: 'c.wav', fileName: 'c.wav', title: 'Four Red', rating: 4, colorId: 2 }
  ] as ISongInfo[]

  // Unrated/uncolored always last in both asc and desc
  expect(sortSongColumns(sample, [{ ...ratingCol, order: 'asc' }]).map((s) => s.filePath)).toEqual([
    'a.wav',
    'c.wav',
    'b.wav',
    'u.wav'
  ])
  expect(sortSongColumns(sample, [{ ...ratingCol, order: 'desc' }]).map((s) => s.filePath)).toEqual(
    ['b.wav', 'c.wav', 'a.wav', 'u.wav']
  )
  expect(sortSongColumns(sample, [{ ...colorCol, order: 'asc' }]).map((s) => s.filePath)).toEqual([
    'a.wav',
    'c.wav',
    'b.wav',
    'u.wav'
  ])
  expect(sortSongColumns(sample, [{ ...colorCol, order: 'desc' }]).map((s) => s.filePath)).toEqual([
    'b.wav',
    'c.wav',
    'a.wav',
    'u.wav'
  ])

  // Rating >= 4
  const ratingGte4 = applyColumnFilter(ratingCol, { type: 'rating', op: 'gte', value: '4' })
  expect(describeColumnFilter(ratingGte4, 'Classic')).toContain('4★')
  expect(filterSongColumns(sample, [ratingGte4]).map((s) => s.filePath)).toEqual(['b.wav', 'c.wav'])

  // Rating == 0 (unrated)
  const ratingUnrated = applyColumnFilter(ratingCol, { type: 'rating', op: 'eq', value: '0' })
  expect(filterSongColumns(sample, [ratingUnrated]).map((s) => s.filePath)).toEqual(['u.wav'])

  // Color in [Pink (1), Blue (7)]
  const pinkOrBlue = applyColumnFilter(colorCol, { type: 'color', colors: [1, 7] })
  expect(filterSongColumns(sample, [pinkOrBlue]).map((s) => s.filePath)).toEqual(['a.wav', 'b.wav'])

  // Color == None (0)
  const uncolored = applyColumnFilter(colorCol, { type: 'color', colors: [0] })
  expect(filterSongColumns(sample, [uncolored]).map((s) => s.filePath)).toEqual(['u.wav'])
})

function viStubLocalStorage(storage: Record<string, string>) {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage[key] ?? null,
    setItem: (key: string, value: string) => {
      storage[key] = value
    },
    removeItem: (key: string) => {
      delete storage[key]
    }
  })
}

it('compares hours, minutes and seconds by elapsed time, keeping missing durations last', () => {
  const songs = ['1:02:03', '59:59', '3723', '0:00', '1::03', ''].map((duration, index) => ({
    ...rows[index],
    duration
  }))
  const col = normalizeIcloudColumns(null).find((column) => column.key === 'duration')!
  expect(sortSongColumns(songs, [{ ...col, order: 'asc' }])).toEqual(
    [3, 1, 0, 2, 4, 5].map((index) => songs[index])
  )
  expect(sortSongColumns(songs, [{ ...col, order: 'desc' }])).toEqual(
    [0, 2, 1, 3, 4, 5].map((index) => songs[index])
  )
  expect(
    filterSongColumns(songs, [
      { ...col, filterActive: true, filterOp: 'gte', filterDuration: '60:00' }
    ])
  ).toEqual([songs[0], songs[2]])
})
