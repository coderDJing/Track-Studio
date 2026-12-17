// Run: pnpm exec vitest run src/renderer/src/pages/modules/songPlayer/usePlayerDeleteAllAbove.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useSavedSongFiltersStore } from '@renderer/stores/savedSongFilters'
import emitter from '@renderer/utils/mitt'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import type { ISongInfo } from 'src/types/globals'
import {
  createDelAllAbove,
  resolvePlaybackDeleteAllAboveLibraryType
} from './usePlayerDeleteAllAbove'

vi.mock('vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue')>()),
  onUnmounted: vi.fn()
}))
vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    getLibraryTreeByUUID: () => undefined,
    findDirPathByUuid: (uuid: string) => {
      if (uuid === 'list-a') return 'library/FilterLibrary/ListA'
      if (uuid === 'list-b') return 'library/FilterLibrary/ListB'
      return ''
    }
  }
}))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('@renderer/utils/externalPlaylist', () => ({ removeExternalPlaylistSongs: vi.fn() }))
vi.mock('@renderer/utils/neteaseLocalFiles', () => ({ deleteNeteaseLocalFiles: vi.fn() }))
vi.mock('@renderer/utils/neteaseActions', () => ({ removeNeteasePlaylistTracks: vi.fn() }))
vi.mock('@renderer/utils/qqMusicSourceActions', () => ({ removeQqPlayerDownloads: vi.fn() }))

afterEach(() => vi.unstubAllGlobals())

it.each([false, true])(
  'reconciles a partial failure when switched away is %s',
  async (switched) => {
    setActivePinia(createPinia())
    const runtime = useRuntimeStore()
    const [failed, deleted, current, added] = ['failed', 'deleted', 'current', 'added'].map(
      (name) => ({ filePath: `/RecycleBin/${name}.wav` }) as ISongInfo
    )
    const playing = runtime.playingData
    playing.playingSongListUUID = RECYCLE_BIN_UUID
    playing.playingSong = current
    playing.playingSongListData = [failed, deleted, current]
    let complete!: (_event: unknown, payload: unknown) => void
    const invoke = vi.fn().mockResolvedValue({ accepted: true, jobId: 'delete' })
    vi.stubGlobal('window', {
      electron: {
        ipcRenderer: {
          invoke,
          on(_channel: string, handler: typeof complete) {
            complete = handler
            return vi.fn()
          }
        }
      }
    })

    const removeAbove = createDelAllAbove({
      runtime,
      isFileOperationInProgress: ref(false),
      isReadOnlyPlaybackSource: () => false
    })
    await removeAbove({ confirmed: true })
    expect(invoke).toHaveBeenCalledWith('recycleBin:permanently-delete-background', [
      failed.filePath,
      deleted.filePath
    ])
    expect(playing.playingSongListData).toEqual([current])
    if (switched) {
      playing.playingSongListUUID = 'another-playlist'
      playing.playingSong = added
      playing.playingSongListData = [added]
    } else {
      playing.playingSongListData.push(added)
    }
    complete(null, {
      jobId: 'delete',
      summary: { success: 1, failed: 1, removedPaths: [deleted.filePath] }
    })
    expect(playing.playingSongListData).toEqual(switched ? [added] : [failed, current, added])
    expect(playing.playingSong).toEqual(switched ? added : current)
  }
)

it('deletes all tracks above in a local smart playlist grouped by source playlist paths and blocks Set/Mixtape smart playlists', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value)
    },
    removeItem: (key: string) => {
      storage.delete(key)
    }
  })
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  const savedFilters = useSavedSongFiltersStore()
  const rootUuid = runtime.libraryTree.uuid
  const filterSaved = savedFilters.save(rootUuid, 'FilterLibrary', 'Filter Smart', {
    scope: 'library',
    targets: [],
    filters: []
  })
  const setSaved = savedFilters.save(rootUuid, 'SetLibrary', 'Set Smart', {
    scope: 'library',
    targets: [],
    filters: []
  })
  const mixtapeSaved = savedFilters.save(rootUuid, 'MixtapeLibrary', 'Mixtape Smart', {
    scope: 'library',
    targets: [],
    filters: []
  })

  expect(resolvePlaybackDeleteAllAboveLibraryType(runtime, filterSaved.id)).toBe('songList')
  expect(resolvePlaybackDeleteAllAboveLibraryType(runtime, setSaved.id)).toBe('setList')
  expect(resolvePlaybackDeleteAllAboveLibraryType(runtime, mixtapeSaved.id)).toBe('mixtapeList')

  const songA = { filePath: '/lib/a/1.wav', savedFilterSourceUuid: 'list-a' } as ISongInfo
  const songB = { filePath: '/lib/b/2.wav', savedFilterSourceUuid: 'list-b' } as ISongInfo
  const current = { filePath: '/lib/a/3.wav', savedFilterSourceUuid: 'list-a' } as ISongInfo
  runtime.playingData.playingSongListUUID = filterSaved.id
  runtime.playingData.playingSong = current
  runtime.playingData.playingSongListData = [songA, songB, current]

  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ total: 1, success: 1, failed: 0, removedPaths: [songA.filePath] })
    .mockResolvedValueOnce({ total: 1, success: 1, failed: 0, removedPaths: [songB.filePath] })
  vi.stubGlobal('window', {
    electron: {
      ipcRenderer: {
        invoke,
        on: vi.fn(() => vi.fn()),
        send: vi.fn()
      }
    }
  })

  const contentChanged = vi.fn()
  const songsRemoved = vi.fn()
  emitter.on('playlistContentChanged', contentChanged)
  emitter.on('songsRemoved', songsRemoved)
  try {
    const removeAbove = createDelAllAbove({
      runtime,
      isFileOperationInProgress: ref(false),
      isReadOnlyPlaybackSource: () => false
    })
    await removeAbove({ confirmed: true })

    expect(invoke.mock.calls).toEqual([
      [
        'delSongsAwaitable',
        {
          filePaths: [songA.filePath],
          songListPath: 'library/FilterLibrary/ListA',
          diagnosticContext: 'delete-all-above'
        }
      ],
      [
        'delSongsAwaitable',
        {
          filePaths: [songB.filePath],
          songListPath: 'library/FilterLibrary/ListB',
          diagnosticContext: 'delete-all-above'
        }
      ]
    ])
    expect(runtime.playingData.playingSongListData).toEqual([current])
    expect(songsRemoved).toHaveBeenCalledWith({
      listUUID: filterSaved.id,
      paths: [songA.filePath, songB.filePath]
    })
    expect(contentChanged).toHaveBeenCalledWith({
      uuids: [RECYCLE_BIN_UUID, 'list-a', 'list-b']
    })
  } finally {
    emitter.off('playlistContentChanged', contentChanged)
    emitter.off('songsRemoved', songsRemoved)
  }
})
