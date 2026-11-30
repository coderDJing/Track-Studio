import { beforeEach, expect, it, vi } from 'vitest'
import { stat } from 'node:fs/promises'
import type { IPioneerPlaylistTrack } from '../../../types/globals'
import { PIONEER_HISTORY_ROOT_ID } from '../../../shared/pioneerUsbHistory'
import {
  appendSetCustodyItems,
  SetCustodyDestinationUnavailableError
} from '../appendSetCustodyItems'
import { loadPioneerPlaylistTracksByDrivePath } from './tree'
import { addPioneerHistoryToTree, importPioneerHistory } from './history'

vi.mock('node:fs/promises', () => ({ stat: vi.fn() }))
vi.mock('../appendSetCustodyItems', () => ({
  appendSetCustodyItems: vi.fn(),
  SetCustodyDestinationUnavailableError: class extends Error {}
}))
vi.mock('./usbWrite', () => ({
  withPioneerUsbRead: (_root: string, read: () => unknown) => read()
}))
vi.mock('./tree', () => ({
  loadPioneerPlaylistTracksByDrivePath: vi.fn(),
  attachPioneerPlaylistRuntime: vi.fn((_root: string, tracks: IPioneerPlaylistTrack[]) => tracks)
}))

const request = {
  rootPath: 'E:\\',
  libraryType: 'deviceLibrary' as const,
  playlistId: PIONEER_HISTORY_ROOT_ID + 7
}

function track(entryIndex: number, trackId: number, fileMissing = false): IPioneerPlaylistTrack {
  return {
    rowKey: `history:${entryIndex}`,
    playlistId: request.playlistId,
    playlistName: 'Friday',
    trackId,
    entryIndex,
    title: `Track ${trackId}`,
    artist: '',
    album: '',
    label: '',
    genre: '',
    filePath: `E:\\Contents\\${trackId}.mp3`,
    fileName: `${trackId}.mp3`,
    fileFormat: 'MP3',
    container: 'MP3',
    duration: '03:00',
    durationSec: 180,
    fileMissing
  }
}

const tracks = [track(1, 1), track(2, 4, true), track(3, 1)]
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(stat).mockResolvedValue({ isFile: () => true } as Awaited<ReturnType<typeof stat>>)
  vi.mocked(loadPioneerPlaylistTracksByDrivePath).mockResolvedValue({
    drivePath: request.rootPath,
    libraryType: 'deviceLibrary',
    databasePath: 'E:\\PIONEER\\rekordbox\\export.pdb',
    playlistId: request.playlistId,
    playlistName: 'Friday',
    trackTotal: tracks.length,
    tracks
  })
})

it('keeps the history distinct from an ordinary playlist with the same ID', () => {
  const playlist = { id: 7, parentId: 0, name: 'Playlist', isFolder: false, order: 0, sortOrder: 0 }
  const [history, ordinary] = addPioneerHistoryToTree([playlist], [{ id: 7, name: 'Friday' }])
  expect(history.children?.[0]).toMatchObject({ id: request.playlistId, isHistory: true })
  expect(ordinary).toBe(playlist)
})

it('requires acknowledgement of missing rows and sends repeated plays in order', async () => {
  const expectedRows = tracks.map(({ rowKey }) => rowKey)
  const result = await importPioneerHistory({ ...request, playlistUuid: 'set', expectedRows })
  expect(result).toEqual({
    status: 'preview',
    rowKeys: expectedRows,
    missing: [{ rowKey: 'history:2', position: 2, name: 'Track 4' }]
  })
  expect(appendSetCustodyItems).not.toHaveBeenCalled()

  vi.mocked(appendSetCustodyItems).mockImplementation(async ({ items }) => {
    expect(items.map(({ song }) => song.filePath)).toEqual([tracks[0].filePath, tracks[2].filePath])
    return items.map(({ song }, index) => ({
      id: String(index),
      playlistUuid: 'set',
      filePath: song.filePath,
      sortOrder: index + 1,
      createdAtMs: 0
    }))
  })
  await expect(
    importPioneerHistory({
      ...request,
      playlistUuid: 'set',
      expectedRows,
      acceptedMissingRows: ['history:2']
    })
  ).resolves.toEqual({ status: 'imported', count: 2 })
})

it('returns a deletion snapshot only when every play was added to SET', async () => {
  const available = [tracks[0], { ...tracks[1], fileMissing: false }, tracks[2]]
  const expectedRows = available.map(({ rowKey }) => rowKey)
  const library = await loadPioneerPlaylistTracksByDrivePath(
    request.rootPath,
    request.playlistId,
    request.libraryType
  )
  vi.mocked(loadPioneerPlaylistTracksByDrivePath).mockResolvedValue({
    ...library,
    tracks: available
  })
  vi.mocked(appendSetCustodyItems).mockImplementation(async ({ items }) =>
    items.map(({ song }, index) => ({
      id: String(index),
      playlistUuid: 'set',
      filePath: song.filePath,
      sortOrder: index + 1,
      createdAtMs: 0
    }))
  )
  await expect(
    importPioneerHistory({ ...request, playlistUuid: 'set', expectedRows })
  ).resolves.toEqual({
    status: 'imported',
    count: 3,
    completeHistory: { name: 'Friday', entriesHash: expect.stringMatching(/^[a-f0-9]{64}$/) }
  })
})

it('returns a specific result when the selected SET is gone by the time of import', async () => {
  vi.mocked(appendSetCustodyItems).mockRejectedValueOnce(
    new SetCustodyDestinationUnavailableError()
  )
  await expect(
    importPioneerHistory({
      ...request,
      playlistUuid: 'gone',
      expectedRows: tracks.map(({ rowKey }) => rowKey),
      acceptedMissingRows: ['history:2']
    })
  ).resolves.toEqual({ status: 'destination-unavailable' })
})
