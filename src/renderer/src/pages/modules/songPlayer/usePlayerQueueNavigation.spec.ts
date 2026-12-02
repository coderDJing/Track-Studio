import { createPinia, setActivePinia } from 'pinia'
import { nextTick, ref } from 'vue'
import { externalScanStatus } from '@renderer/utils/externalPlaylist'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { formatPlayerTime } from '@shared/playerTime'
import { expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { ISongInfo } from 'src/types/globals'
import { usePlayerQueueNavigation } from './usePlayerQueueNavigation'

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
