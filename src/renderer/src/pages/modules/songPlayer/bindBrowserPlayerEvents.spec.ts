// Run: pnpm exec vitest run src/renderer/src/pages/modules/songPlayer/bindBrowserPlayerEvents.spec.ts
import { afterEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { bindBrowserPlayerEvents } from './bindBrowserPlayerEvents'
import { WebAudioPlayer } from './webAudioPlayer'
import type { ISongInfo } from 'src/types/globals'

const mocks = vi.hoisted(() => ({ listeners: new Map<string, unknown>() }))
vi.mock('./webAudioPlayer', () => ({
  WebAudioPlayer: class {
    on(event: string, listener: unknown) {
      mocks.listeners.set(event, listener)
    }
    off(event: string) {
      mocks.listeners.delete(event)
    }
    getDuration() {
      return 120
    }
    getCurrentTime() {
      return 12
    }
  }
}))
afterEach(() => {
  vi.unstubAllGlobals()
  mocks.listeners.clear()
})

function bind(
  runtime: ReturnType<typeof useRuntimeStore>,
  overrides: Partial<Parameters<typeof bindBrowserPlayerEvents>[0]>
) {
  return bindBrowserPlayerEvents({
    player: new WebAudioPlayer(),
    runtime,
    playerCurrentSeconds: ref(0),
    playerWaveformRenderRevision: ref(0),
    ignoreNextEmptyError: ref(false),
    setPreviousTime: vi.fn(),
    setManualSeekActive: vi.fn(),
    nextSong: vi.fn(),
    scheduleManualSeekReset: vi.fn(),
    clearManualSeekTimer: vi.fn(),
    handlePlaybackRangeTimeUpdate: vi.fn(),
    updateParentWaveformWidth: vi.fn(),
    scheduleAdjacentMetadataPreload: vi.fn(),
    isIgnorablePlayerEmptySourceError: () => false,
    isIgnorablePlayerInterruptionError: () => false,
    handleSongLoadError: vi.fn(async () => {}),
    ...overrides
  })
}

it.each([
  { platform: 'Win32', original: 'G:\\Music\\Track.mp3', alias: 'g:/music/track.mp3', pauses: 0 },
  {
    platform: 'MacIntel',
    original: '/Volumes/Music/Track.mp3',
    alias: '/Volumes/Music/track.mp3',
    pauses: 1
  }
])(
  '$platform foreground activity follows physical identity during a path update',
  ({ platform, original, alias, pauses }) => {
    setActivePinia(createPinia())
    vi.stubGlobal('navigator', { platform })
    const send = vi.fn()
    vi.stubGlobal('window', { electron: { ipcRenderer: { send } } })
    const runtime = useRuntimeStore()
    runtime.playingData.playingSong = { filePath: original } as ISongInfo
    const previousTime = vi.fn()
    const cleanup = bind(runtime, { setPreviousTime: previousTime })
    const play = mocks.listeners.get('play')
    if (typeof play !== 'function') throw new Error('play handler missing')
    play()
    runtime.playingData.playingSong = { filePath: alias } as ISongInfo
    play()
    expect(send.mock.calls.filter(([, payload]) => payload.state === 'pause')).toHaveLength(pauses)
    expect(previousTime).toHaveBeenLastCalledWith(12)
    expect(runtime.playerReady).toBe(true)
    cleanup()
    expect(mocks.listeners.size).toBe(0)
  }
)

it('只把手动跳转通知给分析调度', () => {
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  const send = vi.fn()
  vi.stubGlobal('window', { electron: { ipcRenderer: { send } } })
  runtime.playingData.playingSong = { filePath: 'song.wav' } as ISongInfo
  const cleanup = bind(runtime, {})
  const seeked = mocks.listeners.get('seeked')
  if (typeof seeked !== 'function') throw new Error('Missing seek handler')
  seeked({ time: 5, manual: false })
  expect(send).not.toHaveBeenCalled()
  seeked({ time: 30, manual: true })
  expect(send).toHaveBeenCalledExactlyOnceWith(
    'player:foreground-activity',
    expect.objectContaining({ state: 'seek', filePath: 'song.wav' })
  )
  cleanup()
})

it('checks playback ranges without a visible clock and ignores finish during a song switch', () => {
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  runtime.setting.autoPlayNextSong = true
  const seconds = ref(0)
  const nextSong = vi.fn()
  const range = vi.fn()
  const cleanup = bind(runtime, {
    nextSong,
    playerCurrentSeconds: seconds,
    handlePlaybackRangeTimeUpdate: range
  })
  const timeUpdate = mocks.listeners.get('timeupdate')
  const finish = mocks.listeners.get('finish')
  if (typeof timeUpdate !== 'function' || typeof finish !== 'function')
    throw new Error('missing playback handlers')
  timeUpdate(59.9)
  expect(seconds.value).toBe(59.9)
  expect(range).toHaveBeenCalledExactlyOnceWith(expect.any(WebAudioPlayer), 59.9)
  runtime.playerReady = true
  runtime.isSwitchingSong = true
  finish()
  expect(nextSong).not.toHaveBeenCalled()
  runtime.isSwitchingSong = false
  finish()
  expect(nextSong).toHaveBeenCalledTimes(1)
  expect(seconds.value).toBe(120)
  cleanup()
})
