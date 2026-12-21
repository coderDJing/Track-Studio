// Run: pnpm exec vitest run src/renderer/src/utils/setCueSelection.spec.ts
import { beforeEach, expect, it, vi } from 'vitest'
import showDialog from '../components/setCueDialog'
import { chooseSetCueSongs, runSetCueImport } from './setCueSelection'
import { prepareSetCueImport } from '../../../main/services/setCueImport'
import { patchSongListByPath } from '../pages/modules/songsArea/composables/songListPatchHelpers'
import type { ISongInfo } from '../../../types/globals'

vi.mock('../components/setCueDialog', () => ({ default: vi.fn() }))
beforeEach(() => vi.clearAllMocks())

const track = {
  filePath: 'track.mp3',
  title: 'Test',
  bpm: 126,
  key: '3A',
  memoryCues: [{ sec: 2, isLoop: true, loopEndSec: 6 }]
}
it('only clears performance markers on blank add and skips unmarked tracks', async () => {
  const plain = { filePath: track.filePath, title: 'Test' }
  expect(await chooseSetCueSongs([plain])).toEqual([plain])
  expect(showDialog).not.toHaveBeenCalled()
  vi.mocked(showDialog).mockResolvedValueOnce(new Set())
  expect(await chooseSetCueSongs([track])).toEqual([{ ...track, hotCues: [], memoryCues: [] }])
  expect(showDialog).toHaveBeenCalledExactlyOnceWith(
    [expect.objectContaining({ memory: 1, loops: 1 })],
    1
  )
  expect(track.memoryCues).toHaveLength(1)
})
it('rechecks the source and asks again when an import changes during confirmation', async () => {
  vi.mocked(showDialog)
    .mockResolvedValueOnce(new Set([0]))
    .mockResolvedValueOnce(new Set([1]))
  let attempt = 0
  const result = await runSetCueImport<{ status: 'ready'; songs: (typeof track)[] }>(
    async (answer) => {
      const items = [track, { ...track, title: attempt++ === 0 ? 'Previous' : 'Changed' }]
      return prepareSetCueImport(items, answer)
    }
  )
  expect(showDialog).toHaveBeenCalledTimes(2)
  expect(result?.songs[0].memoryCues).toEqual([])
  expect(result?.songs[1].memoryCues).toEqual(track.memoryCues)
})
it('does not commit a cancelled import', async () => {
  vi.mocked(showDialog).mockResolvedValueOnce(null)
  const run = vi.fn(async () => prepareSetCueImport([track]))
  expect(await runSetCueImport(run)).toBeNull()
  expect(run).toHaveBeenCalledOnce()
})
it('updates the requested row when more than one row shares a path', () => {
  const rows = ['first', 'second'].map((setItemId) => ({ ...track, setItemId }) as ISongInfo)
  expect(
    patchSongListByPath(
      rows,
      track.filePath,
      (song) => ({ ...song, memoryCues: [] }),
      (path) => path || '',
      'second'
    )
  ).toBe(true)
  expect(rows[0].memoryCues).toHaveLength(1)
  expect(rows[1].memoryCues).toEqual([])
})
