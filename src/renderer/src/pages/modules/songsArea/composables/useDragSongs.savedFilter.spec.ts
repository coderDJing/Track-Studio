// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/composables/useDragSongs.savedFilter.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useSavedSongFiltersStore } from '@renderer/stores/savedSongFilters'
import emitter from '@renderer/utils/mitt'
import {
  buildListTransferTarget,
  evaluatePlainDragOnList
} from '@renderer/utils/songCart/plainSongDragEvaluation'
import { useDragSongs } from './useDragSongs'

vi.mock('@renderer/utils/libraryUtils', () => ({
  default: {
    getLibraryTreeByUUID: (uuid: string) => {
      if (uuid === 'list-a' || uuid === 'list-b' || uuid === 'list-target') {
        return { uuid, type: 'songList' }
      }
      if (uuid === 'set-a' || uuid === 'set-target') {
        return { uuid, type: 'setList' }
      }
      if (uuid === 'mix-target') {
        return { uuid, type: 'mixtapeList' }
      }
      return undefined
    },
    findDirPathByUuid: (uuid: string) => {
      if (uuid === 'list-a') return 'library/FilterLibrary/ListA'
      if (uuid === 'list-b') return 'library/FilterLibrary/ListB'
      if (uuid === 'list-target') return 'library/CuratedLibrary/Target'
      if (uuid === 'set-a') return 'library/SetLibrary/SetA'
      return ''
    },
    buildDisplayPathByUuid: (uuid: string) => {
      if (uuid === 'list-a') return 'FilterLibrary/ListA'
      if (uuid === 'list-b') return 'FilterLibrary/ListB'
      if (uuid === 'set-a') return 'SetLibrary/SetA'
      return ''
    }
  }
}))

