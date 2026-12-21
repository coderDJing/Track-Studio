import { effectScope, ref } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { removeExternalPlaylistSongs } from '@renderer/utils/externalPlaylist'
import { buildLiteSongInfo } from '../../../../main/services/songInfoLite'
import type { ISongInfo } from 'src/types/globals'
import { createHorizontalBrowseDeckAssigner } from './horizontalBrowseDeckAssignment'
import { loadRekordboxPlaybackRuntime } from '@renderer/utils/loadRekordboxPlaybackRuntime'
import { useHorizontalBrowseDeckAssignment } from './useHorizontalBrowseDeckAssignment'
import { useHorizontalBrowseDeckSongs } from './useHorizontalBrowseDeckSongs'

vi.mock('./horizontalBrowseExternalDjAnalysis', () => ({
  queueHorizontalBrowseDeckAnalysis: vi.fn()
}))
vi.mock('@renderer/utils/loadRekordboxPlaybackRuntime', () => ({
  loadRekordboxPlaybackRuntime: vi.fn()
}))
const { mapSongs } = vi.hoisted(() => ({ mapSongs: vi.fn() }))
beforeEach(() => {
  setActivePinia(createPinia())
})
vi.mock('@renderer/utils/neteaseLocalFiles', () => ({
  mapNeteaseSongsToLocalFiles: mapSongs,
  hydrateNeteaseSongAnalysis: vi.fn()
}))

it('reopens the same song from its cue and ignores an older mapped song in edit mode', async () => {
  const settings = useRuntimeStore().setting
  settings.enablePlaybackRange = true
  settings.startPlayPercent = 40
  const old = buildLiteSongInfo('old.wav')
  const current = buildLiteSongInfo('current.wav')
  const assignSongToDeckBase = vi.fn(async () => {})
  const pauseDeck = vi.fn(async () => {})
  const suppressEditPause = vi.fn()
  const updateSource = vi.fn()
  const scope = effectScope()
  const { assignSongToDeck: assign } = scope.run(() =>
    useHorizontalBrowseDeckAssignment({
      isEditMode: ref(true),
      confirmSongReplacement: () => true,
      resolveDeckSong: () => current,
      resolveDeckPlaying: () => true,
      pauseDeck,
      suppressEditPause,
      updateSource,
      assignSongToDeckBase
    })
  )!
  let finish!: (songs: (typeof old)[]) => void
  mapSongs
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    .mockResolvedValueOnce([current])
  try {
    const pending = assign('top', old)
    await assign('top', current, { sourceSongListUUID: 'audition' }, { autoplay: true })
    finish([old])
    await pending
    expect(assignSongToDeckBase).toHaveBeenCalledExactlyOnceWith('top', current, { autoplay: true })
    expect(pauseDeck).toHaveBeenCalledExactlyOnceWith('top')
    expect(suppressEditPause).toHaveBeenCalledOnce()
    expect(updateSource).toHaveBeenCalledExactlyOnceWith('top', { sourceSongListUUID: 'audition' })
  } finally {
    scope.stop()
  }
})

it('guards user loads on the edited deck and ignores a delayed approval after a newer load', async () => {
  const scope = effectScope()
  let decide!: (allow: boolean) => void
  const guard = vi
    .fn<() => Promise<boolean> | boolean>()
    .mockReturnValueOnce(false)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          decide = resolve
        })
    )
  const assign = vi.fn(async () => {})
  const updateSource = vi.fn()
  const current = buildLiteSongInfo('editing.wav')
  const other = buildLiteSongInfo('audition.wav')
  mapSongs.mockImplementation(async (songs) => songs)
  try {
    const { requestSongForDeck, assignSongToDeck } = scope.run(() =>
      useHorizontalBrowseDeckAssignment({
        isEditMode: ref(true),
        confirmSongReplacement: guard,
        resolveDeckSong: () => current,
        resolveDeckPlaying: () => false,
        pauseDeck: vi.fn(),
        suppressEditPause: vi.fn(),
        updateSource,
        assignSongToDeckBase: assign
      })
    )!
    await requestSongForDeck('top', other)
    expect(updateSource).not.toHaveBeenCalled()
    const pending = requestSongForDeck('top', other)
    await vi.waitFor(() => expect(guard).toHaveBeenCalledTimes(2))
    await assignSongToDeck('top', current)
    decide(true)
    await pending
    expect(assign).toHaveBeenCalledExactlyOnceWith('top', current, undefined)
    await requestSongForDeck('bottom', other)
    expect(assign).toHaveBeenLastCalledWith('bottom', other, undefined)
    expect(guard).toHaveBeenCalledTimes(2)
  } finally {
    scope.stop()
  }
})

it('preserves a cleared rating and new color when deck metadata finishes loading', async () => {
  const song: ISongInfo = {
    ...buildLiteSongInfo('usb.wav'),
    externalSourceKind: 'usb',
    rating: 4,
    colorId: 2,
    colorName: 'Warm Up'
  }
  vi.mocked(loadRekordboxPlaybackRuntime).mockResolvedValueOnce({ ...song, bpm: 128 })
  const decks = useHorizontalBrowseDeckSongs()
  const { assignSongToDeck } = createHorizontalBrowseDeckAssigner({
    ...decks,
    touchDeckInteraction: vi.fn(),
    resolveDeckPlaying: () => false,
    resolveDeckCurrentSeconds: () => 0,
    shouldDeferDeckSongPriorityAnalysis: () => true,
    syncDeckDefaultCue: vi.fn(),
    primeDeckRenderCurrentSeconds: vi.fn(),
    setDeckBeatGridToNative: vi.fn(),
    commitDeckStateToNative: vi.fn()
  })
  const pending = assignSongToDeck('top', song)
  decks.topDeckSong.value = { ...song, rating: undefined, colorId: 3, colorName: undefined }
  await pending
  expect(decks.topDeckSong.value?.bpm).toBe(128)
  expect(decks.topDeckSong.value?.rating).toBeUndefined()
  expect(decks.topDeckSong.value?.colorId).toBe(3)
  expect(decks.topDeckSong.value?.colorName).toBeUndefined()
})

