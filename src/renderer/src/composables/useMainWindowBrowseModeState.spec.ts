// Run: pnpm exec vitest run src/renderer/src/composables/useMainWindowBrowseModeState.spec.ts
import { createPinia } from 'pinia'
import { effectScope } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import {
  MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT,
  isMainWindowPlaybackSnapshotRequest,
  type MainWindowPlaybackSnapshot
} from '@renderer/utils/mainWindowPlaybackHandoff'
import type { ISongInfo } from 'src/types/globals'
import { useMainWindowBrowseModeState } from './useMainWindowBrowseModeState'

const setup = () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', {
    setTimeout,
    clearTimeout,
    electron: { ipcRenderer: { send: vi.fn() } }
  })
  const runtime = useRuntimeStore(createPinia())
  const ensureReady = async () => {
    await new Promise((resolve) => setTimeout(resolve, 500))
    return true
  }
  const scope = effectScope()
  const modeState = scope.run(() => useMainWindowBrowseModeState(runtime, ensureReady))!
  const respondWith = vi.fn<(request: unknown) => void>()
  emitter.on(MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT, respondWith)
  return {
    runtime,
    ...modeState,
    respondWith,
    dispose: () => {
      emitter.off(MAIN_WINDOW_PLAYBACK_SNAPSHOT_REQUEST_EVENT, respondWith)
      scope.stop()
    }
  }
}

let fixture: ReturnType<typeof setup> | undefined
afterEach(() => {
  fixture?.dispose()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('主窗口模式切换', () => {
  it('组件检查结束后只切到最后一次选择，并交接正在播放的歌曲', async () => {
    fixture = setup()
    const { runtime, switchMainWindowBrowseMode, respondWith } = fixture
    const song = { filePath: 'example.flac' } as ISongInfo
    runtime.playingData.playingSong = song
    const snapshot: MainWindowPlaybackSnapshot = {
      sourceMode: 'browser',
      song,
      songListUUID: 'playlist',
      songListData: [song],
      currentSec: 12,
      shouldPlay: true
    }
    respondWith.mockImplementation((request) => {
      if (isMainWindowPlaybackSnapshotRequest(request)) request.respond(snapshot)
    })

    const edit = switchMainWindowBrowseMode('edit')
    const dual = switchMainWindowBrowseMode('horizontal')
    expect(runtime.mainWindowBrowseMode).toBe('browser')
    await vi.advanceTimersByTimeAsync(500)
    await Promise.all([edit, dual])

    expect(runtime.mainWindowBrowseMode).toBe('horizontal')
    expect(respondWith).toHaveBeenCalledOnce()
    expect(runtime.mainWindowPlaybackHandoff).toMatchObject({
      ...snapshot,
      targetMode: 'horizontal'
    })
    expect(runtime.horizontalBrowseDecks.topSong?.filePath).toBe(song.filePath)
    expect(runtime.horizontalBrowseDecks.topSongListUUID).toBe(snapshot.songListUUID)
    expect(runtime.horizontalBrowseDecks.topSongListData).toEqual(snapshot.songListData)
  })

  it('在双盘和编辑模式之间切换时保留上盘自己的队列', async () => {
    fixture = setup()
    const { runtime, switchMainWindowBrowseMode, respondWith } = fixture
    const top = { filePath: 'top.wav' } as ISongInfo
    const bottom = { filePath: 'bottom.wav' } as ISongInfo
    runtime.mainWindowBrowseMode = 'horizontal'
    runtime.horizontalBrowseDecks.topSong = top
    runtime.horizontalBrowseDecks.topSongListUUID = 'top-list'
    runtime.horizontalBrowseDecks.topSongListData = [top]
    runtime.playingData.playingSongListUUID = 'bottom-list'
    runtime.playingData.playingSongListData = [bottom]
    respondWith.mockImplementation((request) => {
      if (isMainWindowPlaybackSnapshotRequest(request))
        request.respond({
          sourceMode: 'horizontal',
          song: top,
          songListUUID: 'top-list',
          songListData: [top],
          currentSec: 2,
          shouldPlay: false
        })
    })
    const edit = switchMainWindowBrowseMode('edit')
    await vi.advanceTimersByTimeAsync(500)
    await edit
    expect(runtime.horizontalBrowseDecks.topSongListUUID).toBe('top-list')
    expect(runtime.horizontalBrowseDecks.topSongListData).toEqual([top])
  })

  it('检查通过前选回当前模式，取消尚未执行的切换', async () => {
    fixture = setup()
    const { runtime, switchMainWindowBrowseMode, isDeckModeSwitchPending, respondWith } = fixture

    const edit = switchMainWindowBrowseMode('edit')
    expect(isDeckModeSwitchPending.value).toBe(true)
    await switchMainWindowBrowseMode('browser')
    expect(isDeckModeSwitchPending.value).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    await edit

    expect(runtime.mainWindowBrowseMode).toBe('browser')
    expect(respondWith).not.toHaveBeenCalled()
  })

  it('等播放位置的旧切换失效后，不写入交接信息', async () => {
    fixture = setup()
    const { runtime, switchMainWindowBrowseMode, respondWith } = fixture

    const edit = switchMainWindowBrowseMode('edit')
    await vi.advanceTimersByTimeAsync(500)
    expect(respondWith).toHaveBeenCalledOnce()
    await switchMainWindowBrowseMode('browser')
    const request = respondWith.mock.calls[0][0]
    if (isMainWindowPlaybackSnapshotRequest(request)) {
      request.respond({
        sourceMode: 'browser',
        song: { filePath: 'example.flac' } as ISongInfo,
        songListUUID: 'playlist',
        songListData: [],
        currentSec: 4,
        shouldPlay: true
      })
    }
    await edit

    expect(runtime.mainWindowBrowseMode).toBe('browser')
    expect(runtime.mainWindowPlaybackHandoff).toBeNull()
  })
})
