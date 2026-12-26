import { computed, effectScope, ref, shallowRef } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { useSavedSongFiltersStore } from '@renderer/stores/savedSongFilters'
import { useMiniPlayerHost } from './useMiniPlayerHost'
import {
  MINI_PLAYER_CHANNELS,
  miniPlayerTrackTarget,
  type MiniPlayerCommand,
  type MiniPlayerHostState
} from '@shared/miniPlayerWindow'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { buildLiteSongInfo } from '../../../../main/services/songInfoLite'
import type { WebAudioPlayer } from '@renderer/pages/modules/songPlayer/webAudioPlayer'

vi.mock('vue', async (original) => ({
  ...(await original<typeof import('vue')>()),
  onMounted: (mount: () => void) => mount(),
  onUnmounted: vi.fn()
}))
vi.mock('@renderer/utils/libraryUtils', () => ({ default: { getLibraryTreeByUUID: () => null } }))
afterEach(() => vi.unstubAllGlobals())

it('rejects stale mini-player actions including changes to the songs above the current row', async () => {
  const on = vi.fn()
  const send = vi.fn()
  vi.stubGlobal('window', {
    electron: { ipcRenderer: { on, send } },
    setInterval: vi.fn(),
    clearInterval: vi.fn()
  })
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  const first = buildLiteSongInfo('first.wav')
  const current = buildLiteSongInfo('current.wav')
  const data = runtime.playingData
  data.playingSong = current
  data.playingSongListUUID = EXTERNAL_PLAYLIST_UUID
  data.playingSongListData = [first, current]
  runtime.miniPlayerSession.open = true
  const action = vi.fn()
  const jumpSection = vi.fn()
  const playAtSeconds = vi.fn()
  const seekPercent = vi.fn()
  const delSong = vi.fn()
  const delAllAbove = vi.fn()
  const changeRange = vi.fn()
  const saveRange = vi.fn()
  let loadedPath = current.filePath
  const audioPlayer = shallowRef({
    getLoadedFilePath: () => loadedPath,
    isPlaying: () => false,
    on: vi.fn(),
    off: vi.fn()
  } as unknown as WebAudioPlayer)
  const scope = effectScope()
  try {
    scope.run(() =>
      useMiniPlayerHost({
        runtime,
        audioPlayer,
        isPlaying: computed(() => false),
        playerCurrentSeconds: ref(0),
        playerWaveformDurationSec: computed(() => 30),
        playerWaveformRenderRevision: ref(0),
        waveformShow: ref(true),
        actions: {
          play: action,
          pause: action,
          togglePlayPause: action,
          nextSong: action,
          previousSong: action,
          fastForward: action,
          fastBackward: action,
          delSong,
          delAllAbove,
          handleMoveSong: action,
          exportTrackWithFolder: action,
          jumpSection,
          playAtSeconds,
          seekPercent,
          setPlaybackRangeStartPercent: changeRange,
          setPlaybackRangeEndPercent: changeRange,
          savePlaybackRange: saveRange,
          togglePlaybackRange: action,
          setVolume: action,
          getVolume: () => 1
        }
      })
    )
    const listener = (channel: string) => on.mock.calls.find(([name]) => name === channel)![1]
    listener(MINI_PLAYER_CHANNELS.rendererReady)()
    const state: MiniPlayerHostState = send.mock.calls.find(
      ([name]) => name === MINI_PLAYER_CHANNELS.hostState
    )![1]
    const target = miniPlayerTrackTarget(state.playingSongListUUID, state.song)
    const dispatch = (cmd: MiniPlayerCommand) =>
      listener(MINI_PLAYER_CHANNELS.command)(undefined, cmd)
    const bulk = {
      type: 'deleteAllAbove',
      target,
      confirmed: true,
      aboveRevision: state.aboveRevision
    } as const
    await dispatch(bulk)
    expect(delAllAbove).toHaveBeenCalledOnce()
    data.playingSongListData = [buildLiteSongInfo('different.wav'), current]
    await dispatch(bulk)
    expect(delAllAbove).toHaveBeenCalledTimes(1)
    await dispatch({ type: 'delete', target })
    expect(delSong).toHaveBeenCalledOnce()
    runtime.playerReady = true
    listener(MINI_PLAYER_CHANNELS.rendererReady)()
    const playbackTarget = (send.mock.lastCall?.[1] as MiniPlayerHostState).playbackTarget
    expect(playbackTarget).toBeTruthy()
    emitter.emit('player/barJumpUnavailable')
    expect(send).toHaveBeenLastCalledWith(
      MINI_PLAYER_CHANNELS.playhead,
      expect.objectContaining({ playbackTarget, barJumpUnavailable: true })
    )
    const jump = { type: 'jumpSection', target: playbackTarget, direction: 1 } as const
    const cue = { type: 'playAtSeconds', target: playbackTarget, seconds: 12 } as const
    const seek = { type: 'seekPercent', target: playbackTarget, percent: 0.75 } as const
    const range = {
      type: 'savePlaybackRange',
      edge: 'start',
      target: playbackTarget,
      value: 25
    } as const
    await dispatch(jump)
    await dispatch({ ...jump, direction: -1 })
    await listener(MINI_PLAYER_CHANNELS.command)(undefined, { ...jump, direction: 0 })
    expect(jumpSection.mock.calls).toEqual([[1], [-1]])
    await dispatch(cue)
    await dispatch(seek)
    await dispatch(range)
    expect(playAtSeconds).toHaveBeenCalledExactlyOnceWith(12)
    expect(seekPercent).toHaveBeenCalledExactlyOnceWith(0.75)
    expect(changeRange).toHaveBeenCalledExactlyOnceWith(25)
    expect(saveRange).toHaveBeenCalledOnce()
    runtime.isSwitchingSong = true
    await dispatch(jump)
    await dispatch(cue)
    await dispatch(range)
    runtime.isSwitchingSong = false
    data.playingSong = { ...current, mixtapeItemId: 'second-entry' }
    await dispatch(jump)
    await dispatch(cue)
    await dispatch(seek)
    await dispatch(range)
    expect(playAtSeconds).toHaveBeenCalledTimes(1)
    expect(seekPercent).toHaveBeenCalledTimes(1)
    data.playingSong = current
    data.playingSongListUUID = 'managed-library'
    await dispatch({ type: 'delete', target })
    await dispatch({ type: 'export', target, deleteAfter: true, folderPath: 'D:/Export' })
    expect(delSong).toHaveBeenCalledTimes(1)
    await dispatch(jump)
    await dispatch(cue)
    await dispatch(seek)
    expect(jumpSection).toHaveBeenCalledTimes(2)
    expect(playAtSeconds).toHaveBeenCalledTimes(1)
    expect(seekPercent).toHaveBeenCalledTimes(1)
    expect(action).not.toHaveBeenCalled()
    expect(changeRange).toHaveBeenCalledOnce()
    expect(saveRange).toHaveBeenCalledOnce()
    loadedPath = 'previous.wav'
    data.playingSong = { ...current, filePath: 'next.wav' }
    listener(MINI_PLAYER_CHANNELS.rendererReady)()
    expect(send.mock.lastCall?.[1]).toMatchObject({
      playbackTarget: '',
      currentSeconds: 0,
      durationSeconds: 0,
      isPlaying: false
    })
  } finally {
    scope.stop()
  }
})

