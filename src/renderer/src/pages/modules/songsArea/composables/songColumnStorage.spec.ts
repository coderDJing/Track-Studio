// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/composables/songColumnStorage.spec.ts
import { describe, expect, it } from 'vitest'
import { isSongEnergyAnalysisScoreKey } from '@shared/songEnergy'
import {
  buildSongsAreaDefaultColumns,
  normalizeSongColumns,
  resolveSongsAreaColumnMode,
  songColumnStorageKey
} from './songColumnStorage'

const visibleKeys = (mode: 'default' | 'netease') =>
  buildSongsAreaDefaultColumns(mode)
    .filter((column) => column.show)
    .map((column) => column.key)

it('keeps the two summary energy columns visible by default and honors saved detailed columns', () => {
  const energyColumns = buildSongsAreaDefaultColumns('default').filter(
    ({ key }) => key === 'energyScore' || isSongEnergyAnalysisScoreKey(key)
  )
  expect(energyColumns.filter(({ show }) => show).map(({ key }) => key)).toEqual([
    'energyScore',
    'dancefloorScore'
  ])
  const saved = normalizeSongColumns([{ key: 'grooveScore', show: true }], 'default', false)
  expect(saved.find(({ key }) => key === 'grooveScore')?.show).toBe(true)
})

it('offers compact defaults while keeping widths from a saved layout', () => {
  const oldColumns = [
    { key: 'energyScore', width: 136 },
    { key: 'dancefloorScore', width: 164 },
    { key: 'duration', width: 120 },
    { key: 'fileFormat', width: 140 }
  ]
  const defaults = buildSongsAreaDefaultColumns('default')
  const saved = normalizeSongColumns(
    [...oldColumns, { key: 'danceabilityScore', width: 90 }],
    'default',
    false
  )
  for (const { key, width } of oldColumns) {
    expect(defaults.find((col) => col.key === key)?.width).toBeLessThan(width)
    expect(saved.find((col) => col.key === key)?.width).toBe(width)
  }
  expect(saved.find((col) => col.key === 'danceabilityScore')?.width).toBe(90)
})

it.each(['default', 'recording', 'recycle', 'mixtape'] as const)(
  'hides file details by default in %s and keeps saved choices',
  (mode) => {
    const keys = ['fileName', 'fileFormat', 'container', 'bitrate']
    const details = buildSongsAreaDefaultColumns(mode).filter((column) => keys.includes(column.key))
    expect(details).toHaveLength(keys.length)
    expect(details.every((column) => !column.show)).toBe(true)
    const saved = normalizeSongColumns([{ key: 'bitrate', show: true }], mode, false)
    expect(saved.find((column) => column.key === 'bitrate')?.show).toBe(true)
  }
)

it('hides track metadata by default while keeping album and explicit column choices', () => {
  const keys = ['label', 'genre', 'addedAtMs', 'comment']
  const hidden = buildSongsAreaDefaultColumns('default').filter((column) => !column.show)
  expect(hidden.map((column) => column.key)).toEqual(expect.arrayContaining(keys))
  expect(visibleKeys('default')).toContain('album')
  const saved = normalizeSongColumns(
    keys.map((key) => ({ key, show: true })),
    'default',
    false
  )
  expect(saved.filter((column) => column.show).map((column) => column.key)).toEqual(
    expect.arrayContaining(keys)
  )
})

it('adds My Tags beside the title in an older local layout and remembers an explicit hide', () => {
  const old = buildSongsAreaDefaultColumns('default').filter((col) => col.key !== 'myTags')
  const upgraded = normalizeSongColumns(old, 'default', true)
  const column = upgraded[upgraded.findIndex((col) => col.key === 'title') + 1]
  expect(column).toMatchObject({ key: 'myTags', show: true })
  column.show = false
  expect(
    normalizeSongColumns(upgraded, 'default', true).find((col) => col.key === 'myTags')?.show
  ).toBe(false)
})

describe('netease library default columns', () => {
  it('uses the same column mode for QQ Music and NetEase playlists', () => {
    expect(resolveSongsAreaColumnMode('qqmusic:pl:liked', 'songList')).toBe(
      resolveSongsAreaColumnMode('netease:pl:1', 'songList')
    )
  })

  it('uses a slim default set and keeps other columns available but hidden', () => {
    const columns = buildSongsAreaDefaultColumns('netease')
    expect(visibleKeys('netease')).toEqual([
      'index',
      'cover',
      'waveformPreview',
      'title',
      'neteaseDownloadStatus',
      'artist',
      'duration',
      'album'
    ])
    const byKey = new Map(columns.map((column) => [column.key, column]))
    expect(byKey.get('fileName')?.show).toBe(false)
    expect(byKey.get('bpm')?.show).toBe(false)
    expect(byKey.get('key')?.show).toBe(false)
    expect(byKey.get('label')?.show).toBe(false)
    expect(byKey.get('genre')?.show).toBe(false)
    expect(byKey.get('bitrate')?.show).toBe(false)
    expect(byKey.get('fileFormat')?.show).toBe(false)
    expect(byKey.get('container')?.show).toBe(false)
    expect(byKey.get('addedAtMs')?.show).toBe(false)
    expect(byKey.get('energyScore')?.show).toBe(false)
    expect(songColumnStorageKey('netease')).toBe('neteaseColumnData')
  })

  it('does not put the download-status column into the local-library defaults', () => {
    const keys = buildSongsAreaDefaultColumns('default').map((column) => column.key)
    expect(keys).not.toContain('neteaseDownloadStatus')
    expect(visibleKeys('default')).toContain('bpm')
    expect(visibleKeys('default')).toContain('key')
  })

  it('hides fileName when a saved NetEase layout still uses the old default set', () => {
    const saved = buildSongsAreaDefaultColumns('netease').map((column) => ({
      ...column,
      show: column.key !== 'fileName' ? column.show : true
    }))
    const columns = normalizeSongColumns(saved, 'netease', false)
    const byKey = new Map(columns.map((column) => [column.key, column]))
    expect(byKey.get('fileName')?.show).toBe(false)
    expect(byKey.get('album')?.show).toBe(true)
  })

  it('keeps a user-enabled fileName column when the visible set is no longer the old default', () => {
    const saved = buildSongsAreaDefaultColumns('netease').map((column) => ({
      ...column,
      show: column.key === 'fileName' || column.key === 'bpm' || column.show
    }))
    const columns = normalizeSongColumns(saved, 'netease', false)
    const byKey = new Map(columns.map((column) => [column.key, column]))
    expect(byKey.get('fileName')?.show).toBe(true)
    expect(byKey.get('bpm')?.show).toBe(true)
  })
})
