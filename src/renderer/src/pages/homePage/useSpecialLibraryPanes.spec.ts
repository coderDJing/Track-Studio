import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { type ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import { icloudOpen } from '@renderer/utils/icloudLibrary'
import {
  handleExternalOpenPlay,
  replaceExternalPlaylistFromPaths
} from '@renderer/utils/externalPlaylist'
import { buildLiteSongInfo } from '../../../../main/services/songInfoLite'
import { useSpecialLibraryPanes } from './useSpecialLibraryPanes'

const external = buildLiteSongInfo('audition.wav')
const openFile = () =>
  replaceExternalPlaylistFromPaths([external.filePath], (songs) =>
    handleExternalOpenPlay({ songs })
  )
let scope: ReturnType<typeof effectScope>
beforeEach(() => {
  setActivePinia(createPinia())
  scope = effectScope()
  scope.run(() => useSpecialLibraryPanes(useRuntimeStore()))
  vi.stubGlobal('window', {
    electron: { ipcRenderer: { invoke: vi.fn(async () => ({ scanData: [external] })) } }
  })
})
afterEach(() => {
  scope.stop()
  icloudOpen.value = false
  vi.unstubAllGlobals()
})

it.each(['single', 'left', 'right'] as const)(
  'preserves the active %s DJ list through an OS audition and special-library switches',
  async (pane) => {
    const runtime = useRuntimeStore()
    runtime.libraryAreaSelected = 'PioneerDeviceLibrary'
    const panels = runtime.songsAreaPanels
    panels.splitEnabled = pane !== 'single'
    runtime.setSongsAreaActivePane(pane)
    const song = buildLiteSongInfo('library.wav')
    const original = runtime.songsArea
    const saved = {
      songListUUID: 'serato:crate:1',
      djPlaylist: { browser: runtime.pioneerDeviceLibrary, externalKind: 'serato' },
      songInfoArr: [song],
      selectedSongFilePath: [song.filePath],
      searchQuery: 'library',
      compatibleKeyOnly: true,
      totalSongCount: 1,
      scrollTop: 280,
      scrollLeft: 20
    } satisfies Partial<ISongsAreaPaneRuntimeState>
    runtime.assignSongsAreaPaneState(pane, saved)
    const otherPane = pane === 'left' ? 'right' : 'left'
    panels.panes[otherPane].songListUUID = 'another-list'
    icloudOpen.value = true
    await openFile()
    expect(icloudOpen.value).toBe(false)
    expect(panels.activePane).toBe('single')
    expect(runtime.songsArea).toMatchObject({
      songListUUID: EXTERNAL_PLAYLIST_UUID,
      searchQuery: '',
      selectedSongFilePath: [],
      scrollTop: 0,
      compatibleKeyOnly: false
    })
    expect(runtime.songsArea.djPlaylist).toBeUndefined()
    expect(runtime.playingData.playingSong).toEqual(external)
    runtime.libraryAreaSelected = 'RecordingLibrary'
    await nextTick()
    runtime.libraryAreaSelected = 'RecycleBin'
    await nextTick()
    runtime.libraryAreaSelected = 'PioneerDeviceLibrary'
    await nextTick()
    expect(runtime.songsArea).toBe(original)
    expect(runtime.songsArea).toMatchObject(saved)
    expect(panels.activePane).toBe(pane)
    expect(panels.splitEnabled).toBe(pane !== 'single')
    expect(panels.panes[otherPane].songListUUID).toBe('another-list')
  }
)

it('reopens a closed or filtered audition on the next system open', async () => {
  const runtime = useRuntimeStore()
  await openFile()
  runtime.clearSongsAreaPaneState('single')
  await openFile()
  expect(runtime.songsArea.songListUUID).toBe(EXTERNAL_PLAYLIST_UUID)
  runtime.songsArea.searchQuery = 'previous file'
  runtime.songsArea.scrollTop = 100
  await openFile()
  expect(runtime.songsArea.searchQuery).toBe('')
  expect(runtime.songsArea.scrollTop).toBe(0)
})
