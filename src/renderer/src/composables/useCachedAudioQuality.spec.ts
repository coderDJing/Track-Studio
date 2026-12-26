// pnpm exec vitest run src/renderer/src/composables/useCachedAudioQuality.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { createSSRApp, effectScope, h, nextTick, ref, shallowRef } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { i18n, setLocale } from '@renderer/i18n'
import {
  AUDIO_QUALITY_QUERY_LIMIT,
  type AudioQualityUpdate,
  type CollectionHealthQuality
} from '@shared/collectionHealth'
import type { ISongInfo } from 'src/types/globals'
import { captureColumnFilters } from '@renderer/stores/savedSongFilters'
import { applyColumnFilter, describeColumnFilter } from '@renderer/utils/songColumnFilterEdit'
import { filterSongsBySavedFilter } from '@renderer/utils/songListColumnFilters'
import {
  buildSavedFilterConditionColumns,
  buildSavedFilterViewDefaultColumns,
  buildSongsAreaDefaultColumns,
  normalizeSongColumns
} from '@renderer/pages/modules/songsArea/composables/songColumnStorage'
import SongColumnFilterFields from '@renderer/components/SongColumnFilterFields.vue'
import AudioQualityCell from '@renderer/pages/modules/songsArea/SongListRows/AudioQualityCell.vue'
import {
  audioQualityReaderKey,
  readCachedAudioQuality,
  useCachedAudioQuality
} from './useCachedAudioQuality'

const suspicious: CollectionHealthQuality = {
  overall: 'suspicious',
  cutoffHz: 15800,
  checks: [
    { kind: 'fake24Bit', verdict: 'fail', messageCode: 'bitDepthLikelyPadded' },
    { kind: 'fakeLossless', verdict: 'fail', messageCode: 'losslessLikelyTranscode' },
    { kind: 'fakeHiRes', verdict: 'inconclusive', messageCode: 'hiResHardToTell' }
  ]
}
const normal: CollectionHealthQuality = { overall: 'looksOk', cutoffHz: null, checks: [] }
const filePath = 'C:/Music/Track.flac'

function ipcStub(
  invoke: (channel: string, payload: { filePaths: string[] }) => Promise<AudioQualityUpdate[]>
) {
  const stop = vi.fn()
  const on = vi.fn(
    (_channel: string, _listener: (_event: unknown, updates: AudioQualityUpdate[]) => void) => stop
  )
  const ipcRenderer = { invoke: vi.fn(invoke), on }
  vi.stubGlobal('window', { electron: { ipcRenderer } })
  vi.stubGlobal('navigator', { platform: 'Win32' })
  return {
    ...ipcRenderer,
    stop,
    emit: (updates: AudioQualityUpdate[]) => on.mock.calls[0][1](undefined, updates)
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  setLocale('zh-CN')
})

it('does no work when disabled, deduplicates SET rows, and keeps newer live data over a slow lookup', async () => {
  let resolve!: (value: AudioQualityUpdate[]) => void
  const ipc = ipcStub(
    () =>
      new Promise((done) => {
        resolve = done
      })
  )
  const scope = effectScope()
  const active = ref(false)
  const songs = shallowRef([
    { filePath },
    { filePath: 'c:\\music\\track.flac' },
    { filePath: '/test.wav' }
  ])
  const changed = vi.fn()
  const read = scope.run(() =>
    useCachedAudioQuality(
      () => songs.value,
      () => active.value,
      () => 'db',
      changed
    )
  )!
  try {
    expect(ipc.invoke).not.toHaveBeenCalled()
    expect(ipc.on).not.toHaveBeenCalled()
    active.value = true
    await nextTick()
    expect(ipc.invoke).toHaveBeenCalledWith('audio:quality:cached', {
      filePaths: [filePath, '/test.wav']
    })
    expect(read(filePath)).toBeUndefined()
    ipc.emit([{ filePath: '/elsewhere.wav', quality: normal }])
    expect(changed).not.toHaveBeenCalled()
    ipc.emit([{ filePath: 'c:/music/track.flac', quality: suspicious }])
    expect(read(filePath)).toBe(suspicious)
    resolve([{ filePath, quality: normal }])
    await vi.waitFor(() => expect(read('/test.wav')).toBeNull())
    expect(read(filePath)).toBe(suspicious)
    expect(changed).toHaveBeenCalledTimes(2)
    ipc.emit([{ filePath, quality: { ...suspicious } }])
    songs.value = [...songs.value].reverse()
    await nextTick()
    expect(changed).toHaveBeenCalledTimes(2)
    expect(ipc.invoke).toHaveBeenCalledTimes(1)
    ipc.emit([{ filePath, quality: null }])
    expect(read(filePath)).toBeNull()
    active.value = false
    await nextTick()
    expect(ipc.stop).toHaveBeenCalledOnce()
    expect(read(filePath)).toBeUndefined()
  } finally {
    scope.stop()
  }
})

