import { afterEach, describe, expect, it, vi } from 'vitest'
import { computed, ref, shallowRef } from 'vue'
import { engineDatabaseError } from '@shared/engineDatabaseError'
import {
  clearRekordboxSourceCache,
  getCachedRekordboxPlaylistTracks,
  setCachedRekordboxPlaylistTracks
} from '@renderer/utils/rekordboxLibraryCache'
import type { IPioneerPlaylistTrack, ISongInfo } from '../../../../../types/globals'

vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: () => ({}) }))
vi.mock('@renderer/utils/mitt', () => ({ default: { emit: vi.fn() } }))
const alert = vi.hoisted(() => vi.fn())
vi.mock('@renderer/components/confirmDialog', () => ({ default: alert }))
vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, values?: { version: string }) => (values ? `${key} ${values.version}` : key)
}))

import { usePioneerPlaylistTracks } from './usePioneerPlaylistTracks'
import { REKORDBOX_COLLECTION_PLAYLIST_ID } from '@shared/djLibraryCollection'

const sourceCacheKey = 'external-library::traktor::revision-test'
const track = (title: string): IPioneerPlaylistTrack =>
  ({
    rowKey: 'track:2:0',
    playlistId: 2,
    playlistName: '4444',
    trackId: 1,
    entryIndex: 0,
    title,
    filePath: 'C:\\Music\\Track.mp3',
    fileName: 'Track.mp3',
    fileFormat: 'MP3',
    duration: '3:00'
  }) as IPioneerPlaylistTrack

