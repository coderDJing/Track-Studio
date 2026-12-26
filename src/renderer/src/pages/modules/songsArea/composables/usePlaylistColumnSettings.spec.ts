// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/composables/usePlaylistColumnSettings.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IDir, ISongInfo, ISongsAreaColumn } from 'src/types/globals'
import { useRuntimeStore, type SongsAreaPaneKey } from '@renderer/stores/runtime'
import { usePlaylistViewSettingsStore } from '@renderer/stores/playlistViewSettings'
import { diffLibraryTreeExecuteFileOperation } from '@renderer/utils/libraryUtils'
import { useSongsAreaColumns } from './useSongsAreaColumns'
import {
  CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
  CURRENT_SONG_ENERGY_MODEL
} from '@shared/songEnergy'

vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))

const memory = new Map<string, string>()
const scopes: ReturnType<typeof effectScope>[] = []
const tree = (): IDir => ({
  uuid: 'library-id',
  type: 'root',
  dirName: 'library',
  children: [
    {
      uuid: 'filter-library',
      type: 'library',
      dirName: 'FilterLibrary',
      children: [
        { uuid: 'a', type: 'songList', dirName: 'A' },
        { uuid: 'b', type: 'songList', dirName: 'B' },
        {
          uuid: 'folder',
          type: 'dir',
          dirName: 'folder',
          children: [{ uuid: 'c', type: 'songList', dirName: 'C' }]
        }
      ]
    },
    {
      uuid: 'netease-library',
      type: 'library',
      dirName: 'NeteaseLibrary',
      children: [
        { uuid: 'netease:pl:liked', type: 'songList', dirName: 'Liked' },
        { uuid: 'netease:pl:created', type: 'songList', dirName: 'Created' }
      ]
    }
  ]
})
const songs = [
  { filePath: 'one.mp3', title: 'One', bpm: 120, key: 'Am', playlistTrackNumber: 1 },
  { filePath: 'two.mp3', title: 'Two', bpm: 130, key: 'B', playlistTrackNumber: 2 }
] as ISongInfo[]

const mount = (uuid = 'a', pane: SongsAreaPaneKey = 'single', songRows = songs) => {
  const runtime = useRuntimeStore()
  const state = runtime.songsAreaPanels.panes[pane]
  state.songListUUID = uuid
  const scope = effectScope()
  scopes.push(scope)
  const columns = scope.run(() =>
    useSongsAreaColumns({
      runtime,
      songsAreaState: state,
      originalSongInfoArr: shallowRef([...songRows]),
      shouldPersistToLocalStorage: () => true
    })
  )!
  columns.applyFiltersAndSorting()
  const toggle = (enabled: boolean) => {
    columns.independentSettings.value = enabled
  }
  const update = (key: string, patch: Partial<ISongsAreaColumn>) => {
    columns.handleColumnsUpdate(
      columns.columnData.value.map((column) =>
        column.key === key ? { ...column, ...patch } : column
      )
    )
  }
  const col = (key: string) => columns.columnData.value.find((column) => column.key === key)!
  return { runtime, state, columns, toggle, update, col }
}

