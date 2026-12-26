import { createPinia, setActivePinia } from 'pinia'
import { computed, effectScope, nextTick, shallowRef } from 'vue'
import { expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import {
  applySavedColumnFilters,
  getSavedFilterTrackKey,
  useSavedSongFiltersStore
} from '@renderer/stores/savedSongFilters'
import { usePlaylistViewSettingsStore } from '@renderer/stores/playlistViewSettings'
import { libraryTreeTrackCountMap } from '@renderer/utils/libraryTreeSort'
import {
  loadSavedFilterTracks,
  verifySavedFilterTracksForSet,
  verifySavedMixtapeTracks
} from './savedFilterTracks'
import { useSavedFilterPane } from './useSavedFilterPane'
import { buildSongsAreaDefaultColumns, useSongsAreaColumns } from './useSongsAreaColumns'

vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    getLibraryTreeByUUID: () => null,
    findDirPathByUuid: (uuid: string) => {
      if (uuid === 'staging') return 'library/FilterLibrary/Incoming/Staging'
      if (uuid === 'queue') return 'library/FilterLibrary/Queue'
      if (uuid === 'disco') return 'library/CuratedLibrary/Disco'
      return ''
    },
    buildDisplayPathByUuid: (uuid: string, { includeLibraryName = true } = {}) =>
      uuid.startsWith('set-') && includeLibraryName ? `SET 库 / ${uuid}` : uuid
  }
}))

const titleCondition = (value: string) => [{ key: 'title', filterActive: true, filterValue: value }]

