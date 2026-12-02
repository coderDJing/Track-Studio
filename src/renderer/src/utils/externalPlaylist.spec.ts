import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ISongInfo } from '../../../types/globals'
import { beginSongListSelection } from './songListPlaybackSelection'
import { clonePlaybackHandoffSongList } from './mainWindowPlaybackHandoff'
import { createAuditionViewQueue } from './playbackQueueSnapshot'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { buildLiteSongInfo } from '../../../main/services/songInfoLite'
import {
  appendExternalPlaylistFromPaths,
  captureExternalPlaybackQueue,
  externalScanStatus,
  removeExternalPlaylistSongs,
  registerExternalOpenEditGuard,
  replaceExternalPlaylistFromPaths,
  handleExternalOpenPlay
} from './externalPlaylist'

const { getStore, invoke, emit } = vi.hoisted(() => ({
  getStore: vi.fn(),
  invoke: vi.fn(),
  emit: vi.fn()
}))
vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: getStore }))
vi.mock('@renderer/utils/mitt', () => ({ default: { emit } }))

const initial = buildLiteSongInfo('current.mp3')
const fixture = () => ({
  libraryAreaSelected: 'ExternalPlaylist',
  externalPlaylist: { songs: [initial] },
  songsArea: { songListUUID: EXTERNAL_PLAYLIST_UUID, selectedSongFilePath: [initial.filePath] },
  playingData: {
    playingSong: initial,
    playingSongListUUID: EXTERNAL_PLAYLIST_UUID,
    playingSongListData: [initial]
  }
})
let runtime: ReturnType<typeof fixture>
beforeEach(() => {
  runtime = fixture()
  getStore.mockReturnValue(runtime)
  invoke.mockReset()
  emit.mockClear()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
})
afterEach(() => vi.unstubAllGlobals())

it('keeps only the latest system open when an earlier scan finishes last', async () => {
  let finish!: (result: { scanData: ISongInfo[] }) => void
  invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const older = replaceExternalPlaylistFromPaths(['a.mp3'])
  const b = buildLiteSongInfo('b.mp3')
  invoke.mockResolvedValueOnce({ scanData: [b] })
  const latest = await replaceExternalPlaylistFromPaths([b.filePath])
  handleExternalOpenPlay({ songs: latest })
  finish({ scanData: [buildLiteSongInfo('a.mp3')] })
  expect(await older).toEqual([])
  expect(runtime.externalPlaylist.songs).toEqual([b])
  expect(runtime.playingData.playingSongListData).toEqual([b])
  expect(emit).not.toHaveBeenCalledWith('player/replay-current-song')
})

it.each(['empty', 'error'])(
  'preserves the active queue, song and selection on %s scan',
  async (mode) => {
    if (mode === 'empty') invoke.mockResolvedValueOnce({ scanData: [] })
    else invoke.mockRejectedValueOnce(new Error('unavailable'))
    const { songs } = runtime.externalPlaylist
    expect(await replaceExternalPlaylistFromPaths(['missing.mp3'])).toEqual([])
    expect(runtime).toEqual(fixture())
    expect(runtime.externalPlaylist.songs).toBe(songs)
    expect(emit).not.toHaveBeenCalled()
  }
)

it('replays the loaded song through the normal player when reopened from the OS', async () => {
  invoke.mockResolvedValueOnce({ scanData: [{ ...initial }] })
  handleExternalOpenPlay({ songs: await replaceExternalPlaylistFromPaths([initial.filePath]) })
  expect(emit).toHaveBeenCalledWith('player/replay-current-song')
})

it('clears the scan indicator when opening the first playable song throws', async () => {
  invoke.mockResolvedValueOnce({ scanData: [initial] })
  const open = replaceExternalPlaylistFromPaths([initial.filePath], () => {
    throw new Error('player unavailable')
  })
  await expect(open).rejects.toThrow('player unavailable')
  expect(externalScanStatus.value).toBeNull()
})