beforeEach(() => {
  memory.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => memory.set(key, value),
    removeItem: (key: string) => memory.delete(key)
  })
  setActivePinia(createPinia())
  useRuntimeStore().libraryTree = tree()
})
afterEach(() => {
  scopes.splice(0).forEach((scope) => scope.stop())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('playlist list settings', () => {
  it('projects quality checks into sorting and filtering without replacing untouched rows or selection', async () => {
    const rows = songs.map((song) => ({ ...song, filePath: '/music/' + song.filePath }))
    const invoke = vi.fn(async () => [
      { filePath: rows[1].filePath, quality: { overall: 'suspicious', checks: [], cutoffHz: null } }
    ])
    const on = vi.fn((_name: string, _cb: (_event: unknown, updates: unknown[]) => void) => vi.fn())
    vi.stubGlobal('window', { electron: { ipcRenderer: { on, invoke } } })
    const view = mount('a', 'single', rows)
    const before = view.state.songInfoArr
    view.state.scrollTop = 71
    view.state.selectedSongFilePath = [rows[1].filePath]
    const selection = view.state.selectedSongFilePath
    expect(invoke).not.toHaveBeenCalled()
    view.columns.handleToggleColumnVisibility('audioQuality')
    await nextTick()
    await nextTick()
    await nextTick()
    expect(invoke).toHaveBeenCalledOnce()
    expect(view.state.songInfoArr).toBe(before)
    view.columns.colMenuClick(view.col('audioQuality'))
    expect(view.state.songInfoArr[0]).toBe(before[1])
    view.update('audioQuality', { filterActive: true, filterValue: 'suspicious' })
    expect(view.state.songInfoArr).toHaveLength(1)
    view.columns.handleToggleColumnVisibility('audioQuality')
    on.mock.calls[0][1](undefined, [
      { filePath: rows[0].filePath, quality: { overall: 'suspicious', checks: [], cutoffHz: null } }
    ])
    expect(view.state.songInfoArr).toHaveLength(2)
    expect(view.state.songInfoArr[1]).toBe(before[1])
    expect(view.state.selectedSongFilePath).toBe(selection)
    expect(view.state.scrollTop).toBe(71)
    expect(rows[0]).not.toHaveProperty('audioQuality')
  })

  it('keeps local quality conditions and their layout when an external DJ playlist edits shared columns', () => {
    const runtime = useRuntimeStore()
    runtime.songsAreaPanels.panes.left.djPlaylist = {
      browser: {
        ...runtime.pioneerDeviceLibrary,
        selectedSourceKey: 'USB-A',
        selectedPlaylistId: 11
      },
      externalKind: null
    }
    const local = mount('a', 'right', [])
    local.update('audioQuality', {
      show: true,
      width: 155,
      filterActive: true,
      filterValue: 'looksOk'
    })
    const usb = mount('usb:USB-A:11', 'left')
    expect(usb.col('audioQuality')).toBeUndefined()
    expect(usb.state.songInfoArr).toHaveLength(2)
    usb.update('title', { width: 402 })
    expect(local.col('audioQuality')).toMatchObject({
      show: true,
      width: 155,
      filterActive: true,
      filterValue: 'looksOk'
    })
    expect(local.col('title').width).toBe(402)
  })

  it('sorts by the independent groove column and keeps unscored songs last', () => {
    const rows: ISongInfo[] = [0, 50, undefined].map((grooveScore, index) => ({
      ...songs[0],
      filePath: `fixture-${index}.mp3`,
      energyScore: 90 - index * 20,
      energyAnalysis: {
        version: CURRENT_SONG_ENERGY_ALGORITHM_VERSION,
        model: CURRENT_SONG_ENERGY_MODEL,
        sustainedScore: 65,
        averageScore: 65,
        medianScore: 65,
        peakScore: 80,
        rangeScore: 20,
        confidence: 80,
        patchCount: 10,
        rhythmicScore: 99 - index,
        grooveAlgorithmVersion: 1,
        grooveScore
      }
    }))
    const view = mount('a', 'single', rows)
    expect(view.col('grooveScore')).toMatchObject({ show: false, filterType: 'number' })
    view.columns.handleToggleColumnVisibility('grooveScore')
    expect(view.col('grooveScore').show).toBe(true)
    view.columns.colMenuClick(view.col('grooveScore'))
    expect(view.state.songInfoArr.map((song) => song.filePath)).toEqual(
      rows.map((row) => row.filePath)
    )
    view.columns.colMenuClick(view.col('grooveScore'))
    expect(view.state.songInfoArr.map((song) => song.filePath)).toEqual([
      'fixture-1.mp3',
      'fixture-0.mp3',
      'fixture-2.mp3'
    ])
    view.columns.colMenuClick(view.col('energyScore'))
    expect(view.state.songInfoArr.map((song) => song.filePath)).toEqual([
      'fixture-2.mp3',
      'fixture-1.mp3',
      'fixture-0.mp3'
    ])
  })

  it('restores private QQ columns after a local tree refresh and application restart', () => {
    const store = usePlaylistViewSettingsStore()
    const root = tree()
    const uuid = 'qqmusic:pl:liked'
    store.setIndependent(root.uuid, uuid, 'netease', true, false, true)
    const settings = store.getPlaylist(root.uuid, uuid, true)!
    const columns = settings.columns.map((col) =>
      col.key === 'title' ? { ...col, width: 517 } : col
    )
    store.updatePlaylist(root.uuid, uuid, columns, true)
    store.pruneDeletedPlaylists(root, true)
    setActivePinia(createPinia())
    const restored = usePlaylistViewSettingsStore().getPlaylist(root.uuid, uuid, true)
    expect(restored).toMatchObject({ enabled: true, compatibleKeyOnly: true })
    expect(restored?.columns.find((col) => col.key === 'title')?.width).toBe(517)
  })
  it('persists independent USB playlist settings separately from local playlists and survives local tree pruning', () => {
    const runtime = useRuntimeStore()
    const state = runtime.songsAreaPanels.panes.left
    state.djPlaylist = {
      browser: {
        ...runtime.pioneerDeviceLibrary,
        selectedSourceKey: 'USB-A',
        selectedPlaylistId: 11
      },
      externalKind: null
    }
    const usb = mount('usb:USB-A:11', 'left')
    usb.toggle(true)
    usb.update('title', { width: 460, filterActive: true, filterValue: 'One' })
    const local = mount('a', 'right')
    expect(local.col('title').width).not.toBe(460)
    const settings = usePlaylistViewSettingsStore()
    settings.pruneDeletedPlaylists(tree(), false)
    expect(
      settings
        .getPlaylist('library-id', 'usb:USB-A:11', false)
        ?.columns.find((col) => col.key === 'title')?.width
    ).toBe(460)
    expect(memory.get('playlistViewSettings:v1:library-id')).toContain('usb:USB-A:11')
  })
  it('copies the visible shared settings without changing rows, selection or scroll', () => {
    const view = mount()
    view.update('title', { width: 420 })
    view.state.selectedSongFilePath = ['one.mp3']
    view.state.scrollTop = 80
    const rows = view.state.songInfoArr
    const selection = view.state.selectedSongFilePath
    view.toggle(true)
    expect(view.col('title').width).toBe(420)
    expect(view.state.songInfoArr).toBe(rows)
    expect(view.state.selectedSongFilePath).toBe(selection)
    expect(view.state.scrollTop).toBe(80)
    view.toggle(false)
    expect(view.state.songInfoArr).toBe(rows)
    expect(view.state.selectedSongFilePath).toBe(selection)
  })

  it('isolates widths, visibility, ordering, sorting and filters; restores both profiles', async () => {
    const view = mount()
    view.toggle(true)
    view.update('title', { width: 450, filterActive: true, filterValue: 'One' })
    view.columns.handleToggleColumnVisibility('artist')
    view.columns.colMenuClick(view.col('bpm'))
    view.columns.handleColumnsUpdate([...view.columns.columnData.value].reverse())
    const privateColumns = JSON.stringify(view.columns.columnData.value)
    expect(view.state.songInfoArr.map((song) => song.filePath)).toEqual(['one.mp3'])
    expect(memory.has('songColumnData')).toBe(false)
    view.state.songListUUID = 'b'
    await nextTick()
    expect(view.columns.independentSettings.value).toBe(false)
    expect(view.col('title').filterActive).not.toBe(true)
    view.update('title', { width: 600 })
    view.state.songListUUID = 'a'
    await nextTick()
    expect(JSON.stringify(view.columns.columnData.value)).toBe(privateColumns)
    view.toggle(false)
    expect(view.col('title').width).toBe(600)
    expect(view.state.songInfoArr).toHaveLength(2)
    view.toggle(true)
    expect(JSON.stringify(view.columns.columnData.value)).toBe(privateColumns)
    expect(
      JSON.parse(memory.get('songColumnData')!).find((c: ISongsAreaColumn) => c.key === 'title')
        .width
    ).toBe(600)
  })

  it('shares private settings across panes while keeping searches independent', async () => {
    const left = mount('a', 'left')
    const right = mount('a', 'right')
    const other = mount('b', 'single')
    left.toggle(true)
    left.update('title', { width: 490 })
    expect(right.columns.independentSettings.value).toBe(true)
    expect(right.col('title').width).toBe(490)
    expect(other.col('title').width).not.toBe(490)
    left.state.compatibleKeyOnly = true
    await nextTick()
    expect(right.state.compatibleKeyOnly).toBe(true)
    expect(other.state.compatibleKeyOnly).toBe(false)
    right.state.searchQuery = 'Two'
    expect(left.state.searchQuery).toBe('')
    left.toggle(false)
    expect(right.columns.independentSettings.value).toBe(false)
    expect(right.state.searchQuery).toBe('Two')
    left.update('title', { width: 610 })
    expect(right.col('title').width).toBe(610)
    expect(other.col('title').width).toBe(610)
    left.toggle(true)
    expect(right.col('title').width).toBe(490)
  })

  it.each([false, true])(
    'restores persistent settings and obeys remember-filters=%s',
    (persistFilters) => {
      const view = mount()
      view.toggle(true)
      view.update('title', { width: 470, filterActive: true, filterValue: 'One' })
      view.state.compatibleKeyOnly = true
      scopes.splice(0).forEach((scope) => scope.stop())
      setActivePinia(createPinia())
      useRuntimeStore().libraryTree = tree()
      useRuntimeStore().setting.persistSongFilters = persistFilters
      const restored = mount()
      expect(restored.columns.independentSettings.value).toBe(true)
      expect(restored.col('title').width).toBe(470)
      expect(restored.col('title').filterActive === true).toBe(persistFilters)
      expect(restored.state.compatibleKeyOnly).toBe(true)
    }
  )

  it('does not overwrite saved compatibility during a split-pane state copy', async () => {
    const left = mount('a', 'left')
    const right = mount('b', 'right')
    left.toggle(true)
    left.state.compatibleKeyOnly = true
    left.runtime.assignSongsAreaPaneState('right', {
      songListUUID: 'a',
      compatibleKeyOnly: false
    })
    await nextTick()
    expect(left.state.compatibleKeyOnly).toBe(true)
    expect(right.state.compatibleKeyOnly).toBe(true)
    expect(
      usePlaylistViewSettingsStore().getPlaylist('library-id', 'a', false)?.compatibleKeyOnly
    ).toBe(true)
  })

  it('can reset a private profile to the latest shared settings while keeping it independent', () => {
    const view = mount()
    view.update('title', { width: 430 })
    view.toggle(true)
    view.update('title', { width: 560, filterActive: true, filterValue: 'One' })
    view.columns.resetToSharedSettings()
    expect(view.columns.independentSettings.value).toBe(true)
    expect(view.col('title').width).toBe(430)
    expect(view.col('title').filterActive).not.toBe(true)
    expect(view.state.songInfoArr).toHaveLength(2)
  })

  it('keeps settings through rename and move, and isolates different library identities', () => {
    const view = mount()
    view.toggle(true)
    view.update('title', { width: 510 })
    const root = view.runtime.libraryTree
    const source = root.children![0].children!
    const node = source.shift()!
    node.dirName = 'renamed'
    source[1].children!.push(node)
    const store = usePlaylistViewSettingsStore()
    store.pruneDeletedPlaylists(root, false)
    expect(
      store.getPlaylist(root.uuid, 'a', false)?.columns.find((column) => column.key === 'title')
        ?.width
    ).toBe(510)
    expect(store.getPlaylist('another-library', 'a', false)).toBeUndefined()
  })
})

describe('confirmed playlist deletion cleanup', () => {
  const prepare = () => {
    const view = mount('c')
    view.toggle(true)
    view.update('title', { width: 550 })
    view.toggle(false) // 未启用但保留的设置也必须删除。
    view.runtime.oldLibraryTree = structuredClone(tree())
    view.runtime.libraryTree.children![0].children!.pop()
    return view
  }

  it('removes nested disabled profiles only after successful deletion, including disk data', async () => {
    const view = prepare()
    const store = usePlaylistViewSettingsStore()
    expect(store.getPlaylist('library-id', 'c', false)).toBeDefined()
    const invoke = vi.fn().mockResolvedValue({ success: true, details: [] })
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    expect(await diffLibraryTreeExecuteFileOperation()).toBe(true)
    expect(store.getPlaylist('library-id', 'c', false)).toBeUndefined()
    expect(memory.has('playlistViewSettings:v1:library-id')).toBe(false)
    view.columns.persistColumnData()
    expect(store.getPlaylist('library-id', 'c', false)).toBeUndefined()
    expect(memory.has('playlistViewSettings:v1:library-id')).toBe(false)
  })

  it('preserves a moved playlist profile when its former parent is deleted', async () => {
    const view = mount('c')
    view.toggle(true)
    view.update('title', { width: 550 })
    view.runtime.oldLibraryTree = structuredClone(tree())
    const siblings = view.runtime.libraryTree.children![0].children!
    const folder = siblings.pop()!
    siblings.push(folder.children![0])
    vi.stubGlobal('window', {
      electron: {
        ipcRenderer: { invoke: vi.fn().mockResolvedValue({ success: true, details: [] }) }
      }
    })
    expect(await diffLibraryTreeExecuteFileOperation()).toBe(true)
    expect(
      usePlaylistViewSettingsStore()
        .getPlaylist('library-id', 'c', false)
        ?.columns.find((column) => column.key === 'title')?.width
    ).toBe(550)
  })

  it('keeps settings when deletion fails and the confirmed tree still has the playlist', async () => {
    prepare()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ success: false, error: 'blocked' })
      .mockResolvedValueOnce(tree())
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    expect(await diffLibraryTreeExecuteFileOperation()).toBe(false)
    expect(usePlaylistViewSettingsStore().getPlaylist('library-id', 'c', false)).toBeDefined()
    expect(memory.has('playlistViewSettings:v1:library-id')).toBe(true)
  })

  it('prunes persisted orphan profiles on reload without deleting a different library profile', () => {
    const view = mount()
    view.toggle(true)
    const store = usePlaylistViewSettingsStore()
    store.setIndependent('other-library', 'a', 'default', true, false, false)
    const root = tree()
    root.children![0].children!.shift()
    store.pruneDeletedPlaylists(root, false)
    expect(memory.has('playlistViewSettings:v1:library-id')).toBe(false)
    expect(store.getPlaylist('other-library', 'a', false)).toBeDefined()
  })

  it('removes active profiles and cannot resurrect them from a closing pane', () => {
    const view = mount()
    view.toggle(true)
    view.update('title', { width: 590 })
    const store = usePlaylistViewSettingsStore()
    view.runtime.libraryTree.children![0].children!.shift()
    store.pruneDeletedPlaylists(view.runtime.libraryTree, false)
    view.columns.persistColumnData()
    expect(store.getPlaylist('library-id', 'a', false)).toBeUndefined()
    expect(memory.has('playlistViewSettings:v1:library-id')).toBe(false)
  })

  it('removes all folder descendants while keeping unrelated playlist settings', async () => {
    const view = mount()
    view.toggle(true)
    const store = usePlaylistViewSettingsStore()
    store.setIndependent('library-id', 'c', 'default', true, false, false)
    view.runtime.oldLibraryTree = structuredClone(tree())
    view.runtime.libraryTree.children![0].children!.pop()
    vi.stubGlobal('window', {
      electron: {
        ipcRenderer: { invoke: vi.fn().mockResolvedValue({ success: true, details: [] }) }
      }
    })
    await diffLibraryTreeExecuteFileOperation()
    expect(store.getPlaylist('library-id', 'c', false)).toBeUndefined()
    expect(store.getPlaylist('library-id', 'a', false)).toBeDefined()
    expect(Object.keys(JSON.parse(memory.get('playlistViewSettings:v1:library-id')!))).toEqual([
      'a'
    ])
  })

  it('serializes successive renames using the last confirmed name', async () => {
    const { runtime } = mount()
    runtime.oldLibraryTree = structuredClone(tree())
    const playlist = runtime.libraryTree.children![0].children![0]
    let finish!: (result: unknown) => void
    const invoke = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
      .mockResolvedValue({ success: true, details: [] })
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    playlist.dirName = 'First'
    const first = diffLibraryTreeExecuteFileOperation()
    playlist.dirName = 'Second'
    const second = diffLibraryTreeExecuteFileOperation()
    expect(invoke).toHaveBeenCalledTimes(1)
    finish({ success: true, details: [] })
    expect(await Promise.all([first, second])).toEqual([true, true])
    expect(
      invoke.mock.calls.map(([, ops]) =>
        ops.map((op: { path: string; newName: string }) => [op.path, op.newName])
      )
    ).toEqual([[['library/FilterLibrary/A', 'First']], [['library/FilterLibrary/First', 'Second']]])
    expect(runtime.oldLibraryTree.children![0].children![0].dirName).toBe('Second')
  })

  it('discards queued edits after a rejected save reloads the authoritative tree', async () => {
    const { runtime } = mount()
    runtime.oldLibraryTree = structuredClone(tree())
    const playlist = runtime.libraryTree.children![0].children![0]
    let fail!: (error: Error) => void
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const invoke = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject
          })
      )
      .mockResolvedValueOnce(tree())
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
    playlist.dirName = 'First'
    const first = diffLibraryTreeExecuteFileOperation()
    playlist.dirName = 'Second'
    const second = diffLibraryTreeExecuteFileOperation()
    fail(new Error('IPC unavailable'))
    expect(await Promise.all([first, second])).toEqual([false, false])
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([
      'operateFileSystemChange',
      'getLibrary'
    ])
    expect(runtime.libraryTree.children![0].children![0].dirName).toBe('A')
  })

  it('does not clean a later optimistic deletion when an earlier operation succeeds', async () => {
    const view = mount()
    view.toggle(true)
    const store = usePlaylistViewSettingsStore()
    store.setIndependent('library-id', 'c', 'default', true, false, false)
    view.runtime.oldLibraryTree = structuredClone(tree())
    view.runtime.libraryTree.children![0].children!.shift()
    let finish!: (value: unknown) => void
    const result = new Promise((resolve) => {
      finish = resolve
    })
    vi.stubGlobal('window', { electron: { ipcRenderer: { invoke: () => result } } })
    const operation = diffLibraryTreeExecuteFileOperation()
    view.runtime.libraryTree.children![0].children!.pop()
    finish({ success: true, details: [] })
    await operation
    expect(store.getPlaylist('library-id', 'a', false)).toBeUndefined()
    expect(store.getPlaylist('library-id', 'c', false)).toBeDefined()
  })
})

