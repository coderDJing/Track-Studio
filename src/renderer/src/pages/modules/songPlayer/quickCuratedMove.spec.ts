// Run: pnpm exec vitest run src/renderer/src/pages/modules/songPlayer/quickCuratedMove.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { persistRecentDialogSelectedSongListUUIDs } from '@renderer/components/selectSongListDialogNav'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import type { ISongInfo } from 'src/types/globals'
import { createQuickCuratedMove, resolveQuickCuratedMove } from './quickCuratedMove'
import { usePlayerControlsLogic } from './usePlayerControlsLogic'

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
      return { movedEntries: [{ sourcePath: song('A').filePath, targetPath: 'C:/Peak/A.mp3' }] }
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
      audioPlayer: ref(null),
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
      { returnSummary: true, curatedArtistNames: ['Artist'] }
    ]
  ])
  expect(playing.playingSong?.title).toBe('B')
  expect(requestLoadSong).toHaveBeenCalledWith(song('B').filePath)
  expect(hint).toHaveBeenCalledWith({ message: 'tracks.movedToPlaylist Peak' })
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