vi.mock('@renderer/utils/songCueTransfer', () => ({
  copySongCueDefinitionsToTargets: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('./useSongMoveTransaction', () => ({
  useSongMoveTransaction: () => ({
    prepareSongMove: vi.fn().mockResolvedValue({ restoreSourceList: vi.fn() })
  })
}))

describe('smart playlist drag to sidebar library tree', () => {
  beforeEach(() => {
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
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('evaluates plain drag from smart playlists and blocks single-track drop onto its own original playlist', () => {
    const runtime = useRuntimeStore()
    const savedFilters = useSavedSongFiltersStore()
    const filterSaved = savedFilters.save(runtime.libraryTree.uuid, 'FilterLibrary', 'Filter', {
      scope: 'library',
      targets: [],
      filters: []
    })
    const songA = { filePath: '/lib/a/1.wav', savedFilterSourceUuid: 'list-a' } as ISongInfo
    runtime.dragSourceSongListUUID = filterSaved.id
    runtime.draggingPrimarySong = songA
    runtime.draggingSongFilePaths = [songA.filePath]
    runtime.songDragCartOnly = false
    runtime.songDragMode = 'internal'

    const ownTarget = buildListTransferTarget('list-a', 'songList', 'ListA')
    const otherTarget = buildListTransferTarget('list-target', 'songList', 'Target')
    const setTarget = buildListTransferTarget('set-target', 'setList', 'SetTarget')

    expect(evaluatePlainDragOnList(runtime, ownTarget)).toEqual({
      allowed: false,
      dropEffect: 'none'
    })
    expect(evaluatePlainDragOnList(runtime, otherTarget)).toMatchObject({
      allowed: true,
      dropEffect: 'move'
    })
    expect(evaluatePlainDragOnList(runtime, setTarget)).toMatchObject({
      allowed: true,
      dropEffect: 'copy'
    })
  })

  it('moves tracks dragged from a FilterLibrary smart playlist to another playlist and notifies each original playlist', async () => {
    const runtime = useRuntimeStore()
    const savedFilters = useSavedSongFiltersStore()
    const filterSaved = savedFilters.save(runtime.libraryTree.uuid, 'FilterLibrary', 'Filter', {
      scope: 'library',
      targets: [],
      filters: []
    })
    const songA = { filePath: '/lib/a/1.wav', savedFilterSourceUuid: 'list-a' } as ISongInfo
    const songAlreadyInTarget = {
      filePath: '/lib/target/2.wav',
      savedFilterSourceUuid: 'list-target'
    } as ISongInfo
    const pane = runtime.songsAreaPanels.panes.single
    pane.songListUUID = filterSaved.id
    pane.songInfoArr = [songA, songAlreadyInTarget]

    const invoke = vi.fn().mockResolvedValue({
      movedEntries: [{ sourcePath: songA.filePath, targetPath: '/lib/target/1.wav' }],
      failed: 0
    })
    vi.stubGlobal('window', {
      electron: { process: { platform: 'darwin' }, ipcRenderer: { invoke } }
    })

    const contentChanged = vi.fn()
    const songsRemoved = vi.fn()
    emitter.on('playlistContentChanged', contentChanged)
    emitter.on('songsRemoved', songsRemoved)
    try {
      const { startDragSongs, handleDropToSongList } = useDragSongs({ songsAreaState: pane })
      startDragSongs([songA, songAlreadyInTarget], 'FilterLibrary', filterSaved.id, {
        songFilePaths: [songA.filePath, songAlreadyInTarget.filePath]
      })
      const moved = await handleDropToSongList('list-target', 'CuratedLibrary')
      expect(moved).toEqual([songA.filePath])
      expect(invoke).toHaveBeenCalledWith(
        'moveSongsToDir',
        [songA.filePath],
        'library/CuratedLibrary/Target',
        expect.objectContaining({ returnSummary: true })
      )
      expect(contentChanged).toHaveBeenCalledWith({ uuids: ['list-a', 'list-target'] })
      expect(songsRemoved).toHaveBeenCalledWith(
        expect.objectContaining({ listUUID: filterSaved.id, paths: [songA.filePath] })
      )
    } finally {
      emitter.off('playlistContentChanged', contentChanged)
      emitter.off('songsRemoved', songsRemoved)
    }
  })

  it('copies tracks dragged from a SetLibrary smart playlist to a physical playlist without removing source', async () => {
    const runtime = useRuntimeStore()
    const savedFilters = useSavedSongFiltersStore()
    const setSaved = savedFilters.save(runtime.libraryTree.uuid, 'SetLibrary', 'SetSmart', {
      scope: 'library',
      targets: [],
      filters: []
    })
    const songSet = {
      filePath: '/lib/set/1.wav',
      setItemId: 's1',
      savedFilterSourceUuid: 'set-a'
    } as ISongInfo
    const pane = runtime.songsAreaPanels.panes.single
    pane.songListUUID = setSaved.id
    pane.songInfoArr = [songSet]

    const invoke = vi.fn().mockResolvedValue(['/lib/target/1.wav'])
    vi.stubGlobal('window', {
      electron: { process: { platform: 'darwin' }, ipcRenderer: { invoke } }
    })

    const { startDragSongs, handleDropToSongList } = useDragSongs({ songsAreaState: pane })
    startDragSongs([songSet], 'SetLibrary', setSaved.id, { songFilePaths: [songSet.filePath] })
    const moved = await handleDropToSongList('list-target', 'CuratedLibrary')
    expect(moved).toEqual([])
    expect(invoke).toHaveBeenCalledWith(
      'moveSongsToDir',
      [songSet.filePath],
      'library/CuratedLibrary/Target',
      expect.objectContaining({ mode: 'copy' })
    )
  })

  it('appends tracks dragged from a FilterLibrary smart playlist to a SET with per-track original playlist provenance', async () => {
    const runtime = useRuntimeStore()
    const savedFilters = useSavedSongFiltersStore()
    const filterSaved = savedFilters.save(runtime.libraryTree.uuid, 'FilterLibrary', 'Filter', {
      scope: 'library',
      targets: [],
      filters: []
    })
    const songA = { filePath: '/lib/a/1.wav', savedFilterSourceUuid: 'list-a' } as ISongInfo
    const songB = { filePath: '/lib/b/2.wav', savedFilterSourceUuid: 'list-b' } as ISongInfo
    const pane = runtime.songsAreaPanels.panes.single
    pane.songListUUID = filterSaved.id
    pane.songInfoArr = [songA, songB]

    const invoke = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', {
      electron: { process: { platform: 'darwin' }, ipcRenderer: { invoke } }
    })

    const { startDragSongs, handleDropToSongList } = useDragSongs({ songsAreaState: pane })
    startDragSongs([songA, songB], 'FilterLibrary', filterSaved.id, {
      songFilePaths: [songA.filePath, songB.filePath]
    })
    await handleDropToSongList('set-target', 'SetLibrary')
    expect(invoke).toHaveBeenCalledWith(
      'setList:append-items',
      expect.objectContaining({
        playlistUuid: 'set-target',
        items: [
          expect.objectContaining({
            filePath: songA.filePath,
            originPlaylistUuid: 'list-a',
            originPathSnapshot: 'FilterLibrary/ListA'
          }),
          expect.objectContaining({
            filePath: songB.filePath,
            originPlaylistUuid: 'list-b',
            originPathSnapshot: 'FilterLibrary/ListB'
          })
        ]
      })
    )
  })
})
