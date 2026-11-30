import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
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
    runtime.playingData.playingSongListUUID = 'saved-filter:test'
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
