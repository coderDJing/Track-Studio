// Run: pnpm exec vitest run src/renderer/src/pages/modules/songPlayer/quickCuratedMove.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, ref, shallowRef } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { persistRecentDialogSelectedSongListUUIDs } from '@renderer/components/selectSongListDialogNav'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import type { ISongInfo } from 'src/types/globals'
import { createQuickCuratedMove, resolveQuickCuratedMove } from './quickCuratedMove'
import { usePlayerControlsLogic } from './usePlayerControlsLogic'
import type { WebAudioPlayer } from './webAudioPlayer'

vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, values?: { name: string }) => [key, values?.name].join(' ')
}))
vi.mock('@renderer/composables/rekordboxDesktop/usePioneerUsbPlaybackDeletion', () => ({
  usePioneerUsbPlaybackDeletion: vi.fn()
}))
vi.mock('./usePlayerDeleteAllAbove', () => ({ createDelAllAbove: () => vi.fn() }))

const song = (name: string): ISongInfo => ({
  filePath: `C:/Music/Inbox/${name}.mp3`,
  fileName: name + '.mp3',
  fileFormat: 'MP3',
  title: name,
  artist: 'Artist',
  album: undefined,
  genre: undefined,
  cover: null,
  container: undefined,
  bitrate: undefined,
  label: undefined,
  duration: '02:30'
})
const targetPath = 'library/CuratedLibrary/Techno/Peak'
const remember = (...ids: string[]) =>
  persistRecentDialogSelectedSongListUUIDs('CuratedLibrary', ids)
const invoke = vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>()
let scope: ReturnType<typeof effectScope>

beforeEach(() => {
  setActivePinia(createPinia())
  scope = effectScope()
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value)
  })
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  invoke.mockReset().mockImplementation(async (channel) => {
    if (channel === 'dirPathExists') return true
    if (channel === 'moveSongsToDir') {
      return {
        screeningUndoToken: 'move-a',
        movedEntries: [{ sourcePath: song('A').filePath, targetPath: 'C:/Peak/A.mp3' }]
      }
    }
    throw new Error('Unexpected IPC ' + channel)
  })
})

