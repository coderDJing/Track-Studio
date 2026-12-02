import { createPinia, setActivePinia } from 'pinia'
import { nextTick, ref } from 'vue'
import { externalScanStatus } from '@renderer/utils/externalPlaylist'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { formatPlayerTime } from '@shared/playerTime'
import { afterEach, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { ISongInfo } from 'src/types/globals'
import { usePlayerQueueNavigation } from './usePlayerQueueNavigation'
import { qqLastView } from '@renderer/utils/qqMusic'
import {
  clearQqAccountPlaybackQueues,
  removeFromQqPlaybackQueues
} from '@renderer/utils/qqMusicQueue'
import { editQqPlaylist, deleteQqLocalTracks } from '@renderer/utils/qqMusicCatalogView'

afterEach(() => vi.unstubAllGlobals())

function qqQueue(id = 'liked') {
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map(
    (mid) =>
      ({
        qqMusicOrigin: { id, mid, title: mid },
        filePath: id === 'downloaded' ? mid + '.mp3' : 'qqmusic-track:' + id + '/' + mid
      }) as ISongInfo
  )
  const data = runtime.playingData
  data.playingSongListUUID = 'qqmusic:pl:' + id
  data.playingSongListData = rows
  data.playingSong = rows[2]
  const decks = runtime.horizontalBrowseDecks
  decks.topSongListUUID = data.playingSongListUUID
  decks.topSongListData = rows
  decks.topSong = rows[2]
  decks.bottomSongListUUID = 'qqmusic:pl:other'
  decks.bottomSongListData = rows
  const invoke = vi.fn()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  return { runtime, data, decks, invoke, rows }
}

it.each(['previousSong', 'nextSong'] as const)(
  'keeps navigation working after unliking the playing track (%s)',
  async (step) => {
    const { runtime, data, decks, invoke, rows } = qqQueue()
    await editQqPlaylist('liked', ['c', 'd'])
    await editQqPlaylist('liked', ['a'])
    expect(data.playingSongListData).toEqual([rows[1], rows[4], rows[5]])
    expect(data.playingSong).toEqual(rows[2])
    expect(decks.topSongListData).toEqual(data.playingSongListData)
    expect(decks.topSong).toEqual(rows[2])
    expect(decks.bottomSongListData).toEqual(rows)
    const queue = data.playingSongListData
    removeFromQqPlaybackQueues('liked', ['a'])
    expect(data.playingSongListData).toBe(queue)
    const nav = usePlayerQueueNavigation({
      runtime,
      audioPlayer: ref(null),
      isInternalSongChange: ref(false),
      requestLoadSong: vi.fn()
    })
    const expected = step === 'nextSong' ? 'e' : 'b'
    invoke.mockResolvedValueOnce({ url: 'frkb-preview://qqmusic/ready' })
    await nav[step]()
    expect(data.playingSong?.qqMusicOrigin?.mid).toBe(expected)
  }
)

it('keeps failed entries in the queue after a partial cloud or local removal', async () => {
  const { data, invoke, rows } = qqQueue()
  invoke.mockResolvedValueOnce({ removedMids: ['b'], error: 'offline' })
  await expect(editQqPlaylist('liked', ['b', 'e'])).rejects.toThrow('offline')
  expect(data.playingSongListData).toEqual(rows.filter((row) => row !== rows[1]))
  const local = qqQueue('downloaded')
  local.invoke.mockResolvedValueOnce({ removedMids: ['a', 'f'], error: 'locked' })
  await expect(deleteQqLocalTracks(['a', 'b', 'f'])).rejects.toThrow('locked')
  expect(local.data.playingSongListData).toEqual(local.rows.slice(1, -1))
  await deleteQqLocalTracks(['b', 'c'])
  expect(local.data.playingSong).toEqual(local.rows[3])
})

it('detaches only queues from the deleted playlist and leaves loaded audio in place', async () => {
  const { data, decks, rows } = qqQueue('123')
  await editQqPlaylist('123')
  expect(data.playingSongListUUID).toBe('')
  expect(data.playingSongListData).toEqual([])
  expect(data.playingSong).toEqual(rows[2])
  expect(decks.topSongListUUID).toBe('')
  expect(decks.bottomSongListData).toEqual(rows)
})

it('detaches the previous account queues while keeping local downloads and loaded decks', async () => {
  const { data, decks } = qqQueue()
  const loadedDeck = decks.topSong
  decks.bottomSongListUUID = 'qqmusic:pl:downloaded'
  const downloads = decks.bottomSongListData
  clearQqAccountPlaybackQueues()
  expect(data.playingSong).toBeNull()
  expect(data.playingSongListData).toEqual([])
  expect(decks.topSongListData).toEqual([])
  expect(decks.topSong).toBe(loadedDeck)
  expect(decks.bottomSongListData).toBe(downloads)

  const local = qqQueue('downloaded')
  const playing = local.data.playingSong
  clearQqAccountPlaybackQueues()
  expect(local.data.playingSong).toBe(playing)
  expect(local.data.playingSongListData).toEqual(local.rows)

  const detached = qqQueue('123')
  await editQqPlaylist('123')
  expect(detached.data.playingSong).toBeTruthy()
  clearQqAccountPlaybackQueues()
  expect(detached.data.playingSong).toBeNull()
})

it('ignores a removal response belonging to a previous account', async () => {
  const { data, invoke, rows } = qqQueue()
  const owner = qqLastView.owner
  try {
    invoke.mockImplementationOnce(async () => {
      qqLastView.owner = 'another-account'
    })
    await editQqPlaylist('liked', ['b'])
    expect(data.playingSongListData).toEqual(rows)
  } finally {
    qqLastView.owner = owner
  }
})

function startPendingTransition(filePath = 'qqmusic-track:liked/00123456789abc') {
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  const startingSong = { filePath: 'first.wav' } as ISongInfo
  const pending = filePath.startsWith('qqmusic-pending:')
  const candidate = {
    filePath,
    ...(pending
      ? { setItemId: 'set-row' }
      : { qqMusicOrigin: { mid: '00123456789abc', id: 'liked', title: 'Second' } })
  } as ISongInfo
  runtime.playingData.playingSongListUUID = pending ? 'set-playlist' : 'qqmusic:pl:liked'
  runtime.playingData.playingSong = startingSong
  runtime.playingData.playingSongListData = [startingSong, candidate]
  let finish!: (ready: { url?: string; filePath?: string }) => void
  const invoke = vi.fn(
    () =>
      new Promise<{ url?: string; filePath?: string }>((resolve) => {
        finish = resolve
      })
  )
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const requestLoadSong = vi.fn()
  const navigation = usePlayerQueueNavigation({
    runtime,
    audioPlayer: ref(null),
    isInternalSongChange: ref(false),
    requestLoadSong
  })
  const done = navigation.nextSong()
  return { runtime, startingSong, candidate, finish, done, navigation, requestLoadSong, invoke }
}

it('uses the new queue position and metadata when QQ track rows refresh during preparation', async () => {
  const step = startPendingTransition()
  step.runtime.playingData.playingSongListData = [
    { ...step.candidate, album: 'Updated' },
    step.startingSong
  ]
  step.finish({ url: 'frkb-preview://qqmusic/ticket' })
  await step.done
  expect(step.runtime.playingData.playingSong).toMatchObject({
    filePath: 'frkb-preview://qqmusic/ticket',
    album: 'Updated'
  })
  expect(step.runtime.playingData.playingSongListData[1]).toEqual(step.startingSong)
})

it.each(['removed', 'previous', 'account'] as const)(
  'releases the switching state when a pending QQ transition is superseded (%s)',
  async (action) => {
    const owner = qqLastView.owner
    try {
      const step = startPendingTransition()
      if (action === 'removed') step.runtime.playingData.playingSongListData = [step.startingSong]
      if (action === 'previous') await step.navigation.previousSong()
      if (action === 'account') qqLastView.owner = 'next-account'
      step.finish({ url: 'frkb-preview://qqmusic/late' })
      await step.done
      expect(step.runtime.playingData.playingSong).toEqual(step.startingSong)
      expect(step.runtime.playerReady).toBe(true)
      expect(step.runtime.isSwitchingSong).toBe(false)
      expect(step.requestLoadSong).not.toHaveBeenCalled()
    } finally {
      qqLastView.owner = owner
    }
  }
)

it('waits for the actual audio file before playing a pending QQ SET entry', async () => {
  const filePath = 'qqmusic-pending:liked:00123456789abc'
  const step = startPendingTransition(filePath)
  expect(step.invoke).toHaveBeenCalledWith('qqmusic:fulfill-set', {
    filePath,
    setItemId: 'set-row'
  })
  expect(step.requestLoadSong).not.toHaveBeenCalled()
  step.finish({ filePath: 'D:/music/second.flac' })
  await step.done
  expect(step.requestLoadSong).toHaveBeenCalledWith('D:/music/second.flac')
  expect(step.runtime.playingData.playingSong?.setItemId).toBe('set-row')
})

it.each(['SET', 'Mixtape', 'Rekordbox'] as const)(
  'moves through separate %s entries that reference the same file',
  async (source) => {
    setActivePinia(createPinia())
    const runtime = useRuntimeStore()
    const entry = (filePath: string, id: string): ISongInfo =>
      ({
        filePath,
        ...(source === 'SET'
          ? { setItemId: id }
          : { mixtapeItemId: id, ...(source === 'Rekordbox' && { externalSourceKind: 'desktop' }) })
      }) as ISongInfo
    const rows = [
      entry('shared.wav', 'first'),
      entry('shared.wav', 'second'),
      entry('other.wav', 'third')
    ]
    runtime.playingData.playingSongListUUID =
      source === 'Rekordbox' ? 'usb:playlist:1' : source === 'SET' ? 'saved-filter:test' : 'mixtape'
    runtime.playingData.playingSongListData = rows
    runtime.playingData.playingSong = rows[0]
    const requestLoadSong = vi.fn()
    const { nextSong, previousSong } = usePlayerQueueNavigation({
      runtime,
      audioPlayer: ref(null),
      isInternalSongChange: ref(false),
      requestLoadSong
    })

    await nextSong()
    expect(runtime.playingData.playingSong).toEqual(rows[1])
    await nextSong()
    expect(runtime.playingData.playingSong).toEqual(rows[2])
    await previousSong()
    expect(runtime.playingData.playingSong).toEqual(rows[1])
    await previousSong()
    expect(runtime.playingData.playingSong).toEqual(rows[0])
    expect(requestLoadSong.mock.calls.flat()).toEqual([
      'shared.wav',
      'other.wav',
      'shared.wav',
      'shared.wav'
    ])
  }
)

const setupAudition = () => {
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  const a = { filePath: 'a.wav' } as ISongInfo
  const b = { filePath: 'b.wav' } as ISongInfo
  runtime.playingData.playingSongListUUID = EXTERNAL_PLAYLIST_UUID
  runtime.playingData.playingSongListData = [a]
  runtime.playingData.playingSong = a
  runtime.setting.autoPlayNextSong = true
  const load = vi.fn()
  const controls = usePlayerQueueNavigation({
    runtime,
    audioPlayer: ref(null),
    isInternalSongChange: ref(false),
    requestLoadSong: load
  })
  return { runtime, a, b, load, ...controls }
}

it('does not alter readiness when there is no playable adjacent row', async () => {
  const { runtime, a, b, load, nextSong, previousSong } = setupAudition()
  runtime.playerReady = false
  runtime.isSwitchingSong = true
  runtime.playingData.playingSongListData = [a, { ...b, fileMissing: true }]
  await nextSong()
  await previousSong()
  expect(runtime.playerReady).toBe(false)
  expect(runtime.isSwitchingSong).toBe(true)
  runtime.playingData.playingSong = null
  runtime.isSwitchingSong = false
  await nextSong()
  expect(runtime.isSwitchingSong).toBe(false)
  expect(load).not.toHaveBeenCalled()
})

it.each(['continue', 'manual navigation', 'different song', 'disabled', 'finished without tracks'])(
  'handles the end of a short audition during the tail scan (%s)',
  async (mode) => {
    const { runtime, a, b, load, autoAdvance, previousSong, cancelPendingNavigation } =
      setupAudition()
    try {
      externalScanStatus.value = { processed: 1, total: 2, failed: [], pending: true }
      await autoAdvance()
      expect(load).not.toHaveBeenCalled()
      if (mode === 'manual navigation') await previousSong()
      if (mode === 'different song')
        runtime.playingData.playingSong = { ...a, filePath: 'other.wav' }
      if (mode === 'disabled') runtime.setting.autoPlayNextSong = false
      if (mode !== 'finished without tracks') runtime.playingData.playingSongListData.push(b)
      externalScanStatus.value = null
      await nextTick()
      if (mode === 'continue') {
        expect(load).toHaveBeenCalledExactlyOnceWith(b.filePath)
        expect(runtime.playingData.playingSong).toEqual(b)
      } else {
        expect(load).not.toHaveBeenCalled()
      }
    } finally {
      cancelPendingNavigation()
      externalScanStatus.value = null
    }
  }
)

it('shows continuous elapsed seconds across minute boundaries', () => {
  expect([0, 59.9, 60, 119.99, 120].map(formatPlayerTime)).toEqual([
    '0:00',
    '0:59',
    '1:00',
    '1:59',
    '2:00'
  ])
})
