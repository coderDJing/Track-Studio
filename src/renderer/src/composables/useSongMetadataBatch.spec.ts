import { describe, expect, it, vi } from 'vitest'
import type { ISongInfo } from 'src/types/globals'
import { indexSongMetadataUpdates } from './useSongMetadataBatch'

vi.mock('@renderer/stores/runtime', () => ({ useRuntimeStore: vi.fn() }))

const track = (filePath: string, title: string) => ({ filePath, title }) as ISongInfo

describe('batch metadata changes', () => {
  it('swaps paths once per original row, including repeated playlist entries', () => {
    const a = track('/a', 'First')
    const b = track('/b', 'Second')
    const other = track('/c', 'Third')
    const batch = indexSongMetadataUpdates([
      { oldFilePath: '/a', song: { ...a, filePath: '/b' } },
      { oldFilePath: '/b', song: { ...b, filePath: '/a' } }
    ])
    const next = batch.patchRows([a, b, other, a])
    expect(next.map(({ filePath, title }) => [filePath, title])).toEqual([
      ['/b', 'First'],
      ['/a', 'Second'],
      ['/c', 'Third'],
      ['/b', 'First']
    ])
    expect(next[2]).toBe(other)
    expect(a.filePath).toBe('/a')
  })

  it('refreshes metadata on an already renamed row and leaves equal lists untouched', () => {
    const batch = indexSongMetadataUpdates([{ oldFilePath: '/old', song: track('/new', 'New') }])
    const updated = batch.patchRows([track('/new', 'Old')])
    expect(updated[0].title).toBe('New')
    expect(batch.patchRows(updated)).toBe(updated)
    const unrelated = [track('/other', 'Other')]
    expect(batch.patchRows(unrelated)).toBe(unrelated)
  })

  it('keeps the existing track fields when a rename only reports the new path', () => {
    const original = { ...track('/old.wav', 'Existing title'), duration: '05:00', bpm: 126 }
    const batch = indexSongMetadataUpdates([
      { oldFilePath: '/old.wav', song: { filePath: '/new.wav', fileName: 'new.wav' } }
    ])
    expect(batch.patchRow(original)).toEqual({
      ...original,
      filePath: '/new.wav',
      fileName: 'new.wav'
    })
  })
})