afterEach(() => {
  scope.stop()
  emitter.all.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function setup() {
  const runtime = useRuntimeStore()
  runtime.hotkeysScopesHeap = ['windowGlobal']
  runtime.libraryTree.children = [
    {
      uuid: 'filter',
      dirName: 'FilterLibrary',
      type: 'library',
      children: [{ uuid: 'inbox', dirName: 'Inbox', type: 'songList' }]
    },
    {
      uuid: 'curated',
      dirName: 'CuratedLibrary',
      type: 'library',
      children: [
        { uuid: 'old', dirName: 'Older', type: 'songList' },
        {
          uuid: 'folder',
          dirName: 'Techno',
          type: 'dir',
          children: [{ uuid: 'peak', dirName: 'Peak', type: 'songList' }]
        }
      ]
    }
  ]
  remember('peak', 'old')
  const playing = runtime.playingData
  playing.playingSongListUUID = 'inbox'
  playing.playingSongListData = [song('A'), song('B')]
  playing.playingSong = playing.playingSongListData[0]
  runtime.songsArea.songListUUID = 'inbox'
  runtime.songsArea.songInfoArr = playing.playingSongListData
  const dialog = ref(false)
  const library = ref('FilterLibrary')
  const requestLoadSong = vi.fn()
  const hint = vi.fn()
  emitter.on('songsArea/clipboardHint', hint)
  const actions = scope.run(() =>
    usePlayerControlsLogic({
      runtime,
      audioPlayer: shallowRef({
        getCurrentTime: () => 37.125,
        isPlaying: () => runtime.playingData.playing,
        empty: vi.fn(),
        pause: vi.fn()
      } as unknown as WebAudioPlayer),
      bpm: ref(''),
      waveformShow: ref(true),
      selectSongListDialogShow: dialog,
      selectSongListDialogLibraryName: library,
      selectSongListDialogActionMode: ref('move'),
      isInternalSongChange: ref(false),
      requestLoadSong,
      setLoadPlayIntent: vi.fn(),
      ignoreNextEmptyError: ref(false)
    })
  )!
  const quick = createQuickCuratedMove(runtime, actions, () => !dialog.value)
  return { runtime, playing, dialog, library, actions, requestLoadSong, quick, hint }
}

it('普通 E 仍选歌单，Shift+E 核对最近目标后只移动正在播放的一首并切歌', async () => {
  const { runtime, playing, dialog, library, actions, requestLoadSong, quick, hint } = setup()
  actions.moveToLikeLibrary()
  expect(dialog.value).toBe(true)
  expect(library.value).toBe('CuratedLibrary')
  expect(invoke).not.toHaveBeenCalled()
  dialog.value = false
  runtime.songsArea.selectedSongFilePath = [song('B').filePath]
  runtime.setting.autoPlayNextSong = false
  expect(resolveQuickCuratedMove(runtime)?.target?.name).toBe('Peak')
  await Promise.all([quick(), quick()])
  expect(dialog.value).toBe(false)
  expect(invoke.mock.calls).toEqual([
    ['dirPathExists', targetPath, 'peak', 'songList'],
    [
      'moveSongsToDir',
      [song('A').filePath],
      targetPath,
      { returnSummary: true, curatedArtistNames: ['Artist'], captureScreeningUndo: true }
    ]
  ])
  expect(playing.playingSong?.title).toBe('B')
  expect(requestLoadSong).toHaveBeenCalledWith(song('B').filePath)
  expect(actions.screeningUndo.value).toMatchObject({ token: 'move-a', playlistName: 'Peak' })
  expect(hint).not.toHaveBeenCalled()
})

const restoredA = {
  ok: true,
  filePath: song('A').filePath,
  removedPath: 'C:/Peak/A.mp3',
  playlistTrackNumber: 3
}

it.each(['E', 'Shift+E'])(
  '%s 撤销后回到原曲的试听秒数，按原顺序插入，不能重复撤销',
  async (key) => {
    const { runtime, playing, actions, quick, requestLoadSong } = setup()
    playing.playing = true
    playing.playingSong!.playlistTrackNumber = 3
    const restored = vi.fn()
    emitter.on('songsArea/optimistic-restore', restored)
    if (key === 'E') {
      actions.moveToLikeLibrary()
      await actions.handleMoveSong('peak')
    } else await quick()
    expect(invoke).toHaveBeenCalledWith(
      'moveSongsToDir',
      [song('A').filePath],
      targetPath,
      expect.objectContaining({ screeningTrackNumber: 3 })
    )
    expect(playing.playingSong?.title).toBe('B')
    invoke.mockResolvedValueOnce(restoredA)
    await Promise.all([actions.undoScreening(), actions.undoScreening()])
    await actions.undoScreening()
    expect(invoke.mock.calls.filter(([name]) => name === 'screening:undo')).toEqual([
      ['screening:undo', 'move-a']
    ])
    expect(playing.playingSongListData.map((row) => row.title)).toEqual(['A', 'B'])
    expect(playing.playingSong?.title).toBe('A')
    expect(requestLoadSong).toHaveBeenLastCalledWith(song('A').filePath, {
      currentSec: 37.125,
      shouldPlay: true
    })
    expect(restored).toHaveBeenCalledWith({
      listUUID: 'inbox',
      items: [{ index: 2, song: expect.objectContaining({ title: 'A' }) }]
    })
    expect(actions.screeningUndo.value).toBeNull()
    expect(runtime.playingData.playingSongListUUID).toBe('inbox')
  }
)

it('打开 E 的歌单选择后自动切歌，撤销时仍回到打开选择框时的歌和播放位置', async () => {
  const { playing, actions, requestLoadSong } = setup()
  playing.playing = true
  actions.moveToLikeLibrary()
  playing.playingSong = playing.playingSongListData[1]
  playing.playing = false
  await actions.handleMoveSong('peak')
  expect(actions.screeningUndo.value?.token).toBe('move-a')
  expect(playing.playingSong?.title).toBe('B')
  invoke.mockResolvedValueOnce(restoredA)
  await actions.undoScreening()
  expect(playing.playingSong?.title).toBe('A')
  expect(requestLoadSong).toHaveBeenLastCalledWith(song('A').filePath, {
    currentSec: 37.125,
    shouldPlay: true
  })
})

it.each([0, 1])(
  'F 删除最后一首后能从空播放器撤销，保持暂停状态，SET 保护数 %i',
  async (retained) => {
    const { runtime, playing, actions, requestLoadSong } = setup()
    playing.playingSongListData = [song('A')]
    runtime.songsArea.songInfoArr = playing.playingSongListData
    invoke.mockResolvedValueOnce({
      success: 1,
      retained,
      removedPaths: [song('A').filePath],
      screeningUndoToken: 'delete-a'
    })
    await actions.delSong()
    expect(invoke).toHaveBeenCalledWith(
      'delSongsAwaitable',
      expect.objectContaining({ captureScreeningUndo: true })
    )
    expect(playing.playingSong).toBeNull()
    expect(actions.screeningUndo.value).toMatchObject({ token: 'delete-a', retained: !!retained })
    runtime.songsArea.songInfoArr = []
    invoke.mockResolvedValueOnce({
      ...restoredA,
      removedPath: 'C:/Recycle/A.mp3',
      playlistTrackNumber: 1
    })
    await actions.undoScreening()
    expect(playing.playingSongListData.map((row) => row.title)).toEqual(['A'])
    expect(playing.playingSong?.title).toBe('A')
    expect(requestLoadSong).toHaveBeenLastCalledWith(song('A').filePath, {
      currentSec: 37.125,
      shouldPlay: false
    })
  }
)

it('连续筛歌时在第二笔写盘中按撤销，排队一次，只撤销第二笔', async () => {
  const { playing, actions, quick } = setup()
  await quick()
  let finish!: (value: unknown) => void
  invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const deletion = actions.delSong()
  await vi.waitFor(() => expect(actions.screeningUndo.value?.token).toBe(''))
  await actions.undoScreening()
  await actions.undoScreening()
  invoke.mockResolvedValueOnce({
    ok: true,
    filePath: song('B').filePath,
    removedPath: 'C:/Recycle/B.mp3'
  })
  finish({ success: 1, removedPaths: [song('B').filePath], screeningUndoToken: 'delete-b' })
  await deletion
  await vi.waitFor(() => expect(playing.playingSong?.title).toBe('B'))
  expect(invoke.mock.calls.filter(([c]) => c === 'screening:undo')).toEqual([
    ['screening:undo', 'delete-b']
  ])
  expect(actions.screeningUndo.value).toBeNull()
})

it('撤销失败时允许重试，文件已变化时清空记录并维持当前播放', async () => {
  const { playing, actions, quick, hint } = setup()
  await quick()
  invoke
    .mockResolvedValueOnce({ ok: false, reason: 'failed' })
    .mockResolvedValueOnce({ ok: false, reason: 'changed' })
  await actions.undoScreening()
  expect(actions.screeningUndo.value?.token).toBe('move-a')
  await actions.undoScreening()
  expect(actions.screeningUndo.value).toBeNull()
  expect(playing.playingSong?.title).toBe('B')
  expect(hint).toHaveBeenCalledTimes(2)
})

it('撤销前已经切换歌单，能接着按原来的试听队列筛歌', async () => {
  const { runtime, playing, actions, quick } = setup()
  await quick()
  runtime.songsArea.songListUUID = 'other'
  runtime.songsArea.songInfoArr = [song('C')]
  playing.playingSongListUUID = 'other'
  playing.playingSongListData = runtime.songsArea.songInfoArr
  playing.playingSong = song('C')
  invoke.mockResolvedValueOnce(restoredA)
  await actions.undoScreening()
  expect(playing.playingSongListUUID).toBe('inbox')
  expect(playing.playingSongListData.map((row) => row.title)).toEqual(['A', 'B'])
  expect(playing.playingSong?.title).toBe('A')
  expect(runtime.songsArea.songListUUID).toBe('other')
})

it('撤销落盘时切换到别的歌单，完成后不抢走正在播放的歌', async () => {
  const { playing, actions, quick } = setup()
  await quick()
  invoke.mockResolvedValueOnce(restoredA)
  const pending = actions.undoScreening()
  playing.playingSongListUUID = 'other'
  playing.playingSong = song('C')
  await pending
  expect(playing.playingSong?.title).toBe('C')
})

it.each(['missing', 'folder', 'inbox', 'disabled', 'empty'])(
  '目标 %s 时只打开精选歌单选择器',
  async (id) => {
    const { runtime, dialog, library, quick } = setup()
    if (id === 'disabled') runtime.setting.recentDialogSelectedSongListMaxCount = 0
    else if (id === 'empty') remember()
    else remember(id, 'old')
    await quick()
    expect(dialog.value).toBe(true)
    expect(library.value).toBe('CuratedLibrary')
    expect(invoke).not.toHaveBeenCalled()
  }
)

it('在 Shift+E 校验期间按撤销只取消当前收歌，不误撤上一首', async () => {
  const { runtime, playing, actions, quick } = setup()
  await quick()
  runtime.isSwitchingSong = false
  const pending = quick()
  await actions.undoScreening()
  await pending
  expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([
    'dirPathExists',
    'moveSongsToDir',
    'dirPathExists'
  ])
  expect(playing.playingSong?.title).toBe('B')
  expect(actions.screeningUndo.value?.token).toBe('move-a')
})

it('磁盘校验失败时不切歌、不移动', async () => {
  const { dialog, playing, quick } = setup()
  invoke.mockResolvedValueOnce(false)
  await quick()
  expect(dialog.value).toBe(true)
  expect(invoke).toHaveBeenCalledOnce()
  expect(playing.playingSong?.title).toBe('A')
})

it('Windows 核对目标时同一文件路径的大小写和分隔符变化不算切歌', async () => {
  vi.stubGlobal('navigator', { platform: 'Win32' })
  const { playing, quick } = setup()
  const pending = quick()
  playing.playingSong!.filePath = 'c:\\music\\inbox\\A.mp3'
  await pending
  expect(playing.playingSong?.title).toBe('B')
  expect(invoke).toHaveBeenCalledWith(
    'moveSongsToDir',
    ['c:\\music\\inbox\\A.mp3'],
    targetPath,
    expect.anything()
  )
})

it('切歌或目标变化时不能把下一首移走或静默换目标', async () => {
  const { dialog, playing, quick } = setup()
  const first = quick()
  playing.playingSong = playing.playingSongListData[1]
  await first
  expect(dialog.value).toBe(false)
  const second = quick()
  remember('old')
  await second
  expect(dialog.value).toBe(true)
  expect(invoke.mock.calls.map(([channel]) => channel)).toEqual(['dirPathExists', 'dirPathExists'])
})

it('智能歌单核对实际来源，精选库和仅可复制的曲目不触发移动', async () => {
  const { runtime, dialog, playing, quick } = setup()
  playing.playingSongListUUID = 'saved-filter:test'
  playing.playingSong!.savedFilterSourceUuid = 'inbox'
  expect(resolveQuickCuratedMove(runtime)?.target?.uuid).toBe('peak')
  playing.playingSong!.savedFilterSourceUuid = 'old'
  await quick()
  playing.playingSong!.savedFilterSourceUuid = 'inbox'
  playing.playingSong!.setItemId = 'set-item'
  await quick()
  expect(dialog.value).toBe(false)
  expect(invoke).not.toHaveBeenCalled()
})

it('移动未完成时恢复原曲和队列，不显示成功提示', async () => {
  const { playing, quick, hint } = setup()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  invoke.mockResolvedValueOnce(true).mockResolvedValueOnce({ movedEntries: [], failed: 1 })
  await quick()
  expect(playing.playingSong?.title).toBe('A')
  expect(playing.playingSongListData.map((row) => row.title)).toEqual(['A', 'B'])
  expect(hint.mock.calls).toEqual([[{ message: 'tracks.transferFailed A.mp3' }]])
})