it('preserves the newer scan indicator when an older edit guard rejects', async () => {
  let rejectGuard!: (error: Error) => void
  const guard = vi.fn(
    () =>
      new Promise<boolean>((_, reject) => {
        rejectGuard = reject
      })
  )
  const unregister = registerExternalOpenEditGuard(guard)
  try {
    invoke.mockResolvedValueOnce({ scanData: [initial] })
    const older = replaceExternalPlaylistFromPaths([initial.filePath])
    await vi.waitFor(() => expect(guard).toHaveBeenCalledOnce())
    let finishScan!: (value: { scanData: ISongInfo[] }) => void
    invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishScan = resolve
        })
    )
    const newer = replaceExternalPlaylistFromPaths(['new.wav'])
    rejectGuard(new Error('editor unavailable'))
    await expect(older).rejects.toThrow('editor unavailable')
    expect(externalScanStatus.value?.pending).toBe(true)
    finishScan({ scanData: [] })
    await newer
    expect(externalScanStatus.value).toMatchObject({ pending: false, failed: ['new.wav'] })
  } finally {
    unregister()
  }
})

it('reloads the same file with its new source and supersedes pending browser clicks', () => {
  const pending = beginSongListSelection('browser')
  runtime.playingData.playingSongListUUID = 'desktop:collection:1'
  handleExternalOpenPlay({ songs: [initial], startIndex: NaN })
  expect(emit).toHaveBeenCalledWith('player/replay-current-song', 'reload-source')
  expect(runtime.playingData.playingSongListUUID).toBe(EXTERNAL_PLAYLIST_UUID)
  expect(runtime.playingData.playingSong).toEqual(initial)
  expect(pending.isCurrent()).toBe(false)
})

it('keeps simultaneous deck selections independent and supersedes older clicks on the same deck', () => {
  const top = beginSongListSelection('horizontal')
  const bottom = beginSongListSelection('horizontal', true)
  expect(top.isCurrent()).toBe(true)
  const next = beginSongListSelection('horizontal')
  expect(top.isCurrent()).toBe(false)
  expect(bottom.isCurrent()).toBe(true)
  expect(next.isCurrent()).toBe(true)
})

it('plays the first readable file while the tail scans and reports exactly the skipped paths', async () => {
  const b = buildLiteSongInfo('b.mp3')
  const c = buildLiteSongInfo('c.mp3')
  const d = buildLiteSongInfo('d.mp3')
  let resolve!: (result: { scanData: ISongInfo[] }) => void
  const promise = new Promise<{ scanData: ISongInfo[] }>((finish) => {
    resolve = finish
  })
  invoke
    .mockResolvedValueOnce({ scanData: [] })
    .mockResolvedValueOnce({ scanData: [c, b] })
    .mockReturnValueOnce(promise)
  const first = vi.fn((songs: ISongInfo[]) => handleExternalOpenPlay({ songs }))
  const work = replaceExternalPlaylistFromPaths(
    ['missing.mp3', b.filePath, c.filePath, d.filePath, 'gone.mp3'],
    first
  )
  await vi.waitFor(() => expect(first).toHaveBeenCalledOnce())
  expect(runtime.playingData.playingSong).toEqual(b)
  const selected = [b.filePath]
  runtime.songsArea.selectedSongFilePath = selected
  runtime.libraryAreaSelected = 'CuratedLibrary'
  runtime.songsArea.songListUUID = 'local'
  resolve({ scanData: [d] })
  expect(await work).toEqual([b, c, d])
  expect(runtime.playingData.playingSongListData).toEqual([b, c, d])
  expect(runtime.songsArea.selectedSongFilePath).toBe(selected)
  expect(runtime.libraryAreaSelected).toBe('CuratedLibrary')
  expect(externalScanStatus.value?.failed).toEqual(['missing.mp3', 'gone.mp3'])
})

it('drops duplicates without scanning or refreshing and ignores a drop overtaken by a system open', async () => {
  const rows = runtime.externalPlaylist.songs
  await appendExternalPlaylistFromPaths([initial.filePath])
  expect(runtime.externalPlaylist.songs).toBe(rows)
  expect(invoke).not.toHaveBeenCalled()
  expect(emit).not.toHaveBeenCalled()
  let resolve!: (result: { scanData: ISongInfo[] }) => void
  const promise = new Promise<{ scanData: ISongInfo[] }>((finish) => {
    resolve = finish
  })
  invoke.mockReturnValueOnce(promise)
  const drop = appendExternalPlaylistFromPaths(['old.mp3'])
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce())
  const next = buildLiteSongInfo('new.mp3')
  invoke.mockResolvedValueOnce({ scanData: [next] })
  await replaceExternalPlaylistFromPaths(['new.mp3'])
  resolve({ scanData: [buildLiteSongInfo('old.mp3')] })
  expect(await drop).toEqual([])
  expect(runtime.externalPlaylist.songs).toEqual([next])
})

