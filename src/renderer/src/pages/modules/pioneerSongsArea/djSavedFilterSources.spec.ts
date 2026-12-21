import { createPinia, setActivePinia } from 'pinia'
import { computed, effectScope, ref, shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { IPioneerPlaylistTrack, IPioneerPlaylistTreeNode, ISongInfo } from 'src/types/globals'
import {
  EXTERNAL_COLLECTION_PLAYLIST_ID,
  REKORDBOX_COLLECTION_PLAYLIST_ID
} from '@shared/djLibraryCollection'
import {
  applySavedColumnFilters,
  getDjSavedFilterSourceKey,
  type SavedSongFilter,
  useSavedSongFiltersStore
} from '@renderer/stores/savedSongFilters'
import { clearRekordboxSourceCache } from '@renderer/utils/rekordboxLibraryCache'
import {
  buildSavedFilterConditionColumns,
  buildSavedFilterViewDefaultColumns
} from '../songsArea/composables/songColumnStorage'
import {
  getDjSavedFilterOptions,
  loadDjSavedFilterTracks,
  readDjSourceRevision,
  resolveDjSavedFilterSources
} from './djSavedFilterSources'
import { useDjSavedFilter } from './useDjSavedFilter'
import { usePioneerSongsProjection } from './usePioneerSongsProjection'

const node = (
  id: number,
  name: string,
  flags: Partial<IPioneerPlaylistTreeNode> = {}
): IPioneerPlaylistTreeNode => ({
  id,
  name,
  parentId: 0,
  order: id,
  sortOrder: id,
  isFolder: false,
  ...flags
})

const tree = [
  node(REKORDBOX_COLLECTION_PLAYLIST_ID, '全部曲目', { isAllTracks: true }),
  node(100, 'History', {
    isFolder: true,
    isHistory: true,
    children: [node(101, 'Last set', { isHistory: true })]
  }),
  node(10, 'Warmup', {
    isFolder: true,
    children: [node(11, 'Friday'), node(12, 'Smart', { isSmartPlaylist: true })]
  }),
  node(20, 'Weekend')
]
const options = getDjSavedFilterOptions(tree)
const source = {
  key: 'sample-key',
  rootPath: '/sample-rkb',
  cacheKey: 'sample-cache',
  revision: 'rev-1'
}
const track = (
  playlistId: number,
  rowKey: string,
  bpm: number,
  title: string
): IPioneerPlaylistTrack => ({
  playlistId,
  rowKey,
  bpm,
  title,
  trackId: 1,
  playlistName: 'Source',
  entryIndex: 1,
  artist: 'Artist',
  album: '',
  label: '',
  genre: 'House',
  filePath: '/same.wav',
  fileName: 'same.wav',
  fileFormat: 'WAV',
  container: 'wav',
  duration: '04:00',
  durationSec: 240
})

let projectionScope: ReturnType<typeof effectScope> | undefined
afterEach(() => {
  projectionScope?.stop()
  projectionScope = undefined
  clearRekordboxSourceCache(source.cacheKey)
  vi.unstubAllGlobals()
})

it('expands folders once, retains other selected playlists and supports the whole collection', () => {
  expect(options.map((option) => option.uuid)).toEqual(['10', '11', '20'])
  expect(
    resolveDjSavedFilterSources(
      {
        scope: 'selection',
        targets: [
          { kind: 'folder', uuid: '10' },
          { kind: 'playlist', uuid: '11' },
          { kind: 'playlist', uuid: '20' },
          { kind: 'playlist', uuid: '99' }
        ]
      },
      options,
      'Collection'
    )
  ).toEqual({
    sources: [
      { id: 11, label: 'Warmup / Friday' },
      { id: 20, label: 'Weekend' }
    ],
    missing: 1
  })
  expect(
    resolveDjSavedFilterSources({ scope: 'library', targets: [] }, options, 'Collection')
  ).toEqual({
    sources: [{ id: REKORDBOX_COLLECTION_PLAYLIST_ID, label: 'Collection' }],
    missing: 0
  })
})

it('loads only desktop metadata, reuses the current revision, and rejects a different database', async () => {
  function response(id: number, sourceKey = source.key) {
    return {
      sourceKey,
      sourceRootPath: source.rootPath,
      tracks: [track(id, String(id), 124, 'Avenue')]
    }
  }
  const invoke = vi.fn(async (_channel: string, id: number) => response(id))
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const sources = [
    { id: 11, label: 'Friday' },
    { id: 20, label: 'Weekend' }
  ]
  expect(
    (await loadDjSavedFilterTracks(sources, source, () => true)).map((row) => row.rowKey)
  ).toEqual(['11', '20'])
  await loadDjSavedFilterTracks(sources, source, () => true)
  expect(invoke.mock.calls).toEqual([
    ['rekordbox-desktop-library:load-playlist-tracks-meta', 11],
    ['rekordbox-desktop-library:load-playlist-tracks-meta', 20]
  ])
  invoke.mockImplementation(async (_channel, id) => response(id, 'other-library'))
  await expect(
    loadDjSavedFilterTracks(sources, { ...source, revision: 'rev-2' }, () => true)
  ).rejects.toThrow('DJ library playlist source changed')
})

it.each(['deviceLibrary', 'oneLibrary'] as const)(
  'reads all %s playlists using the mounted path and device ID',
  async (libraryType) => {
    const usb = { uuid: 'test-usb', libraryType }
    const rootPath = '/Volumes/USB'
    const invoke = vi.fn(async (channel: string, drivePath: string, id: number) =>
      channel.endsWith(':source-revision')
        ? { revision: 'rev-1' }
        : { drivePath, libraryType, tracks: [track(id, String(id), 125, 'Avenue')] }
    )
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    const { sources } = resolveDjSavedFilterSources(
      { scope: 'library', targets: [] },
      options,
      'Collection',
      null,
      usb
    )
    expect(sources).toEqual([
      { id: 11, label: 'Warmup / Friday' },
      { id: 20, label: 'Weekend' }
    ])
    expect(await readDjSourceRevision(null, rootPath, usb)).toBe('rev-1')
    expect(
      (await loadDjSavedFilterTracks(sources, { ...source, rootPath, usb }, () => true)).map(
        ({ playlistId }) => playlistId
      )
    ).toEqual([11, 20])
    expect(invoke.mock.calls).toEqual([
      ['pioneer-device-library:source-revision', rootPath, libraryType, usb.uuid],
      ['pioneer-device-library:load-playlist-tracks-meta', rootPath, 11, libraryType, usb.uuid],
      ['pioneer-device-library:load-playlist-tracks-meta', rootPath, 20, libraryType, usb.uuid]
    ])
  }
)

it('binds each saved USB scope to its persistent ID and export format instead of the current mount', () => {
  const browser = {
    selectedSourceKind: 'usb' as const,
    selectedSourceKey: 'disk8',
    selectedLibraryType: 'oneLibrary' as const,
    usbUuid: 'test-usb'
  }
  const key = getDjSavedFilterSourceKey(browser)
  expect(key).toBeTruthy()
  expect(getDjSavedFilterSourceKey({ ...browser, selectedSourceKey: 'disk10' })).toBe(key)
  expect(getDjSavedFilterSourceKey({ ...browser, usbUuid: 'other-usb' })).not.toBe(key)
  expect(getDjSavedFilterSourceKey({ ...browser, selectedLibraryType: 'deviceLibrary' })).not.toBe(
    key
  )
  expect(getDjSavedFilterSourceKey({ ...browser, usbUuid: undefined })).toBeUndefined()
})

it.each(['serato', 'traktor'] as const)(
  'scopes reads to the selected %s source and uses its collection ID',
  async (kind) => {
    const externalSource = {
      ...source,
      rootPath: `/fixtures/${kind}`,
      cacheKey: `saved-filter-test::${kind}`,
      externalKind: kind
    }
    const invoke = vi.fn(async (channel: string, request: { playlistId?: number }) => {
      if (channel === 'external-library:source-revision') return { revision: 'rev-1' }
      return { tracks: [track(request.playlistId!, 'row', 125, 'Avenue')] }
    })
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    try {
      const { sources } = resolveDjSavedFilterSources(
        { scope: 'library', targets: [] },
        options,
        'Collection',
        kind
      )
      expect(sources).toEqual([{ id: EXTERNAL_COLLECTION_PLAYLIST_ID, label: 'Collection' }])
      expect(await readDjSourceRevision(kind, externalSource.rootPath)).toBe('rev-1')
      const selected = [...sources, { id: 20, label: 'Weekend' }]
      const result = await loadDjSavedFilterTracks(selected, externalSource, () => true)
      expect(result.map(({ playlistId }) => playlistId)).toEqual([
        EXTERNAL_COLLECTION_PLAYLIST_ID,
        20
      ])
      await loadDjSavedFilterTracks(selected, externalSource, () => true)
      expect(invoke.mock.calls).toEqual([
        ['external-library:source-revision', { kind, path: externalSource.rootPath }],
        [
          'external-library:load-playlist-tracks',
          { kind, path: externalSource.rootPath, playlistId: EXTERNAL_COLLECTION_PLAYLIST_ID }
        ],
        [
          'external-library:load-playlist-tracks',
          { kind, path: externalSource.rootPath, playlistId: 20 }
        ]
      ])
    } finally {
      clearRekordboxSourceCache(externalSource.cacheKey)
    }
  }
)

it.each([
  ['RekordboxDesktop', null],
  ['SeratoLibrary', 'serato'],
  ['TraktorLibrary', 'traktor']
] as const)(
  'uses two independent filter layers and keeps repeated %s entries',
  async (library, kind) => {
    setActivePinia(createPinia())
    const originalTracks = shallowRef([
      track(11, 'a', 124, 'Glass Avenue'),
      track(11, 'b', 128, 'Night Avenue'),
      track(20, 'c', 124, 'Sunset Avenue')
    ])
    const visibleSongs = shallowRef<ISongInfo[]>([])
    const savedFilterColumns = applySavedColumnFilters(buildSavedFilterConditionColumns(library), [
      {
        key: 'bpm',
        filterActive: true,
        filterOp: 'between',
        filterNumber: '122',
        filterNumberTo: '126'
      }
    ])
    const columns = buildSavedFilterViewDefaultColumns(library)
    const columnData = ref(columns)
    const setSavedFilterCount = vi.fn()
    vi.stubGlobal('window', { electron: { ipcRenderer: { on: vi.fn(), removeListener: vi.fn() } } })
    projectionScope = effectScope()
    const params: Parameters<typeof usePioneerSongsProjection>[0] = {
      originalTracks,
      visibleSongs,
      columnData,
      savedFilterColumns: computed(() => savedFilterColumns),
      getSavedPlaylistPath: (id) => String(id),
      setSavedFilterCount,
      selectedRowKeys: ref([]),
      selectedSourceRootPath: computed(() => source.rootPath),
      selectedSourceName: computed(() => source.rootPath),
      selectedSourceKind: computed(() => (kind ? '' : 'desktop')),
      selectedLibraryType: computed(() => 'masterDb'),
      selectedExternalKind: computed(() => kind),
      isExternalSource: computed(() => Boolean(kind)),
      getKeyDisplayStyle: () => 'Camelot',
      getCurrentPlaybackListKey: () => 'saved-filter:fixture',
      getPlayingSongListUUID: () => '',
      setPlayingSongListData: vi.fn(),
      emitPioneerSongsAreaLog: vi.fn()
    }
    const projection = projectionScope.run(() => usePioneerSongsProjection(params))!
    await projection.applyFiltersAndSorting()
    expect(
      visibleSongs.value.map(({ mixtapeItemId, originalPlaylistPath }) => [
        mixtapeItemId,
        originalPlaylistPath
      ])
    ).toEqual([
      ['a', '11'],
      ['c', '20']
    ])
    expect(setSavedFilterCount).toHaveBeenLastCalledWith(2)
    const unchanged = visibleSongs.value
    expect(await projection.applyFiltersAndSortingMerged(originalTracks.value)).toBe(false)
    expect(visibleSongs.value).toBe(unchanged)
    columnData.value = applySavedColumnFilters(columns, [
      { key: 'title', filterActive: true, filterValue: 'Sunset' }
    ])
    await projection.applyFiltersAndSorting()
    expect(visibleSongs.value.map(({ mixtapeItemId }) => mixtapeItemId)).toEqual(['c'])
    expect(setSavedFilterCount).toHaveBeenLastCalledWith(2)
  }
)

it('restores each DJ library and source key without mixing saved rules', () => {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key),
    setItem: (key: string, value: string) => data.set(key, value)
  })
  setActivePinia(createPinia())
  const entries = (['RekordboxDesktop', 'SeratoLibrary', 'TraktorLibrary'] as const).map(
    (library) =>
      useSavedSongFiltersStore().save(
        'library',
        library,
        'House',
        {
          scope: 'library',
          targets: [],
          filters: [{ key: 'genre', filterActive: true, filterValue: 'House' }]
        },
        source.key
      )
  )
  setActivePinia(createPinia())
  expect(useSavedSongFiltersStore().list('library')).toEqual(entries)
})

