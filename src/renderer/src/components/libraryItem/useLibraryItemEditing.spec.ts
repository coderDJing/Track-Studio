// @vitest-environment ./tests/vueClientEnvironment.ts
// Run: pnpm exec vitest run src/renderer/src/components/libraryItem/useLibraryItemEditing.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, nextTick, shallowRef, watch } from 'vue'
import { HostNode, renderer } from '../../../../../tests/vueHost'
import type { IDir, ISongInfo } from 'src/types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { useSongsLoader } from '@renderer/pages/modules/songsArea/composables/useSongsLoader'
import { useLibraryItemEditing } from './useLibraryItemEditing'

vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))

const invoke = vi.fn()
beforeEach(() => {
  setActivePinia(createPinia())
  vi.stubGlobal('navigator', { platform: 'Win32' })
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke, on: () => () => {} } } })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
})
afterEach(() => {
  vi.unstubAllGlobals()
  invoke.mockReset()
})

it.each([
  ['setList', 'New'],
  ['mixtapeList', 'New'],
  ['songList', 'New'],
  ['songList', 'OLD']
] as const)(
  'renames an open %s to %s without switching panes, reloading or clearing playback',
  async (type, newName) => {
    const runtime = useRuntimeStore()
    const playlist: IDir = { uuid: 'a', dirName: 'Old', type }
    const libraryName =
      type === 'setList'
        ? 'SetLibrary'
        : type === 'mixtapeList'
          ? 'MixtapeLibrary'
          : 'CuratedLibrary'
    const library: IDir = {
      uuid: 'core',
      dirName: libraryName,
      type: 'library',
      children: [playlist]
    }
    const tree: IDir = { uuid: 'root', dirName: 'library', type: 'root', children: [library] }
    runtime.setting.platform = 'win32'
    runtime.libraryTree = tree
    runtime.oldLibraryTree = structuredClone(tree)
    runtime.songsAreaPanels.splitEnabled = true
    runtime.setSongsAreaActivePane('left')
    const { left, right } = runtime.songsAreaPanels.panes
    const oldPath = 'D:/library/' + libraryName + '/Old'
    const newPath = 'D:/library/' + libraryName + '/' + newName
    const physical = type === 'songList'
    const root = physical ? oldPath : 'D:/library/CuratedLibrary/Source'
    const target = physical ? newPath : root
    const song = {
      filePath: root + '/one.mp3',
      title: 'One',
      waveformPreviewListRoot: root
    } as ISongInfo
    const other = { filePath: oldPath + 'er/two.mp3' } as ISongInfo
    Object.assign(left, {
      songListUUID: 'a',
      searchQuery: 'One',
      scrollTop: 350,
      scrollLeft: 25,
      songInfoArr: [song],
      selectedSongFilePath: [song.filePath]
    })
    Object.assign(right, {
      songListUUID: 'b',
      songInfoArr: [{ ...song, setItemId: 'copy' }, other],
      selectedSongFilePath: ['copy']
    })
    Object.assign(runtime.playingData, {
      playingSong: song,
      playingSongListUUID: 'a',
      playingSongListData: [song, other],
      playing: true
    })
    const current = runtime.playingData.playingSong
    const visible = left.songInfoArr
    const queue = runtime.playingData.playingSongListData
    const original = shallowRef([song, { ...song, filePath: root + '/hidden.mp3' }])
    const switched = vi.fn()
    const apply = vi.fn()
    let edit!: ReturnType<typeof useLibraryItemEditing>
    const app = renderer.createApp(
      defineComponent({
        setup() {
          watch(() => left.songListUUID, switched, { flush: 'sync' })
          useSongsLoader({
            runtime,
            songsAreaState: left,
            originalSongInfoArr: original,
            applyFiltersAndSorting: apply
          })
          edit = useLibraryItemEditing({
            dirDataRef: shallowRef(playlist),
            fatherDirDataRef: shallowRef(library),
            runtime,
            props: { uuid: 'a', libraryName },
            emitter
          })
          return () => null
        }
      })
    )
    invoke.mockResolvedValue({
      success: true,
      details: [{ uuid: 'a', status: 'renamed', renamedDirectory: { oldPath, newPath } }]
    })
    app.mount(new HostNode('root'))
    try {
      await edit.startRename()
      edit.renameDivValue.value = newName
      await edit.renameInputBlurHandle()
      await nextTick()
      expect(playlist.dirName).toBe(newName)
      expect(switched).not.toHaveBeenCalled()
      expect(apply).not.toHaveBeenCalled()
      expect(invoke.mock.calls.map(([channel]) => channel)).toEqual(['operateFileSystemChange'])
      expect(left).toMatchObject({
        songListUUID: 'a',
        searchQuery: 'One',
        scrollTop: 350,
        scrollLeft: 25,
        selectedSongFilePath: [target + '/one.mp3']
      })
      expect(right.selectedSongFilePath).toEqual(['copy'])
      expect(right.songInfoArr[0]).toMatchObject({
        setItemId: 'copy',
        filePath: target + '/one.mp3',
        waveformPreviewListRoot: target
      })
      expect(right.songInfoArr[1].filePath).toBe(other.filePath)
      expect(original.value[1].filePath).toBe(target + '/hidden.mp3')
      expect(runtime.playingData.playingSong).toBe(current)
      expect(current?.filePath).toBe(target + '/one.mp3')
      expect(runtime.playingData.playingSongListData[0].filePath).toBe(target + '/one.mp3')
      expect(runtime.playingData.playing).toBe(true)
      if (!physical) {
        expect(left.songInfoArr).toBe(visible)
        expect(runtime.playingData.playingSongListData).toBe(queue)
      }
    } finally {
      app.unmount()
    }
  }
)