it('batches missing files at the front without losing the first playable song or failure order', async () => {
  const missing = Array.from({ length: 127 }, (_, index) => 'missing-' + index + '.wav')
  const first = buildLiteSongInfo('play.wav')
  const last = buildLiteSongInfo('last.wav')
  invoke.mockImplementation(async (_channel, paths: string[]) => ({
    scanData: [last, first].filter((song) => paths.includes(song.filePath))
  }))
  const play = vi.fn()
  const result = await replaceExternalPlaylistFromPaths(
    [...missing, first.filePath, last.filePath],
    play
  )
  expect(invoke.mock.calls.length).toBeLessThanOrEqual(9)
  expect(invoke.mock.calls[0][1]).toEqual([missing[0]])
  expect(play).toHaveBeenCalledTimes(1)
  expect(play.mock.calls[0][0][0]).toBe(first)
  expect(result).toEqual([first, last])
  expect(externalScanStatus.value?.failed).toEqual(missing)
})

it('remembers a filter matching every row and follows appends again after an unfiltered selection', async () => {
  const rows = runtime.externalPlaylist.songs
  runtime.playingData.playingSongListData = createAuditionViewQueue(rows, true)
  const next = buildLiteSongInfo('next.wav')
  invoke.mockResolvedValueOnce({ scanData: [next] })
  await appendExternalPlaylistFromPaths([next.filePath])
  expect(runtime.playingData.playingSongListData).toEqual([initial])
  removeExternalPlaylistSongs([next.filePath])
  runtime.playingData.playingSongListData = createAuditionViewQueue(rows, false)
  invoke.mockResolvedValueOnce({ scanData: [next] })
  await appendExternalPlaylistFromPaths([next.filePath])
  expect(runtime.playingData.playingSongListData).toEqual([initial, next])
})

it('keeps a filtered queue after removing the last hidden row and appending more files', async () => {
  const hidden = buildLiteSongInfo('hidden.wav')
  runtime.externalPlaylist.songs = [initial, hidden]
  const queue = [initial]
  runtime.playingData.playingSongListData = queue
  const pendingDeck = captureExternalPlaybackQueue([...queue])
  removeExternalPlaylistSongs([hidden.filePath])
  const deckQueue = clonePlaybackHandoffSongList(pendingDeck())
  const decks = { topSongListUUID: EXTERNAL_PLAYLIST_UUID, topSongListData: deckQueue }
  Object.assign(runtime, { horizontalBrowseDecks: decks })
  const next = buildLiteSongInfo('next.wav')
  invoke.mockResolvedValueOnce({ scanData: [next] })
  await appendExternalPlaylistFromPaths([next.filePath])
  expect(runtime.externalPlaylist.songs).toEqual([initial, next])
  expect(runtime.playingData.playingSongListData).toBe(queue)
  expect(decks.topSongListData).toBe(deckQueue)
})

it('removing a queued track advances once and never sends a disk deletion', () => {
  const next = buildLiteSongInfo('next.mp3')
  runtime.externalPlaylist.songs.push(next)
  runtime.playingData.playingSongListData.push(next)
  removeExternalPlaylistSongs([initial.filePath])
  expect(runtime.externalPlaylist.songs).toEqual([next])
  expect(runtime.playingData.playingSong).toBe(next)
  removeExternalPlaylistSongs([next.filePath])
  expect(runtime.externalPlaylist.songs).toEqual([])
  expect(runtime.playingData.playingSong).toBeNull()
  expect(emit.mock.calls.map((call) => call[0])).toEqual([
    'external-playlist/refresh',
    'external-playlist/refresh'
  ])
  expect(invoke).not.toHaveBeenCalled()
})