it('keeps each SET occurrence and its original position through filtering and reuse', async () => {
  setActivePinia(createPinia())
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  const setRow = (setItemId: string, playlistTrackNumber: number, fileMissing = false) => ({
    setItemId,
    playlistTrackNumber,
    filePath: 'glass.wav',
    title: 'Glass Avenue',
    fileMissing
  })
  const sources = new Map([
    ['set-a', [setRow('a1', 1), setRow('a3', 3), setRow('missing', 4, true)]],
    ['set-b', [setRow('b2', 2)]]
  ])
  const invoke = vi.fn(async (_channel: string, uuid: string) => ({ scanData: sources.get(uuid) }))
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const scope = effectScope()
  try {
    const runtime = useRuntimeStore()
    runtime.libraryTree = {
      uuid: 'library-id',
      type: 'root',
      dirName: 'library',
      children: [
        {
          uuid: 'set-library',
          type: 'library',
          dirName: 'SetLibrary',
          children: [
            {
              uuid: 'old-sets',
              type: 'dir',
              dirName: 'Old SETs',
              children: [{ uuid: 'set-a', type: 'setList', dirName: 'SET A' }]
            },
            { uuid: 'set-b', type: 'setList', dirName: 'SET B' },
            { uuid: 'unselected', type: 'setList', dirName: 'Other SET' }
          ]
        }
      ]
    }
    const rule = useSavedSongFiltersStore().save('library-id', 'SetLibrary', 'Avenue', {
      scope: 'selection',
      targets: [
        { uuid: 'old-sets', kind: 'folder' },
        { uuid: 'set-b', kind: 'playlist' }
      ],
      filters: titleCondition('Avenue')
    })
    const state = runtime.songsAreaPanels.panes.single
    state.songListUUID = rule.id
    const pane = scope.run(() => useSavedFilterPane(runtime, state))!
    expect(pane.sourceMissing.value).toBe(false)
    const rows = (await pane.load(() => true))!
    expect(invoke.mock.calls).toEqual([
      ['setList:load-items', 'set-a', { requireComplete: true }],
      ['setList:load-items', 'set-b', { requireComplete: true }]
    ])
    expect(
      rows.map((song) => [song.setItemId, song.playlistTrackNumber, song.originalPlaylistPath])
    ).toEqual([
      ['a1', 1, 'set-a'],
      ['a3', 3, 'set-a'],
      ['b2', 2, 'set-b']
    ])
    const columns = scope.run(() =>
      useSongsAreaColumns({
        runtime,
        songsAreaState: state,
        originalSongInfoArr: shallowRef(rows),
        shouldPersistToLocalStorage: () => true,
        savedFilterQuery: pane.query,
        savedFilterColumns: pane.definitionColumns
      })
    )!
    columns.applyFiltersAndSorting()
    expect(state.songInfoArr.map((song) => song.setItemId)).toEqual(['a1', 'a3', 'b2'])
    expect(
      columns.columnData.value.find(({ key }) => key === 'originalPlaylistPath')?.columnName
    ).toBe('savedFilters.sourceSet')
    expect(columns.columnData.value.find(({ key }) => key === 'playlistTrackNumber')?.show).toBe(
      true
    )
    expect(columns.columnData.value.slice(0, 3).map(({ key }) => key)).toEqual([
      'index',
      'originalPlaylistPath',
      'playlistTrackNumber'
    ])
    const settings = usePlaylistViewSettingsStore()
    settings.setIndependent('library-id', rule.id, 'default', true, false, true)
    expect(columns.independentSettings.value).toBe(true)
    expect(settings.getPlaylist('library-id', rule.id, true)?.columns[2].key).toBe(
      'playlistTrackNumber'
    )
    expect(
      settings.getSavedFilterSharedColumns(true).some(({ key }) => key === 'playlistTrackNumber')
    ).toBe(false)
    expect(await verifySavedFilterTracksForSet([rows[1], rows[2]])).toEqual([rows[1], rows[2]])
    sources.set('set-a', [setRow('a1', 1)])
    expect(await verifySavedFilterTracksForSet([rows[1], rows[2]])).toEqual([])
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})

it('keeps Mixtape clips distinct and verifies the exact source clip and audio before reuse', async () => {
  setActivePinia(createPinia())
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  const clip = (id: string, startSec: number) => ({
    id,
    filePath: '/music/glass.wav',
    originPlaylistUuid: 'original-songs',
    infoJson: JSON.stringify({ title: 'Glass Avenue', startSec })
  })
  const first = clip('a1', 0)
  const second = clip('a2', 95)
  const third = clip('b1', 37)
  const items = new Map([
    ['mix-a', [first, second]],
    ['mix-b', [third]]
  ])
  let audioPresent = true
  const invoke = vi.fn(async (channel: string, payload: { playlistId: string } | string[]) => {
    if (channel === 'get-file-sizes' && Array.isArray(payload)) {
      return payload.map((path) => ({ path, size: audioPresent ? 300 : null }))
    }
    if (channel !== 'mixtape:list' || Array.isArray(payload)) throw new Error(channel)
    return { items: items.get(payload.playlistId) }
  })
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const scope = effectScope()
  try {
    const runtime = useRuntimeStore()
    runtime.libraryTree = {
      uuid: 'library-id',
      type: 'root',
      dirName: 'library',
      children: [
        {
          uuid: 'mixtape-library',
          type: 'library',
          dirName: 'MixtapeLibrary',
          children: [
            {
              uuid: 'archive',
              type: 'dir',
              dirName: 'Archive',
              children: [{ uuid: 'mix-a', type: 'mixtapeList', dirName: 'Mix A' }]
            },
            { uuid: 'mix-b', type: 'mixtapeList', dirName: 'Mix B' },
            { uuid: 'unselected', type: 'mixtapeList', dirName: 'Other Mix' }
          ]
        }
      ]
    }
    const query = useSavedSongFiltersStore().save('library-id', 'MixtapeLibrary', 'Avenue', {
      scope: 'selection',
      targets: [
        { uuid: 'archive', kind: 'folder' },
        { uuid: 'mix-b', kind: 'playlist' }
      ],
      filters: titleCondition('Avenue')
    })
    const state = runtime.songsAreaPanels.panes.single
    state.songListUUID = query.id
    const pane = scope.run(() => useSavedFilterPane(runtime, state))!
    const rows = (await pane.load(() => true))!
    expect(invoke.mock.calls).toEqual([
      ['mixtape:list', { playlistId: 'mix-a', readOnly: true }],
      ['mixtape:list', { playlistId: 'mix-b', readOnly: true }]
    ])
    expect(
      rows.map((song) => [
        getSavedFilterTrackKey(song),
        song.originalPlaylistPath,
        song.mixtapeStartSec,
        song.mixtapeOriginPlaylistUuid
      ])
    ).toEqual([
      ['a1', 'Archive / Mix A', 0, 'original-songs'],
      ['a2', 'Archive / Mix A', 95, 'original-songs'],
      ['b1', 'Mix B', 37, 'original-songs']
    ])
    expect(await verifySavedMixtapeTracks([rows[1], rows[2]])).toEqual([rows[1], rows[2]])
    audioPresent = false
    expect(await verifySavedMixtapeTracks([rows[1]])).toEqual([])
    audioPresent = true
    items.set('mix-a', [first])
    expect(await verifySavedMixtapeTracks([rows[1], rows[2]])).toEqual([])
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})

it('combines scoped sources once, follows folder moves and reads legacy scopes', async () => {
  setActivePinia(createPinia())
  const legacy = {
    id: 'saved-filter:legacy',
    name: 'Avenue',
    scope: 'library',
    playlistUuid: '',
    filters: titleCondition('Avenue')
  }
  vi.stubGlobal('localStorage', {
    getItem: () =>
      JSON.stringify([
        legacy,
        {
          ...legacy,
          id: 'saved-filter:legacy-playlist',
          scope: 'playlist',
          playlistUuid: 'disco'
        },
        {
          ...legacy,
          id: 'saved-filter:legacy-folder',
          sourceLibrary: 'FilterLibrary',
          scope: 'folder',
          scopeUuid: 'incoming'
        }
      ]),
    setItem: vi.fn()
  })
  const invoke = vi.fn(async (_channel: string, { songListUUID }: { songListUUID: string }) => ({
    hit: true,
    items: [{ filePath: `${songListUUID}.wav` }]
  }))
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const scope = effectScope()
  try {
    const runtime = useRuntimeStore()
    runtime.libraryTree = {
      uuid: 'library-id',
      type: 'root',
      dirName: 'library',
      children: [
        {
          uuid: 'filter-library',
          type: 'library',
          dirName: 'FilterLibrary',
          children: [
            {
              uuid: 'incoming',
              type: 'dir',
              dirName: 'Incoming',
              children: [{ uuid: 'staging', type: 'songList', dirName: 'Staging' }]
            },
            { uuid: 'queue', type: 'songList', dirName: 'Queue' }
          ]
        },
        {
          uuid: 'curated-library',
          type: 'library',
          dirName: 'CuratedLibrary',
          children: [{ uuid: 'disco', type: 'songList', dirName: 'Disco' }]
        }
      ]
    }
    const store = useSavedSongFiltersStore()
    expect(store.get('library-id', legacy.id)?.sourceLibrary).toBe('CuratedLibrary')
    expect(store.get('library-id', 'saved-filter:legacy-playlist')?.targets).toEqual([
      { uuid: 'disco', kind: 'playlist' }
    ])
    expect(store.get('library-id', 'saved-filter:legacy-folder')?.targets).toEqual([
      { uuid: 'incoming', kind: 'folder' }
    ])
    const incoming = store.save('library-id', 'FilterLibrary', 'Avenue', {
      scope: 'selection',
      targets: [{ uuid: 'incoming', kind: 'folder' }],
      filters: titleCondition('Avenue')
    })
    const state = runtime.songsAreaPanels.panes.single
    const pane = scope.run(() => useSavedFilterPane(runtime, state))!
    state.songListUUID = incoming.id
    expect((await pane.load(() => true))?.map((song) => song.savedFilterSourceUuid)).toEqual([
      'staging'
    ])
    const filterLibrary = runtime.libraryTree.children![0]
    const [folder, queue] = filterLibrary.children!
    store.update('library-id', {
      ...incoming,
      targets: [
        ...incoming.targets,
        { uuid: 'queue', kind: 'playlist' },
        { uuid: 'staging', kind: 'playlist' },
        { uuid: 'disco', kind: 'playlist' }
      ]
    })
    expect(pane.sourceMissing.value).toBe(true)
    expect((await pane.load(() => true))?.map((song) => song.savedFilterSourceUuid)).toEqual([
      'staging',
      'queue'
    ])
    folder.dirName = 'Renamed'
    folder.children!.push({ uuid: 'nested', type: 'dir', dirName: 'Nested', children: [queue] })
    filterLibrary.children!.pop()
    expect((await pane.load(() => true))?.map((song) => song.savedFilterSourceUuid)).toEqual([
      'staging',
      'queue'
    ])
    store.update('library-id', incoming)
    folder.children = []
    expect(pane.sourceMissing.value).toBe(false)
    expect(pane.emptyState.value?.title).toBe(t('savedFilters.emptyFolder'))
    expect(await pane.load(() => true)).toEqual([])
    filterLibrary.children = []
    expect(pane.sourceMissing.value).toBe(true)
    expect(pane.emptyState.value).toEqual({
      title: t('savedFilters.unavailableTargets', { count: 1 }),
      hint: ''
    })
    expect(await pane.load(() => true)).toEqual([])

    state.songListUUID = legacy.id
    expect((await pane.load(() => true))?.map((song) => song.savedFilterSourceUuid)).toEqual([
      'disco'
    ])

    state.songListUUID = incoming.id
    store.update('library-id', { ...incoming, targets: [{ uuid: 'disco', kind: 'playlist' }] })
    expect(pane.sourceMissing.value).toBe(true)
    expect(await pane.load(() => true)).toEqual([])
    expect(invoke).toHaveBeenCalledTimes(6)
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})

it('keeps both filter layers when switching and resetting the saved view layout', async () => {
  setActivePinia(createPinia())
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key)
  })
  const scope = effectScope()

  try {
    const runtime = useRuntimeStore()
    runtime.libraryTree = { uuid: 'library-id', type: 'root', dirName: 'library', children: [] }
    const state = runtime.songsAreaPanels.panes.single
    const savedFilters = useSavedSongFiltersStore()
    const viewSettings = usePlaylistViewSettingsStore()
    const definition = savedFilters.save(runtime.libraryTree.uuid, 'CuratedLibrary', 'Avenue', {
      scope: 'selection',
      targets: [{ uuid: 'incoming', kind: 'folder' }],
      filters: titleCondition('Avenue')
    })
    const defaults = buildSongsAreaDefaultColumns('default')
    storage.set(
      'playlistViewSettings:v1:library-id',
      JSON.stringify({
        'saved-filter:legacy': {
          enabled: true,
          mode: 'default',
          columns: applySavedColumnFilters(defaults, titleCondition('Legacy')),
          compatibleKeyOnly: true
        }
      })
    )
    const legacy = viewSettings.getPlaylist('library-id', 'saved-filter:legacy', true)
    expect(legacy?.enabled).toBe(true)
    expect(legacy?.columns.find(({ key }) => key === 'title')?.filterActive).toBeUndefined()
    expect(legacy?.savedColumnFilters?.[0]?.filterValue).toBe('Legacy')
    viewSettings.updateSharedColumns(
      'default',
      applySavedColumnFilters(defaults, titleCondition('Lights'))
    )
    state.songListUUID = definition.id
    const query = computed(() => savedFilters.get(runtime.libraryTree.uuid, state.songListUUID))
    const definitionColumns = computed(() =>
      applySavedColumnFilters(defaults, query.value?.filters ?? [])
    )
    const originalSongInfoArr = shallowRef([
      { filePath: 'glass.wav', title: 'Glass Avenue' },
      { filePath: 'sunset.wav', title: 'Sunset Avenue' },
      { filePath: 'lights.wav', title: 'Amber Lights' }
    ] as ISongInfo[])
    const columns = scope.run(() =>
      useSongsAreaColumns({
        runtime,
        songsAreaState: state,
        originalSongInfoArr,
        shouldPersistToLocalStorage: () => true,
        savedFilterQuery: query,
        savedFilterColumns: definitionColumns
      })
    )!
    const visible = () => state.songInfoArr.map(({ filePath }) => filePath)
    const currentTitle = () => columns.columnData.value.find(({ key }) => key === 'title')!
    const setIndependent = (enabled: boolean) =>
      viewSettings.setIndependent('library-id', definition.id, 'default', enabled, false, true)
    const resizeTitle = (width: number) =>
      columns.handleColumnsUpdate(
        columns.columnData.value.map((column) =>
          column.key === 'title' ? { ...column, width } : column
        )
      )

    columns.applyFiltersAndSorting()
    expect(visible()).toEqual(['glass.wav', 'sunset.wav'])
    expect(columns.columnData.value.some(({ key }) => key === 'originalPlaylistPath')).toBe(true)
    expect(columns.columnData.value.some(({ filterActive }) => filterActive)).toBe(false)

    columns.handleColumnsUpdate(
      applySavedColumnFilters(columns.columnData.value, titleCondition('Glass'))
    )
    expect(visible()).toEqual(['glass.wav'])
    expect(columns.independentSettings.value).toBe(false)
    expect(viewSettings.getPlaylist('library-id', definition.id, true)?.columns).toEqual([])
    resizeTitle(480)
    expect(
      viewSettings.getSavedFilterSharedColumns(true).find(({ key }) => key === 'title')?.width
    ).toBe(480)

    setIndependent(true)
    expect(currentTitle().width).toBe(480)
    resizeTitle(600)
    columns.colMenuClick(currentTitle())
    setIndependent(false)
    expect(currentTitle().width).toBe(480)
    expect(currentTitle().order).toBeUndefined()
    expect(visible()).toEqual(['glass.wav'])
    resizeTitle(510)
    setIndependent(true)
    expect(currentTitle().width).toBe(600)
    expect(currentTitle().order).toBe('asc')
    columns.resetToSharedSettings()
    expect(columns.independentSettings.value).toBe(true)
    expect(currentTitle().width).toBe(510)
    expect(currentTitle().order).toBeUndefined()
    expect(currentTitle().filterValue).toBe('Glass')
    expect(visible()).toEqual(['glass.wav'])
    expect(savedFilters.get(runtime.libraryTree.uuid, definition.id)?.filters).toEqual(
      titleCondition('Avenue')
    )
    expect(
      viewSettings.getSharedColumns('default', true).find(({ key }) => key === 'title')?.filterValue
    ).toBe('Lights')
    expect(
      viewSettings.getSharedColumns('default', true).find(({ key }) => key === 'title')?.width
    ).toBe(defaults.find(({ key }) => key === 'title')?.width)

    savedFilters.update(runtime.libraryTree.uuid, {
      ...definition,
      filters: titleCondition('Sunset')
    })
    await nextTick()
    expect(visible()).toEqual([])
    columns.handleColumnsUpdate(applySavedColumnFilters(columns.columnData.value, []))
    expect(visible()).toEqual(['sunset.wav'])
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})

it('keeps unreadable or mismatched source responses separate from a legitimately empty playlist', async () => {
  const invoke = vi.fn()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  try {
    const source = [{ uuid: 'set-a', path: '' }]
    const load = () => loadSavedFilterTracks(source, () => true, 'SetLibrary')
    invoke.mockResolvedValueOnce({ scanData: [], songListUUID: 'another' })
    await expect(load()).rejects.toThrow('Saved filter source did not return its track list')
    invoke.mockRejectedValueOnce(new Error('SET read failed'))
    await expect(load()).rejects.toThrow('SET read failed')
    invoke.mockResolvedValueOnce({ scanData: [], songListUUID: 'set-a' })
    await expect(load()).resolves.toEqual([])
    invoke.mockResolvedValueOnce({
      scanData: [
        {
          filePath: 'G:/set/track-a.mp3',
          setItemId: 'set-item-a',
          orderBlockId: 'set-block-1'
        } as ISongInfo
      ],
      songListUUID: 'set-a'
    })
    const loadedSetTracks = await load()
    expect(loadedSetTracks).toHaveLength(1)
    expect(loadedSetTracks[0]?.orderBlockId).toBeUndefined()
    invoke.mockResolvedValueOnce({ hit: true }).mockResolvedValueOnce({ scanData: [] })
    await expect(
      loadSavedFilterTracks([{ uuid: 'staging', path: 'source' }], () => true, 'FilterLibrary')
    ).resolves.toEqual([])
    expect(invoke).toHaveBeenLastCalledWith('scanSongList', 'source', 'staging')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('drops an old source response even when the smart playlist scope changes away and back', async () => {
  setActivePinia(createPinia())
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  let resolve!: (result: unknown) => void
  const invoke = vi.fn(
    () =>
      new Promise((done) => {
        resolve = done
      })
  )
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const scope = effectScope()
  try {
    const runtime = useRuntimeStore()
    runtime.libraryTree = {
      uuid: 'source-root',
      type: 'root',
      dirName: 'library',
      children: [
        {
          uuid: 'set-library',
          type: 'library',
          dirName: 'SetLibrary',
          children: [
            { uuid: 'set-a', type: 'setList', dirName: 'A' },
            { uuid: 'set-b', type: 'setList', dirName: 'B' }
          ]
        }
      ]
    }
    const store = useSavedSongFiltersStore()
    const rule = store.save('source-root', 'SetLibrary', 'One', {
      scope: 'selection',
      targets: [{ uuid: 'set-a', kind: 'playlist' }],
      filters: titleCondition('A')
    })
    const state = runtime.songsAreaPanels.panes.single
    state.songListUUID = rule.id
    const pane = scope.run(() => useSavedFilterPane(runtime, state))!
    const loading = pane.load(() => true)
    store.update('source-root', { ...rule, targets: [{ uuid: 'set-b', kind: 'playlist' }] })
    store.update('source-root', rule)
    resolve({ scanData: [{ filePath: 'outdated.wav', setItemId: 'item' }] })
    await expect(loading).resolves.toBeNull()
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})

it('verifies stale sources on open when a later rule group uses cue state', async () => {
  setActivePinia(createPinia())
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  const invoke = vi.fn(async (channel: string, payload: { requireVerified?: boolean }) => {
    if (channel === 'playlist:fast-open') {
      return { hit: !payload.requireVerified, items: [{ filePath: 'stale.wav' }] }
    }
    if (channel === 'song-search:playlist-fast-load') {
      return {
        hit: true,
        items: [
          { filePath: 'ready.wav', hotCues: [{ slot: 0, sec: 1 }] },
          { filePath: 'pending.wav' }
        ]
      }
    }
    throw new Error(channel)
  })
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const scope = effectScope()
  try {
    const runtime = useRuntimeStore()
    runtime.libraryTree = {
      uuid: 'library-id',
      type: 'root',
      dirName: 'library',
      children: [
        {
          uuid: 'curated',
          type: 'library',
          dirName: 'CuratedLibrary',
          children: [{ uuid: 'disco', type: 'songList', dirName: 'Disco' }]
        }
      ]
    }
    const state = runtime.songsAreaPanels.panes.single
    const filters = titleCondition('Avenue')
    const entry = useSavedSongFiltersStore().save('library-id', 'CuratedLibrary', 'Pending', {
      scope: 'library',
      targets: [],
      filters,
      groups: [{ filters }, { filters: [{ key: 'noCues', filterActive: true }] }]
    })
    state.songListUUID = entry.id
    const pane = scope.run(() => useSavedFilterPane(runtime, state))!
    const rows = (await pane.load(() => true))!
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([
      'playlist:fast-open',
      'song-search:playlist-fast-load'
    ])
    const columns = scope.run(() =>
      useSongsAreaColumns({
        runtime,
        songsAreaState: state,
        originalSongInfoArr: shallowRef(rows),
        shouldPersistToLocalStorage: () => false,
        savedFilterQuery: pane.query,
        savedFilterColumns: pane.definitionColumns
      })
    )!
    columns.applyFiltersAndSorting()
    expect(state.songInfoArr.map((song) => song.filePath)).toEqual(['pending.wav'])
    expect(columns.columnData.value.some(({ key }) => key === 'noCues')).toBe(false)
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})

it('uses playlist:fast-open snapshots only for display loads and rejects count mismatches', async () => {
  const invoke = vi.fn(async (channel: string, payload?: { songListUUID?: string }) => {
    if (channel === 'playlist:fast-open') {
      return {
        hit: true,
        items: [{ filePath: `G:/filter/${payload?.songListUUID}.mp3`, title: 'House' } as ISongInfo]
      }
    }
    if (channel === 'song-search:playlist-fast-load') {
      return {
        hit: true,
        items: [
          {
            filePath: `G:/filter/${payload?.songListUUID}-verified.mp3`,
            title: 'House'
          } as ISongInfo
        ]
      }
    }
    return { scanData: [] }
  })
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  try {
    delete libraryTreeTrackCountMap['staging']
    const displayTracks = await loadSavedFilterTracks(
      [{ uuid: 'staging', path: 'library/FilterLibrary/Incoming/Staging' }],
      () => true,
      'FilterLibrary',
      { allowViewSnapshot: true }
    )
    expect(displayTracks.map((song) => song.filePath)).toEqual(['G:/filter/staging.mp3'])
    expect(invoke.mock.calls).toEqual([
      [
        'playlist:fast-open',
        {
          songListUUID: 'staging',
          songListPath: 'library/FilterLibrary/Incoming/Staging',
          expectedTrackCount: undefined
        }
      ]
    ])

    invoke.mockClear()
    libraryTreeTrackCountMap['staging'] = 2
    const verifiedOnMismatch = await loadSavedFilterTracks(
      [{ uuid: 'staging', path: 'library/FilterLibrary/Incoming/Staging' }],
      () => true,
      'FilterLibrary',
      { allowViewSnapshot: true }
    )
    expect(verifiedOnMismatch.map((song) => song.filePath)).toEqual([
      'G:/filter/staging-verified.mp3'
    ])
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([
      'playlist:fast-open',
      'song-search:playlist-fast-load'
    ])

    invoke.mockClear()
    const exportTracks = await loadSavedFilterTracks(
      [{ uuid: 'staging', path: 'library/FilterLibrary/Incoming/Staging' }],
      () => true,
      'FilterLibrary'
    )
    expect(exportTracks.map((song) => song.filePath)).toEqual(['G:/filter/staging-verified.mp3'])
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([
      'song-search:playlist-fast-load'
    ])
  } finally {
    delete libraryTreeTrackCountMap['staging']
    vi.unstubAllGlobals()
  }
})
