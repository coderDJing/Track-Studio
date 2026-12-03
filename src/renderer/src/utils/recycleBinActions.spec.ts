// Run: pnpm exec vitest run src/renderer/src/utils/recycleBinActions.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useRuntimeStore } from '@renderer/stores/runtime'
import confirm from '@renderer/components/confirmDialog'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import type { ISongInfo } from 'src/types/globals'
import emitter from './mitt'
import { emptyRecycleBin, permanentlyDelSongsViaSend } from './recycleBinActions'

vi.mock('@renderer/components/confirmDialog', () => ({ default: vi.fn() }))
vi.mock('@renderer/utils/translate', () => ({ t: (key: string) => key }))

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

afterEach(() => {
  emitter.all.clear()
  vi.unstubAllGlobals()
})

it('empties the whole bin from an empty visible list and updates only confirmed removals', async () => {
  const runtime = useRuntimeStore()
  runtime.songsArea.songListUUID = RECYCLE_BIN_UUID
  runtime.songsArea.songInfoArr = []
  const failedTrack = { filePath: '/library/RecycleBin/kept.mp3' } as ISongInfo
  const removedTrack = { filePath: '/library/RecycleBin/removed.mp3' } as ISongInfo
  runtime.playingData.playingSongListUUID = RECYCLE_BIN_UUID
  runtime.playingData.playingSongListData = [failedTrack, removedTrack]
  runtime.playingData.playingSong = failedTrack
  vi.mocked(confirm).mockResolvedValueOnce('confirm')
  const removeEvent = vi.fn()
  emitter.on('songsRemoved', removeEvent)

  let complete!: (event: unknown, input: unknown) => void
  const unsubscribe = vi.fn()
  const invoke = vi.fn(async () => {
    expect(runtime.playingData.playingSong).toEqual(failedTrack)
    runtime.songsArea.songListUUID = 'opened-during-delete'
    runtime.songsArea.selectedSongFilePath = ['/another-playlist/selected.mp3']
    complete(null, {
      jobId: 'empty',
      summary: { total: 2, success: 1, failed: 1, removedPaths: [removedTrack.filePath] }
    })
    return { accepted: true, jobId: 'empty' }
  })
  const on = vi.fn((_channel: string, callback: typeof complete) => {
    complete = callback
    return unsubscribe
  })
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke, on } } })

  await emptyRecycleBin(runtime)
  expect(invoke).toHaveBeenCalledExactlyOnceWith('emptyRecycleBin')
  expect(unsubscribe).toHaveBeenCalledTimes(1)
  expect(runtime.songsArea.songListUUID).toBe('opened-during-delete')
  expect(runtime.songsArea.selectedSongFilePath).toEqual(['/another-playlist/selected.mp3'])
  expect(runtime.playingData.playingSong).toEqual(failedTrack)
  expect(runtime.playingData.playingSongListData).toEqual([failedTrack])
  expect(removeEvent).toHaveBeenCalledExactlyOnceWith({
    listUUID: RECYCLE_BIN_UUID,
    paths: [removedTrack.filePath]
  })
  expect(confirm).toHaveBeenLastCalledWith(
    expect.objectContaining({
      content: ['recycleBin.deleteSummarySuccess', 'recycleBin.deleteSummaryFailed']
    })
  )
  expect(runtime.isProgressing).toBe(false)
})

it('reports a rejected delete as a failure for every affected track', async () => {
  const invoke = vi.fn().mockRejectedValueOnce(new Error('recycle bin unavailable'))
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  const paths = ['/library/RecycleBin/a.mp3', '/library/RecycleBin/b.mp3']
  expect(await permanentlyDelSongsViaSend(paths)).toEqual({
    total: 2,
    success: 0,
    failed: 2,
    removedPaths: [],
    error: 'recycle bin unavailable'
  })
})
