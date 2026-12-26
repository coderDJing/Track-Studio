import { ref, shallowRef } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { buildLiteSongInfo } from '../../../../../main/services/songInfoLite'
import { useSongLoader } from './useSongLoader'
import { usePlayerQueueNavigation } from './usePlayerQueueNavigation'
import { buildNeteasePreviewUrl } from '@shared/netease'

const { confirm, invoke } = vi.hoisted(() => ({ confirm: vi.fn(), invoke: vi.fn() }))
vi.mock('@renderer/components/confirmDialog', () => ({ default: confirm }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))
vi.mock('./webAudioPlayer', () => ({ canPlayHtmlAudio: () => true }))
beforeEach(() => {
  setActivePinia(createPinia())
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke, on: vi.fn() } } })
  invoke.mockReset()
  confirm.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

function setup() {
  const runtime = useRuntimeStore()
  const a = buildLiteSongInfo('a.wav')
  const b = buildLiteSongInfo('b.wav')
  runtime.externalPlaylist.songs = [a, b]
  runtime.playingData.playingSongListData = [a, b]
  runtime.playingData.playingSongListUUID = EXTERNAL_PLAYLIST_UUID
  runtime.playingData.playingSong = a
  const load = vi.fn()
  const { autoAdvance } = usePlayerQueueNavigation({
    runtime,
    audioPlayer: shallowRef(null),
    isInternalSongChange: ref(false),
    requestLoadSong: load
  })
  const waveformShow = ref(true)
  const loader = useSongLoader({
    advanceMissingAudition: autoAdvance,
    runtime,
    audioPlayer: shallowRef(null),
    bpm: ref(''),
    waveformShow,
    setCoverByIPC: vi.fn()
  })
  return { runtime, loader, a, b, waveformShow, load }
}

it('ignores a late missing-file result after switching to another track', async () => {
  const { runtime, loader, a, b } = setup()
  let finish!: (value: boolean) => void
  invoke.mockReturnValueOnce(
    new Promise<boolean>((resolve) => {
      finish = resolve
    })
  )
  const checking = loader.handleSongLoadError(a.filePath, false)
  runtime.playingData.playingSong = b
  runtime.playingData.playingSongListData = [b]
  finish(false)
  await checking
  expect(runtime.playingData.playingSong).toEqual(b)
  expect(runtime.playingData.playingSongListData).toEqual([b])
  expect(confirm).not.toHaveBeenCalled()
})

it.each([true, false])(
  'an unreadable audition track only offers queue removal (switched=%s)',
  async (switched) => {
    const { runtime, loader, a, b } = setup()
    invoke.mockResolvedValueOnce(true)
    let answer!: (value: string) => void
    confirm.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        answer = resolve
      })
    )
    const handling = loader.handleSongLoadError(a.filePath, false)
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce())
    if (switched) runtime.playingData.playingSong = b
    answer('confirm')
    await handling
    expect(runtime.externalPlaylist.songs).toEqual(switched ? [a, b] : [b])
    expect(runtime.playingData.playingSong).toEqual(b)
    expect(invoke).toHaveBeenCalledExactlyOnceWith('check-path-exists', a.filePath)
  }
)

it('closing an audition error keeps playback navigation and the retry target', async () => {
  const { runtime, loader, a, b, waveformShow } = setup()
  invoke.mockResolvedValueOnce(true)
  confirm.mockResolvedValue('cancel')
  await loader.handleSongLoadError(a.filePath, false)
  expect(runtime.playingData.playingSong).toEqual(a)
  expect(runtime.playingData.playingSongListData).toEqual([a, b])
  expect(runtime.playingData.playingSongListUUID).toBe(EXTERNAL_PLAYLIST_UUID)
  expect(waveformShow.value).toBe(true)
  expect(runtime.isSwitchingSong).toBe(false)
  expect(runtime.playerReady).toBe(false)
})

it.each(['desktop:rkb', 'usb:device', 'saved-filter:x', 'set-list'])(
  'keeps source files on a playback failure in %s',
  async (list) => {
    const { runtime, loader, a } = setup()
    runtime.playingData.playingSongListUUID = list
    invoke.mockResolvedValueOnce(true)
    confirm.mockResolvedValue('confirm')
    await loader.handleSongLoadError(a.filePath, false)
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmShow: false,
        content: ['tracks.cannotPlaySource', a.filePath]
      })
    )
    expect(invoke).toHaveBeenCalledExactlyOnceWith('check-path-exists', a.filePath)
    expect(runtime.playingData.playingSong).toEqual(a)
  }
)

it('treats a streaming error as a playback failure instead of checking a URL on disk', async () => {
  const { runtime, loader, a } = setup()
  const song = { ...a, filePath: buildNeteasePreviewUrl('123') }
  runtime.playingData.playingSongListUUID = 'netease:pl:1'
  runtime.playingData.playingSongListData = [song]
  runtime.playingData.playingSong = song
  confirm.mockResolvedValue('cancel')
  await loader.handleSongLoadError(song.filePath, false)
  expect(invoke).not.toHaveBeenCalled()
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmShow: false }))
  expect(runtime.playingData.playingSong?.fileMissing).toBeFalsy()
})

