import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { type ISongsAreaPaneRuntimeState, useRuntimeStore } from '@renderer/stores/runtime'
import { icloudOpen } from '@renderer/utils/icloudLibrary'
import emitter from '@renderer/utils/mitt'
import { TRACK_ATTRIBUTES_UPDATED_EVENT } from '@renderer/utils/trackAttributesEdit'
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
  vi.stubGlobal('window', {
    electron: {
      ipcRenderer: {
        invoke: vi.fn(async () => ({ scanData: [external] })),
        on: vi.fn(),
        removeListener: vi.fn()
      }
    }
  })
  scope.run(() => useSpecialLibraryPanes(useRuntimeStore()))
})
afterEach(() => {
  scope.stop()
  icloudOpen.value = false
  vi.unstubAllGlobals()
})

it('keeps both deck queues in sync with rating changes across playback handoffs', () => {
  const { playingData, horizontalBrowseDecks: decks } = useRuntimeStore()
  const song = buildLiteSongInfo('rated.wav')
  const other = buildLiteSongInfo('other.wav')
  decks.topSong = { ...song }
  decks.bottomSong = { ...other }
  decks.topSongListData = [song, other]
  decks.bottomSongListData = [other, song]
  playingData.playingSongListData = [song]
  const unchanged = decks.bottomSongListData[0]
  const rate = (rating: number) =>
    emitter.emit(TRACK_ATTRIBUTES_UPDATED_EVENT, { updates: [{ filePath: song.filePath, rating }] })

  rate(4)
  expect(decks.topSong?.rating).toBe(4)
  expect(decks.bottomSong?.rating).toBeUndefined()
  expect(decks.topSongListData[0].rating).toBe(4)
  expect(decks.bottomSongListData[1].rating).toBe(4)
  expect(playingData.playingSongListData[0].rating).toBe(4)
  expect(decks.bottomSongListData[0]).toBe(unchanged)
  const queue = decks.topSongListData
  rate(4)
  expect(decks.topSongListData).toBe(queue)
  rate(0)
  expect(decks.topSongListData[0].rating).toBeUndefined()
  expect(decks.bottomSongListData[1].rating).toBeUndefined()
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