it('preserves the current queue, selection and player when an editor refuses the open', async () => {
  const guard = vi.fn(() => false)
  const unregister = registerExternalOpenEditGuard(guard)
  const play = vi.fn()
  try {
    invoke.mockResolvedValueOnce({ scanData: [] })
    await replaceExternalPlaylistFromPaths(['missing.mp3'], play)
    expect(guard).not.toHaveBeenCalled()
    const next = buildLiteSongInfo('next.mp3')
    invoke.mockResolvedValueOnce({ scanData: [next] })
    expect(await replaceExternalPlaylistFromPaths([next.filePath], play)).toEqual([])
    expect(guard).toHaveBeenCalledOnce()
    expect(externalScanStatus.value).toBeNull()
    expect(runtime).toEqual(fixture())
    expect(play).not.toHaveBeenCalled()
  } finally {
    unregister()
  }
})

it('applies only the latest playable request after the editor permits switching', async () => {
  let allow!: (ok: boolean) => void
  const decision = new Promise<boolean>((resolve) => {
    allow = resolve
  })
  const guard = vi.fn(() => decision)
  const unregister = registerExternalOpenEditGuard(guard)
  try {
    const play = vi.fn()
    const next = buildLiteSongInfo('next.mp3')
    invoke
      .mockResolvedValueOnce({ scanData: [initial] })
      .mockResolvedValueOnce({ scanData: [next] })
    const older = replaceExternalPlaylistFromPaths([initial.filePath], play)
    await vi.waitFor(() => expect(guard).toHaveBeenCalledTimes(1))
    const newer = replaceExternalPlaylistFromPaths([next.filePath], play)
    await vi.waitFor(() => expect(guard).toHaveBeenCalledTimes(2))
    allow(true)
    expect(await older).toEqual([])
    expect(await newer).toEqual([next])
    expect(play).toHaveBeenCalledExactlyOnceWith([next])
  } finally {
    unregister()
  }
})

it('preserves the other deck queue when its playing song belongs to the previous audition', async () => {
  const oldQueue = [initial, buildLiteSongInfo('old-next.mp3')]
  const newQueue = [buildLiteSongInfo('new.mp3'), buildLiteSongInfo('new-next.mp3')]
  const decks = {
    bottomSong: initial,
    bottomSongListUUID: EXTERNAL_PLAYLIST_UUID,
    bottomSongListData: oldQueue,
    topSong: initial,
    topSongListUUID: EXTERNAL_PLAYLIST_UUID,
    topSongListData: oldQueue
  }
  Object.assign(runtime, { horizontalBrowseDecks: decks })
  invoke
    .mockResolvedValueOnce({ scanData: [newQueue[0]] })
    .mockResolvedValueOnce({ scanData: [newQueue[1]] })
  await replaceExternalPlaylistFromPaths(
    newQueue.map((song) => song.filePath),
    (songs) => {
      decks.topSong = songs[0]
      decks.topSongListData = songs
    }
  )
  expect(decks.topSongListData).toEqual(newQueue)
  expect(decks.bottomSongListData).toBe(oldQueue)
  expect(removeExternalPlaylistSongs([oldQueue[1].filePath])).toBe(true)
  expect(decks.bottomSongListData).toEqual([initial])
  expect(runtime.externalPlaylist.songs).toEqual(newQueue)
})

it('keeps scanning the remaining files after the only loaded row is removed', async () => {
  const tail = buildLiteSongInfo('tail.mp3')
  let finish!: (result: { scanData: ISongInfo[] }) => void
  invoke.mockResolvedValueOnce({ scanData: [initial] }).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const work = replaceExternalPlaylistFromPaths([initial.filePath, tail.filePath], (songs) =>
    handleExternalOpenPlay({ songs })
  )
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2))
  removeExternalPlaylistSongs([initial.filePath])
  expect(externalScanStatus.value?.pending).toBe(true)
  finish({ scanData: [tail] })
  await work
  expect(runtime.externalPlaylist.songs).toEqual([tail])
  expect(runtime.playingData.playingSongListData).toEqual([tail])
  expect(externalScanStatus.value).toBeNull()
})

