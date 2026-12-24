// Run: pnpm exec vitest run src/renderer/src/pages/modules/songsArea/composables/setItemRemoval.spec.ts
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import type { ISongInfo } from '../../../../../../types/globals'
import { removeSelectedSetItems, visibleSetItems } from './setItemRemoval'

vi.mock('./songItemContextMenuSummaries', () => ({ showDeleteSummaryIfNeeded: vi.fn() }))

const setup = () => {
  setActivePinia(createPinia())
  const runtime = useRuntimeStore()
  const state = runtime.songsAreaPanels.panes.single
  const songs = ['a', 'b', 'c'].map(
    (setItemId) => ({ setItemId, filePath: 'same.wav' }) as ISongInfo
  )
  state.songListUUID = 'set'
  state.songInfoArr = songs
  state.selectedSongFilePath = ['a']
  let finish!: (count: number) => void
  const invoke = vi.fn(
    () =>
      new Promise<number>((resolve) => {
        finish = resolve
      })
  )
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const removed = vi.fn()
  emitter.on('songsRemoved', removed)
  emitter.on('songsArea/set-removal-rollback', (uuid: string) => {
    if (uuid === state.songListUUID) state.songInfoArr = visibleSetItems(uuid, songs)
  })
  return { state, runtime, songs, removed, invoke, finish: (count: number) => finish(count) }
}

afterEach(() => {
  emitter.all.clear()
  vi.unstubAllGlobals()
})

it('hides only the selected id before IPC completes and preserves subsequent selection', async () => {
  const { state, runtime, songs, removed, invoke, finish } = setup()
  const task = removeSelectedSetItems(state, runtime, ['a'])
  expect(state.songInfoArr).toEqual(songs.slice(1))
  expect(visibleSetItems('set', songs)).toEqual(songs.slice(1))
  expect(removed).not.toHaveBeenCalled()
  await removeSelectedSetItems(state, runtime, ['a'])
  expect(invoke).toHaveBeenCalledTimes(1)
  state.selectedSongFilePath = ['c']
  finish(1)
  await task
  expect(removed).toHaveBeenCalledWith({ listUUID: 'set', itemIds: ['a'] })
  expect(state.selectedSongFilePath).toEqual(['c'])
})

it('restores the original rows and selection on failure without clearing playback', async () => {
  const { state, runtime, songs, removed, finish } = setup()
  runtime.playingData.playingSong = songs[0]
  runtime.playingData.playingSongListUUID = 'set'
  const task = removeSelectedSetItems(state, runtime, ['a'])
  finish(0)
  await task
  expect(state.songInfoArr).toEqual(songs)
  expect(state.selectedSongFilePath).toEqual(['a'])
  expect(runtime.playingData.playingSong?.setItemId).toBe('a')
  expect(removed).not.toHaveBeenCalled()
})

it('does not restore rows into a different playlist', async () => {
  const { state, runtime, finish } = setup()
  const task = removeSelectedSetItems(state, runtime, ['a'])
  state.songListUUID = 'other'
  state.songInfoArr = []
  finish(0)
  await task
  expect(state.songInfoArr).toEqual([])
  expect(state.selectedSongFilePath).toEqual([])
})
