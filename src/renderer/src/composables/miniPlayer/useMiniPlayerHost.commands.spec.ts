import { computed, effectScope, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useMiniPlayerHost } from './useMiniPlayerHost'
import {
  MINI_PLAYER_CHANNELS,
  miniPlayerTrackTarget,
  type MiniPlayerCommand,
  type MiniPlayerHostState
} from '@shared/miniPlayerWindow'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { buildLiteSongInfo } from '../../../../main/services/songInfoLite'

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
  const playAtSeconds = vi.fn()
  const seekPercent = vi.fn()
  const delSong = vi.fn()
  const delAllAbove = vi.fn()
  const scope = effectScope()
  try {
    scope.run(() =>
      useMiniPlayerHost({
        runtime,
        audioPlayer: ref(null),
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
          playAtSeconds,
          seekPercent,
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
    const cue = { type: 'playAtSeconds', target, seconds: 12 } as const
    const seek = { type: 'seekPercent', target, percent: 0.75 } as const
    await dispatch(cue)
    await dispatch(seek)
    expect(playAtSeconds).toHaveBeenCalledExactlyOnceWith(12)
    expect(seekPercent).toHaveBeenCalledExactlyOnceWith(0.75)
    runtime.isSwitchingSong = true
    await dispatch(cue)
    runtime.isSwitchingSong = false
    data.playingSong = { ...current, mixtapeItemId: 'second-entry' }
    await dispatch(cue)
    await dispatch(seek)
    expect(playAtSeconds).toHaveBeenCalledTimes(1)
    expect(seekPercent).toHaveBeenCalledTimes(1)
    data.playingSong = current
    data.playingSongListUUID = 'managed-library'
    await dispatch({ type: 'delete', target })
    await dispatch({ type: 'export', target, deleteAfter: true, folderPath: 'D:/Export' })
    expect(delSong).toHaveBeenCalledTimes(1)
    await dispatch(cue)
    await dispatch(seek)
    expect(playAtSeconds).toHaveBeenCalledTimes(1)
    expect(seekPercent).toHaveBeenCalledTimes(1)
    expect(action).not.toHaveBeenCalled()
  } finally {
    scope.stop()
  }
})