it('bounds retries for a changing DJ source and publishes only a stable revision', async () => {
  let revision = 0
  let stable = false
  const invoke = vi.fn(async (channel: string, playlistId: number) => {
    if (channel.endsWith('source-revision')) {
      return { revision: stable ? 'stable' : String(++revision) }
    }
    return {
      sourceKey: source.key,
      sourceRootPath: source.rootPath,
      tracks: [track(playlistId, 'ready', 120, 'Validated')]
    }
  })
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    electron: { ipcRenderer: { invoke } }
  })
  const scope = effectScope()
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const query = ref<SavedSongFilter>({
      id: 'saved-filter:unstable',
      name: 'Test',
      sourceLibrary: 'RekordboxDesktop',
      sourceKey: source.key,
      scope: 'selection',
      targets: [
        { uuid: '11', kind: 'playlist' },
        { uuid: 'removed', kind: 'playlist' }
      ],
      filters: []
    })
    const tracks = ref<IPioneerPlaylistTrack[]>([])
    const project = vi.fn(async () => true)
    const loading = ref(false)
    const view = scope.run(() =>
      useDjSavedFilter({
        query: computed(() => query.value),
        sourceKey: computed(() => source.key),
        rootPath: computed(() => source.rootPath),
        cacheKey: computed(() => source.cacheKey),
        externalKind: computed(() => null),
        usb: computed(() => undefined),
        treeNodes: computed(() => tree),
        applyUsbTree: vi.fn(),
        originalTracks: tracks,
        visibleSongs: ref([]),
        selectedKeys: ref([]),
        loading,
        project
      })
    )!
    await vi.waitFor(() => expect(view.loadError.value).toBe(true))
    expect(revision).toBe(4)
    expect(project).not.toHaveBeenCalled()
    expect(tracks.value).toEqual([])
    expect(loading.value).toBe(false)
    stable = true
    await view.refresh()
    expect(project).toHaveBeenCalledOnce()
    expect(tracks.value).toMatchObject([{ rowKey: 'ready' }])
    expect(view.loadError.value).toBe(false)
    expect(view.notice.value).toContain('1')
  } finally {
    scope.stop()
    report.mockRestore()
  }
})