it('keeps explicit audition order and filters while a complete queue follows only its own scan', async () => {
  const b = buildLiteSongInfo('b.mp3')
  const c = buildLiteSongInfo('c.mp3')
  runtime.externalPlaylist.songs = [initial, b]
  const handoff = { songListUUID: EXTERNAL_PLAYLIST_UUID, songListData: [initial, b] }
  Object.assign(runtime, { mainWindowPlaybackHandoff: handoff })
  const full = captureExternalPlaybackQueue([initial, b])
  const sorted = captureExternalPlaybackQueue([b, initial])
  const filtered = captureExternalPlaybackQueue([initial])
  invoke.mockResolvedValueOnce({ scanData: [c] })
  await appendExternalPlaylistFromPaths([c.filePath])
  expect(full()).toEqual([initial, b, c])
  expect(handoff.songListData).toEqual([initial, b, c])
  expect(sorted()).toEqual([b, initial])
  expect(filtered()).toEqual([initial])
  invoke.mockResolvedValueOnce({ scanData: [b] })
  await replaceExternalPlaylistFromPaths([b.filePath])
  expect(full()).toEqual([initial, b])
})

it.each(['filtered', 'reordered'] as const)(
  'keeps the %s browser queue when more files arrive',
  async (mode) => {
    const b = buildLiteSongInfo('b.mp3')
    const c = buildLiteSongInfo('c.mp3')
    runtime.externalPlaylist.songs = [initial, b]
    const queue = mode === 'filtered' ? [initial] : [b, initial]
    runtime.playingData.playingSongListData = queue
    invoke.mockResolvedValueOnce({ scanData: [c] })
    await appendExternalPlaylistFromPaths([c.filePath])
    expect(runtime.externalPlaylist.songs).toEqual([initial, b, c])
    expect(runtime.playingData.playingSongListData).toBe(queue)
  }
)

it('keeps an earlier deck audition when the new audition begins with the same file', async () => {
  const previous = [initial]
  const snapshot = clonePlaybackHandoffSongList(previous)
  const decks = {
    bottomSong: initial,
    bottomSongListUUID: EXTERNAL_PLAYLIST_UUID,
    bottomSongListData: previous
  }
  Object.assign(runtime, { horizontalBrowseDecks: decks })
  const b = buildLiteSongInfo('b.mp3')
  invoke.mockResolvedValueOnce({ scanData: [initial] }).mockResolvedValueOnce({ scanData: [b] })
  await replaceExternalPlaylistFromPaths([initial.filePath, b.filePath], (songs) =>
    handleExternalOpenPlay({ songs })
  )
  expect(runtime.playingData.playingSongListData).toEqual([initial, b])
  expect(decks.bottomSongListData).toBe(previous)
  const handoff = { song: initial, songListUUID: EXTERNAL_PLAYLIST_UUID, songListData: snapshot }
  Object.assign(runtime, { mainWindowPlaybackHandoff: handoff })
  removeExternalPlaylistSongs([b.filePath])
  const tail = buildLiteSongInfo('tail.mp3')
  invoke.mockResolvedValueOnce({ scanData: [tail] })
  await appendExternalPlaylistFromPaths([tail.filePath])
  expect(handoff.songListData).toBe(snapshot)
  expect(runtime.playingData.playingSongListData).toEqual([initial, tail])
})

it('removes a track from a pending mode switch without refreshing an unrelated audition', () => {
  const b = buildLiteSongInfo('b.mp3')
  const c = buildLiteSongInfo('c.mp3')
  const handoff = {
    song: b,
    songListUUID: EXTERNAL_PLAYLIST_UUID,
    songListData: [c, b],
    currentSec: 17
  }
  Object.assign(runtime, { mainWindowPlaybackHandoff: handoff })
  const audition = runtime.externalPlaylist.songs
  const browser = runtime.playingData.playingSongListData
  expect(removeExternalPlaylistSongs([c.filePath])).toBe(true)
  expect(handoff.songListData).toEqual([b])
  expect(handoff.currentSec).toBe(17)
  expect(removeExternalPlaylistSongs([b.filePath])).toBe(true)
  expect(runtime).toHaveProperty('mainWindowPlaybackHandoff', null)
  expect(runtime.externalPlaylist.songs).toBe(audition)
  expect(runtime.playingData.playingSongListData).toBe(browser)
})