describe('netease library column settings', () => {
  const neteaseUuid = 'netease:pl:liked'
  const otherNeteaseUuid = 'netease:pl:created'

  const mountNetease = (uuid = neteaseUuid, pane: SongsAreaPaneKey = 'left') => {
    const runtime = useRuntimeStore()
    const state = runtime.songsAreaPanels.panes[pane]
    state.songListUUID = uuid
    const scope = effectScope()
    scopes.push(scope)
    const columns = scope.run(() =>
      useSongsAreaColumns({
        runtime,
        songsAreaState: state,
        originalSongInfoArr: shallowRef([...songs]),
        shouldPersistToLocalStorage: () => true
      })
    )!
    columns.applyFiltersAndSorting()
    const toggle = (enabled: boolean) =>
      usePlaylistViewSettingsStore().setIndependent(
        runtime.libraryTree.uuid,
        state.songListUUID,
        'netease',
        enabled,
        state.compatibleKeyOnly,
        runtime.setting.persistSongFilters
      )
    const update = (key: string, patch: Partial<ISongsAreaColumn>) => {
      columns.handleColumnsUpdate(
        columns.columnData.value.map((column) =>
          column.key === key ? { ...column, ...patch } : column
        )
      )
    }
    const col = (key: string) => columns.columnData.value.find((column) => column.key === key)!
    return { runtime, state, columns, toggle, update, col }
  }

  it('keeps netease library-level settings separate from local shared settings', () => {
    const local = mount('a', 'right')
    local.update('title', { width: 640 })
    const netease = mountNetease()
    expect(netease.col('title').width).not.toBe(640)
    expect(netease.col('neteaseDownloadStatus').show).toBe(true)
    expect(
      local.columns.columnData.value.some((column) => column.key === 'neteaseDownloadStatus')
    ).toBe(false)
    netease.update('title', { width: 280 })
    expect(local.col('title').width).toBe(640)
    expect(memory.get('neteaseColumnData')).toBeTruthy()
    expect(
      JSON.parse(memory.get('songColumnData')!).find((c: ISongsAreaColumn) => c.key === 'title')
        .width
    ).toBe(640)
  })

  it('clones and resets independent netease playlist settings from the netease library defaults', async () => {
    const first = mountNetease()
    first.update('title', { width: 330 })
    first.toggle(true)
    first.update('title', { width: 510, filterActive: true, filterValue: 'One' })
    const second = mountNetease(otherNeteaseUuid, 'right')
    expect(second.columns.independentSettings.value).toBe(false)
    expect(second.col('title').width).toBe(330)
    first.columns.resetToSharedSettings()
    expect(first.columns.independentSettings.value).toBe(true)
    expect(first.col('title').width).toBe(330)
    expect(first.col('title').filterActive).not.toBe(true)
  })
})