it('drops old reads after switching libraries and skips stale batches on disposal', async () => {
  let resolve!: (value: AudioQualityUpdate[]) => void
  const ipc = ipcStub(
    () =>
      new Promise((done) => {
        resolve = done
      })
  )
  const songs = Array.from({ length: AUDIO_QUALITY_QUERY_LIMIT + 1 }, (_, i) => ({
    filePath: '/song' + i
  }))
  const scope = effectScope()
  const library = ref('first')
  const changed = vi.fn()
  const read = scope.run(() =>
    useCachedAudioQuality(
      () => songs,
      () => true,
      () => library.value,
      changed
    )
  )!
  library.value = 'second'
  await nextTick()
  resolve([{ filePath: songs[0].filePath, quality: normal }])
  await vi.waitFor(() => expect(ipc.invoke).toHaveBeenCalledTimes(2))
  expect(read(songs[0].filePath)).toBeUndefined()
  expect(ipc.invoke.mock.calls[1][1].filePaths).toHaveLength(AUDIO_QUALITY_QUERY_LIMIT)
  scope.stop()
  resolve([])
  await nextTick()
  expect(ipc.stop).toHaveBeenCalledOnce()
  expect(ipc.invoke).toHaveBeenCalledTimes(2)
  expect(changed).not.toHaveBeenCalled()
})

it('batches export reads by normalized path without changing song rows or querying missing SET references', async () => {
  const ipc = ipcStub(async (_channel, { filePaths }) =>
    filePaths.includes(filePath) ? [{ filePath, quality: normal }] : []
  )
  const songs = Array.from({ length: AUDIO_QUALITY_QUERY_LIMIT }, (_, i) => ({
    filePath: '/song' + i
  }))
  const repeated = Object.freeze({ filePath })
  const read = await readCachedAudioQuality([
    ...songs,
    repeated,
    repeated,
    { filePath: 'pending:123' }
  ])
  expect(ipc.invoke).toHaveBeenCalledTimes(2)
  expect(ipc.invoke.mock.calls[1][1].filePaths).toEqual([filePath])
  expect(read('c:\\music\\track.flac')).toEqual(normal)
  expect(read('/song0')).toBeNull()
  expect(read('pending:123')).toBeNull()
})

it('adds a persistent hidden column only to ordinary and SET layouts', () => {
  const key = 'audioQuality'
  const col = normalizeSongColumns([], 'default', true).find((item) => item.key === key)!
  expect(col).toMatchObject({ key, show: false, filterType: 'quality' })
  const saved = {
    ...col,
    show: true,
    order: 'desc',
    filterActive: true,
    filterValue: 'fakeLossless'
  }
  expect(normalizeSongColumns([saved], 'default', true)[0]).toMatchObject(saved)
  for (const mode of ['mixtape', 'netease', 'recording', 'recycle'] as const) {
    expect(buildSongsAreaDefaultColumns(mode).some((item) => item.key === key)).toBe(false)
  }
  for (const layout of ['local', 'SetLibrary', 'PioneerUsb', 'MixtapeLibrary'] as const) {
    const expected = layout === 'local' || layout === 'SetLibrary'
    const columns = buildSavedFilterConditionColumns(layout === 'local' ? 'FilterLibrary' : layout)
    expect(columns.some((item) => item.key === key)).toBe(expected)
    expect(buildSavedFilterViewDefaultColumns(layout).some((item) => item.key === key)).toBe(
      expected
    )
  }
})

it('round-trips saved quality rules, including individual failures, unknown, and negated rules', () => {
  const columns = buildSavedFilterConditionColumns('SetLibrary')
  const base = columns.find((item) => item.key === 'audioQuality')!
  const data: Record<string, CollectionHealthQuality | null> = {
    a: suspicious,
    b: normal,
    c: null,
    d: { ...normal, overall: 'inconclusive' }
  }
  const songs = ['a', 'b', 'c', 'd', 'loading'].map((filePath) => ({ filePath })) as ISongInfo[]
  const query = (value: string, negated = false) => {
    const column = applyColumnFilter(base, { type: 'quality', value, negated })
    expect(describeColumnFilter(column, 'Classic').length).toBeGreaterThan(0)
    const filters = captureColumnFilters([column])
    const matches = filterSongsBySavedFilter(songs, { filters }, columns, {
      qualityForPath: (path) => data[path]
    })
    return matches.map((song) => song.filePath)
  }
  expect(query('suspicious')).toEqual(['a'])
  expect(query('fakeLossless')).toEqual(['a'])
  expect(query('fake24Bit')).toEqual(['a'])
  expect(query('fakeHiRes')).toEqual([])
  expect(query('inconclusive')).toEqual(['d'])
  expect(query('looksOk')).toEqual(['b'])
  expect(query('unchecked')).toEqual(['c'])
  expect(query('unchecked', true)).toEqual(['a', 'b', 'd'])
  expect(query('fakeLossless', true)).toEqual(['b', 'c', 'd'])
})

it.each(['theme-light', 'theme-dark'])(
  'renders the column and quality editor in %s without native tooltips',
  async (theme) => {
    setLocale(theme === 'theme-light' ? 'zh-CN' : 'en-US')
    const app = createSSRApp({
      render: () =>
        h('div', { class: theme }, [
          h(AudioQualityCell, { filePath }),
          h(SongColumnFilterFields, { type: 'quality', initText: 'fakeLossless' })
        ])
    })
    app.use(i18n)
    app.provide(audioQualityReaderKey, () => suspicious)
    const html = await renderToString(app)
    expect(html).toContain('suspicious')
    expect(html).toContain('quality-filter-grid')
    expect(html).toContain(theme === 'theme-light' ? '疑似假无损' : 'Fake lossless')
    expect(html).not.toContain(' title=')
    expect(html).not.toContain('radio-group')
  }
)