describe('DJ playlist track revision cache', () => {
  afterEach(() => {
    alert.mockClear()
    clearRekordboxSourceCache(sourceCacheKey)
    clearRekordboxSourceCache('rekordbox-collection-test')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('explains OneLibrary corruption on open and leaves the visible list alone during refresh', async () => {
    const invoke = vi.fn().mockRejectedValue(new Error('ONE_LIBRARY_DATABASE_CORRUPT'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    const originalTracks = shallowRef<IPioneerPlaylistTrack[]>([])
    const selectedRowKeys = ref<string[]>([])
    const { loadPlaylistTracks, refreshPlaylistTracks } = usePioneerPlaylistTracks({
      selectedSourceCacheKey: computed(() => 'usb::damaged'),
      selectedPlaylistId: computed(() => 2),
      selectedSourceKind: computed(() => 'usb'),
      selectedExternalKind: computed(() => null),
      selectedSourceRootPath: computed(() => 'E:/'),
      selectedLibraryType: computed(() => 'oneLibrary'),
      originalTracks,
      visibleSongs: ref<ISongInfo[]>([]),
      loading: ref(false),
      selectedRowKeys,
      applyFiltersAndSorting: vi.fn(),
      isCurrentPlaylistLoadTarget: () => true,
      emitPioneerSongsAreaLog: vi.fn()
    })
    await loadPlaylistTracks()
    expect(alert).toHaveBeenCalledWith(
      expect.objectContaining({
        content: ['library.oneLibraryDatabaseCorrupt']
      })
    )
    const rows = [track('Existing')]
    originalTracks.value = rows
    selectedRowKeys.value = [rows[0].rowKey]
    await expect(refreshPlaylistTracks()).rejects.toThrow('ONE_LIBRARY_DATABASE_CORRUPT')
    expect(alert).toHaveBeenCalledOnce()
    expect(originalTracks.value).toBe(rows)
    expect(selectedRowKeys.value).toEqual([rows[0].rowKey])
  })

  it('keeps the database version when translating an Engine DJ smartlist error', async () => {
    const error = engineDatabaseError('ENGINE_SMARTLIST_RULES_UNSUPPORTED', 'm.db', '3.0.3')
    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'external-library:source-revision') return { revision: 'initial' }
      throw new Error(`Error invoking remote method '${channel}': ${error.message}`)
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    const { loadPlaylistTracks } = usePioneerPlaylistTracks({
      selectedSourceCacheKey: computed(() => 'external-library::engineDj::smart-test'),
      selectedPlaylistId: computed(() => 2),
      selectedSourceKind: computed(() => ''),
      selectedExternalKind: computed(() => 'engineDj'),
      selectedSourceRootPath: computed(() => 'E:/Engine Library/Database2/m.db'),
      selectedLibraryType: computed(() => ''),
      originalTracks: shallowRef<IPioneerPlaylistTrack[]>([]),
      visibleSongs: ref<ISongInfo[]>([]),
      loading: ref(false),
      selectedRowKeys: ref<string[]>([]),
      applyFiltersAndSorting: vi.fn(),
      isCurrentPlaylistLoadTarget: () => true,
      emitPioneerSongsAreaLog: vi.fn()
    })
    await loadPlaylistTracks()
    expect(alert).toHaveBeenCalledWith(
      expect.objectContaining({
        content: ['library.engineDjUnsupportedSmartlist', 'library.engineDjDatabaseVersion 3.0.3']
      })
    )
  })

  it('opens a large Rekordbox collection without hydrating every grid or probing audio', async () => {
    const playlistId = REKORDBOX_COLLECTION_PLAYLIST_ID
    const tracks = Array.from({ length: 6810 }, (_, index) => ({
      ...track(`Track ${index}`),
      rowKey: `rekordbox-collection:${index}`,
      playlistId,
      entryIndex: index + 1
    }))
    let revision = 'initial'
    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'rekordbox-desktop-library:source-revision') return { revision }
      if (channel === 'rekordbox-desktop-library:load-playlist-tracks-meta') return { tracks }
      throw new Error(`Unexpected bulk hydration: ${channel}`)
    })
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    const originalTracks = shallowRef<IPioneerPlaylistTrack[]>([])
    const applyFiltersAndSorting = vi.fn()
    const applyFiltersAndSortingMerged = vi.fn(async () => true)
    const { loadPlaylistTracks } = usePioneerPlaylistTracks({
      selectedSourceCacheKey: computed(() => 'rekordbox-collection-test'),
      selectedPlaylistId: computed(() => playlistId),
      selectedSourceKind: computed(() => 'desktop'),
      selectedExternalKind: computed(() => null),
      selectedSourceRootPath: computed(() => 'C:\\rekordbox'),
      selectedLibraryType: computed(() => ''),
      originalTracks,
      visibleSongs: ref<ISongInfo[]>([]),
      loading: ref(false),
      selectedRowKeys: ref<string[]>([]),
      applyFiltersAndSorting,
      applyFiltersAndSortingMerged,
      isCurrentPlaylistLoadTarget: () => true,
      emitPioneerSongsAreaLog: vi.fn()
    })
    await loadPlaylistTracks()
    expect(originalTracks.value).toHaveLength(6810)
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([
      'rekordbox-desktop-library:source-revision',
      'rekordbox-desktop-library:load-playlist-tracks-meta'
    ])
    const displayed = originalTracks.value
    revision = 'unrelated-playlist-changed'
    await loadPlaylistTracks()
    expect(originalTracks.value).toBe(displayed)
    expect(applyFiltersAndSorting).toHaveBeenCalledTimes(1)
    expect(applyFiltersAndSortingMerged).not.toHaveBeenCalled()
  })

  it('keeps the same visible list when files are unchanged and reloads after a revision change', async () => {
    let revision = 'initial'
    let returnedTitle = 'Before'
    const invoke = vi.fn(async (channel: string) => {
      if (channel === 'external-library:source-revision') return { revision }
      if (channel === 'external-library:load-playlist-tracks') {
        return { tracks: [track(returnedTitle)] }
      }
      throw new Error(`Unexpected IPC channel: ${channel}`)
    })
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    setCachedRekordboxPlaylistTracks(sourceCacheKey, 2, [track('Before')], revision)

    const originalTracks = shallowRef<IPioneerPlaylistTrack[]>([])
    const visibleSongs = ref<ISongInfo[]>([])
    const loading = ref(false)
    const selectedRowKeys = ref<string[]>([])
    const applyFiltersAndSorting = vi.fn()
    const applyFiltersAndSortingMerged = vi.fn(async () => true)
    const { loadPlaylistTracks } = usePioneerPlaylistTracks({
      selectedSourceCacheKey: computed(() => sourceCacheKey),
      selectedPlaylistId: computed(() => 2),
      selectedSourceKind: computed(() => ''),
      selectedExternalKind: computed(() => 'traktor'),
      selectedSourceRootPath: computed(() => 'C:\\Traktor\\collection.nml'),
      selectedLibraryType: computed(() => ''),
      originalTracks,
      visibleSongs,
      loading,
      selectedRowKeys,
      applyFiltersAndSorting,
      applyFiltersAndSortingMerged,
      isCurrentPlaylistLoadTarget: (key, playlistId) => key === sourceCacheKey && playlistId === 2,
      emitPioneerSongsAreaLog: vi.fn()
    })

    await loadPlaylistTracks()
    const displayedTracks = originalTracks.value
    expect(displayedTracks[0].title).toBe('Before')
    expect(applyFiltersAndSorting).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledTimes(1)

    await loadPlaylistTracks()
    expect(originalTracks.value).toBe(displayedTracks)
    expect(applyFiltersAndSorting).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledTimes(2)

    revision = 'changed'
    returnedTitle = 'After'
    await loadPlaylistTracks()
    expect(originalTracks.value[0].title).toBe('After')
    expect(applyFiltersAndSorting).toHaveBeenCalledTimes(1)
    expect(applyFiltersAndSortingMerged).toHaveBeenCalledTimes(1)
    expect(getCachedRekordboxPlaylistTracks(sourceCacheKey, 2)?.revision).toBe('changed')

    const unchangedDisplayedTracks = originalTracks.value
    revision = 'other-playlist-changed'
    await loadPlaylistTracks()
    expect(originalTracks.value).toBe(unchangedDisplayedTracks)
    expect(applyFiltersAndSortingMerged).toHaveBeenCalledTimes(1)
    expect(getCachedRekordboxPlaylistTracks(sourceCacheKey, 2)?.revision).toBe(revision)
  })
})