it('rejects late metadata from an earlier load of the same audio path', async () => {
  const song: ISongInfo = { ...buildLiteSongInfo('usb.wav'), externalSourceKind: 'usb' }
  let loaded: ISongInfo | null = null
  let finish!: (result: ISongInfo) => void
  vi.mocked(loadRekordboxPlaybackRuntime)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    .mockResolvedValueOnce({ ...song, title: 'new metadata' })
  const { assignSongToDeck } = createHorizontalBrowseDeckAssigner({
    touchDeckInteraction: vi.fn(),
    setDeckSong: (_deck, value) => {
      loaded = value
    },
    resolveDeckSong: () => loaded,
    resolveDeckPlaying: () => false,
    resolveDeckCurrentSeconds: () => 0,
    shouldDeferDeckSongPriorityAnalysis: () => true,
    syncDeckDefaultCue: vi.fn(),
    primeDeckRenderCurrentSeconds: vi.fn(),
    setDeckBeatGridToNative: vi.fn(),
    commitDeckStateToNative: vi.fn()
  })
  const old = assignSongToDeck('top', song)
  await assignSongToDeck('top', song)
  finish({ ...song, title: 'old metadata' })
  await old
  expect(loaded).toMatchObject({ title: 'new metadata' })
})

it.each([
  ['clear', []],
  ['move', [{ slot: 0, sec: 32 }]],
  ['absent', null]
] as const)(
  'loads a synchronized %s into the deck instead of reviving a stale row',
  async (_name, pads) => {
    const song = { ...buildLiteSongInfo('deck.wav'), hotCues: [{ slot: 0, sec: 16 }] }
    const existingWindow = globalThis.window
    vi.stubGlobal('window', {
      ...existingWindow,
      electron: {
        ipcRenderer: {
          invoke: async (channel: string) => (channel === 'song:get-hot-cues' ? pads : null)
        }
      }
    })
    let loaded: ISongInfo | null = null
    try {
      const deck = createHorizontalBrowseDeckAssigner({
        touchDeckInteraction: vi.fn(),
        setDeckSong: (_key, value) => {
          loaded = value
        },
        resolveDeckSong: () => loaded,
        resolveDeckPlaying: () => false,
        resolveDeckCurrentSeconds: () => 0,
        shouldDeferDeckSongPriorityAnalysis: () => true,
        syncDeckDefaultCue: vi.fn(),
        primeDeckRenderCurrentSeconds: vi.fn(),
        setDeckBeatGridToNative: vi.fn(),
        commitDeckStateToNative: vi.fn()
      })
      await deck.assignSongToDeck('top', song)
      expect((loaded as ISongInfo | null)?.hotCues?.map((c) => c.sec)).toEqual(
        (pads ?? song.hotCues).map((c) => c.sec)
      )
    } finally {
      vi.unstubAllGlobals()
    }
  }
)

it.each(['target', 'next'] as const)(
  'honors removal of the %s track during edit confirmation',
  async (removed) => {
    const runtime = useRuntimeStore()
    const songs = ['a.wav', 'b.wav', 'c.wav'].map(buildLiteSongInfo)
    runtime.externalPlaylist.songs = songs
    const queue = [songs[1], songs[0]]
    runtime.horizontalBrowseDecks.topSongListUUID = EXTERNAL_PLAYLIST_UUID
    runtime.horizontalBrowseDecks.topSongListData = queue
    runtime.playingData.playingSongListUUID = 'other-deck'
    let decide!: (allow: boolean) => void
    const confirm = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          decide = resolve
        })
    )
    const source = vi.fn()
    const assign = vi.fn(async () => {})
    mapSongs.mockImplementation(async (items) => items)
    const scope = effectScope()
    try {
      const controller = scope.run(() =>
        useHorizontalBrowseDeckAssignment({
          isEditMode: ref(true),
          confirmSongReplacement: confirm,
          resolveDeckSong: () => songs[2],
          resolveDeckPlaying: () => false,
          suppressEditPause: vi.fn(),
          pauseDeck: vi.fn(),
          updateSource: source,
          assignSongToDeckBase: assign
        })
      )!
      const load = controller.requestSongForDeck(
        'top',
        songs[1],
        removed === 'target'
          ? { sourceSongListUUID: EXTERNAL_PLAYLIST_UUID, sourceSongListData: queue }
          : undefined
      )
      await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce())
      removeExternalPlaylistSongs([songs[removed === 'target' ? 1 : 0].filePath])
      decide(true)
      await load
      if (removed === 'target') {
        expect(assign).not.toHaveBeenCalled()
        expect(source).not.toHaveBeenCalled()
      } else {
        expect(source).toHaveBeenCalledExactlyOnceWith('top', {
          sourceSongListUUID: EXTERNAL_PLAYLIST_UUID,
          sourceSongListData: [songs[1]]
        })
        expect(assign).toHaveBeenCalledExactlyOnceWith('top', songs[1], undefined)
      }
    } finally {
      scope.stop()
    }
  }
)