it.each([true, false])(
  'respects autoplay (%s) when an audition file disappears',
  async (enabled) => {
    const { runtime, loader, a, b, load } = setup()
    runtime.setting.autoPlayNextSong = enabled
    invoke.mockResolvedValue(false)
    await loader.handleSongLoadError(a.filePath, false)
    expect(runtime.externalPlaylist.songs[0].fileMissing).toBe(true)
    if (enabled) expect(load).toHaveBeenCalledExactlyOnceWith(b.filePath)
    else expect(load).not.toHaveBeenCalled()
    expect(runtime.playingData.playingSong?.filePath).toBe(enabled ? b.filePath : a.filePath)
  }
)

it('does not rewind the audition queue when its last file is missing', async () => {
  const { runtime, loader, b, load } = setup()
  runtime.playingData.playingSong = b
  runtime.setting.autoPlayNextSong = true
  invoke.mockResolvedValue(false)
  await loader.handleSongLoadError(b.filePath, false)
  expect(load).not.toHaveBeenCalled()
  expect(runtime.playingData.playingSong?.filePath).toBe(b.filePath)
})

it('shows the removal choice in the active mini window and only changes the audition queue', async () => {
  const { runtime, loader, a, b } = setup()
  runtime.miniPlayerSession.open = true
  invoke.mockResolvedValueOnce(true).mockResolvedValueOnce({ type: 'confirm', ok: true })
  await loader.handleSongLoadError(a.filePath, false)
  expect(confirm).not.toHaveBeenCalled()
  expect(invoke.mock.calls).toEqual([
    ['check-path-exists', a.filePath],
    [
      'mini-player:show-overlay',
      {
        kind: 'confirm',
        payload: expect.objectContaining({
          confirmText: 'tracks.removeFromAudition',
          cancelText: 'common.close'
        })
      }
    ]
  ])
  expect(runtime.externalPlaylist.songs).toEqual([b])
})

it('keeps the confirmed recycle action for a regular on-disk playlist scoped to that playlist', async () => {
  const { runtime, loader, a } = setup()
  runtime.libraryTree.children = [{ uuid: 'managed', type: 'songList', dirName: 'managed' }]
  runtime.playingData.playingSongListUUID = 'managed'
  invoke.mockResolvedValueOnce(true).mockResolvedValueOnce({ removedPaths: [a.filePath] })
  confirm.mockResolvedValue('confirm')
  await loader.handleSongLoadError(a.filePath, false)
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmShow: true }))
  expect(invoke).toHaveBeenCalledWith('delSongsAwaitable', {
    filePaths: [a.filePath],
    songListPath: 'library/managed'
  })
  expect(runtime.playingData.playingSong).toBeNull()
})

it('restores the audition position once and respects the configured range on the next track', () => {
  const { runtime, loader, a, b } = setup()
  runtime.setting.enablePlaybackRange = true
  runtime.setting.startPlayPercent = 25
  loader.requestLoadSong(a.filePath, { currentSec: 27.5, shouldPlay: false })
  loader.isLoadingBlob.value = true
  expect(loader.getPendingPlaybackStart(a.filePath, 40)).toMatchObject({
    currentSec: 27.5,
    shouldPlay: false
  })
  loader.setLoadPlayIntent(true)
  expect(loader.getPendingPlaybackStart(a.filePath, 40)).toMatchObject({
    currentSec: 27.5,
    shouldPlay: true
  })
  runtime.playingData.playingSong = b
  loader.requestLoadSong(b.filePath)
  loader.isLoadingBlob.value = true
  expect(loader.getPendingPlaybackStart(b.filePath, 40)).toMatchObject({
    currentSec: 10,
    shouldPlay: true
  })
})

it('carries the pending start position and play or pause intent across a mode switch', () => {
  const { runtime, loader, a } = setup()
  runtime.setting.enablePlaybackRange = true
  runtime.setting.startPlayPercent = 25
  expect(loader.getPendingPlaybackStart(a.filePath, 40)).toBeNull()
  loader.isLoadingBlob.value = true
  expect(loader.getPendingPlaybackStart(a.filePath, 40)).toMatchObject({
    currentSec: 10,
    shouldPlay: true
  })
  runtime.mainWindowPlaybackHandoff = {
    id: 1,
    sourceMode: 'edit',
    targetMode: 'browser',
    song: a,
    songListUUID: EXTERNAL_PLAYLIST_UUID,
    songListData: [a],
    currentSec: 13,
    shouldPlay: false
  }
  expect(loader.getPendingPlaybackStart(a.filePath, 40)).toMatchObject({
    currentSec: 13,
    shouldPlay: false
  })
  loader.setLoadPlayIntent(true)
  expect(loader.getPendingPlaybackStart(a.filePath, 40)).toMatchObject({
    currentSec: 13,
    shouldPlay: true
  })
  loader.setLoadPlayIntent(false)
  expect(loader.getPendingPlaybackStart(a.filePath, 40)).toMatchObject({
    currentSec: 13,
    shouldPlay: false
  })
})