it('enables deleteAllAbove in mini player for FilterLibrary smart playlists and blocks SetLibrary smart playlists', async () => {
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
  const on = vi.fn()
  const send = vi.fn()
  vi.stubGlobal('window', {
    electron: { ipcRenderer: { on, send } },
    setInterval: vi.fn(),
    clearInterval: vi.fn()
  })
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  const savedFilters = useSavedSongFiltersStore()
  const filterSaved = savedFilters.save(runtime.libraryTree.uuid, 'FilterLibrary', 'Filter Smart', {
    scope: 'library',
    targets: [],
    filters: []
  })
  const setSaved = savedFilters.save(runtime.libraryTree.uuid, 'SetLibrary', 'Set Smart', {
    scope: 'library',
    targets: [],
    filters: []
  })
  const first = buildLiteSongInfo('first.wav')
  const current = buildLiteSongInfo('current.wav')
  runtime.playingData.playingSong = current
  runtime.playingData.playingSongListUUID = filterSaved.id
  runtime.playingData.playingSongListData = [first, current]
  runtime.miniPlayerSession.open = true

  const action = vi.fn()
  const delAllAbove = vi.fn()
  const audioPlayer = shallowRef({
    getLoadedFilePath: () => current.filePath,
    isPlaying: () => false,
    on: vi.fn(),
    off: vi.fn()
  } as unknown as WebAudioPlayer)
  const scope = effectScope()
  try {
    scope.run(() =>
      useMiniPlayerHost({
        runtime,
        audioPlayer,
        isPlaying: computed(() => false),
        playerCurrentSeconds: ref(0),
        playerWaveformDurationSec: computed(() => 30),
        playerWaveformRenderRevision: ref(0),
        waveformShow: ref(true),
        actions: {
          play: action,
          pause: action,
          togglePlayPause: action,
          nextSong: action,
          previousSong: action,
          fastForward: action,
          fastBackward: action,
          delSong: action,
          delAllAbove,
          handleMoveSong: action,
          exportTrackWithFolder: action,
          jumpSection: action,
          playAtSeconds: action,
          seekPercent: action,
          setPlaybackRangeStartPercent: action,
          setPlaybackRangeEndPercent: action,
          savePlaybackRange: action,
          togglePlaybackRange: action,
          setVolume: action,
          getVolume: () => 1
        }
      })
    )
    const listener = (channel: string) => on.mock.calls.find(([name]) => name === channel)![1]
    listener(MINI_PLAYER_CHANNELS.rendererReady)()
    const filterState = send.mock.lastCall?.[1] as MiniPlayerHostState
    expect(filterState.canDeleteAllAbove).toBe(true)
    expect(filterState.deleteAllAboveCount).toBe(1)
    expect(filterState.hasPrev).toBe(true)
    expect(filterState.hasNext).toBe(false)

    runtime.playingData.playingSong = first
    listener(MINI_PLAYER_CHANNELS.rendererReady)()
    const firstTrackState = send.mock.lastCall?.[1] as MiniPlayerHostState
    expect(firstTrackState.hasPrev).toBe(false)
    expect(firstTrackState.hasNext).toBe(true)

    runtime.playingData.playingSong = current
    listener(MINI_PLAYER_CHANNELS.rendererReady)()
    const refreshedFilterState = send.mock.lastCall?.[1] as MiniPlayerHostState

    await listener(MINI_PLAYER_CHANNELS.command)(undefined, {
      type: 'deleteAllAbove',
      target: miniPlayerTrackTarget(
        refreshedFilterState.playingSongListUUID,
        refreshedFilterState.song
      ),
      confirmed: true,
      aboveRevision: refreshedFilterState.aboveRevision
    } satisfies MiniPlayerCommand)
    expect(delAllAbove).toHaveBeenCalledOnce()

    runtime.playingData.playingSongListUUID = setSaved.id
    listener(MINI_PLAYER_CHANNELS.rendererReady)()
    const setState = send.mock.lastCall?.[1] as MiniPlayerHostState
    expect(setState.canDeleteAllAbove).toBe(false)
    expect(setState.deleteAllAboveCount).toBe(0)
  } finally {
    scope.stop()
  }
})
