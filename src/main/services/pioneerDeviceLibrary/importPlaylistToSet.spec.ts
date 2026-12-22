import path from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import type { IPioneerPlaylistTrack } from '../../../types/globals'
import { appendSetCustodyItems } from '../appendSetCustodyItems'
import { importPioneerUsbPlaylistToSet } from './importPlaylistToSet'
import { attachPioneerPlaylistRuntime, loadPioneerPlaylistTracksByDrivePath } from './tree'
import { readPioneerUsbSourceRevision } from './usbSourceRevision'

vi.mock('../appendSetCustodyItems', () => ({ appendSetCustodyItems: vi.fn() }))
vi.mock('./tree', () => ({
  attachPioneerPlaylistRuntime: vi.fn(),
  loadPioneerPlaylistTracksByDrivePath: vi.fn()
}))
vi.mock('./usbSourceRevision', () => ({ readPioneerUsbSourceRevision: vi.fn() }))
vi.mock('./usbWrite', () => ({
  withPioneerUsbRead: (_root: string, read: () => unknown) => read()
}))

const request = {
  rootPath: process.platform === 'win32' ? 'E:\\' : '/Volumes/USB',
  libraryType: 'deviceLibrary' as const,
  playlistId: 12,
  playlistName: 'Closing Set',
  playlistUuid: 'set'
}
const progress = vi.fn()

function track(entryIndex: number, trackId: number): IPioneerPlaylistTrack {
  return {
    rowKey: `pioneer:12:${entryIndex}:${trackId}`,
    playlistId: request.playlistId,
    playlistName: request.playlistName,
    trackId,
    entryIndex,
    title: `Track ${trackId}`,
    artist: '',
    album: '',
    label: '',
    genre: '',
    filePath: path.join(request.rootPath, 'Contents', `${trackId}.mp3`),
    fileName: `${trackId}.mp3`,
    fileFormat: 'MP3',
    container: 'MP3',
    duration: '03:00',
    durationSec: 180
  }
}

const rows = [track(3, 91), track(1, 91), track(2, 25)]

const sourcePlaylist = (tracks: IPioneerPlaylistTrack[], trackTotal = tracks.length) => ({
  drivePath: request.rootPath,
  databasePath: path.join(request.rootPath, 'PIONEER', 'rekordbox', 'export.pdb'),
  libraryType: request.libraryType,
  playlistId: request.playlistId,
  playlistName: request.playlistName,
  trackTotal,
  tracks
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(readPioneerUsbSourceRevision).mockResolvedValue('revision-1')
  vi.mocked(loadPioneerPlaylistTracksByDrivePath).mockResolvedValue(sourcePlaylist(rows))
  vi.mocked(attachPioneerPlaylistRuntime).mockImplementation(async (_root, tracks) => tracks)
})

it('appends the exact entry order and repeated tracks with hydrated Cue and loop data', async () => {
  const hotCues = [{ slot: 1, sec: 4, loopEndSec: 6, comment: 'Intro loop', color: '#115599' }]
  const memoryCues = [{ sec: 8, comment: 'Mix in' }]
  vi.mocked(attachPioneerPlaylistRuntime).mockImplementation(async (_root, tracks) =>
    tracks.map((song) =>
      song.trackId === 91 ? { ...song, hotCues, memoryCues, analyzePath: 'ANLZ0000.DAT' } : song
    )
  )
  vi.mocked(appendSetCustodyItems).mockImplementation(
    async (payload, update, verifyCopiedSource) => {
      expect(payload.playlistUuid).toBe('set')
      expect(update).toBe(progress)
      expect(verifyCopiedSource).toBeTypeOf('function')
      await verifyCopiedSource?.()
      expect(payload.items.map(({ song }) => song.filePath)).toEqual([
        rows[1].filePath,
        rows[2].filePath,
        rows[0].filePath
      ])
      expect(payload.items[0].song).toMatchObject({ hotCues, memoryCues })
      expect(payload.items[2].song).toMatchObject({ hotCues, memoryCues })
      return payload.items.map(({ song }, index) => ({
        id: String(index),
        playlistUuid: 'set',
        filePath: song.filePath,
        sortOrder: index + 1,
        createdAtMs: 0
      }))
    }
  )

  const preview = await importPioneerUsbPlaylistToSet(request, progress)
  expect(preview.status).toBe('choose-cues')
  if (preview.status !== 'choose-cues') throw new Error('Missing Cue selection')
  expect(preview.rows.map((row) => row.index)).toEqual([0, 2])
  expect(preview.rows[1].preview).toMatchObject({
    externalSourceKind: 'usb',
    externalWaveformRootPath: request.rootPath,
    externalAnalyzePath: 'ANLZ0000.DAT',
    duration: '03:00'
  })
  expect(appendSetCustodyItems).not.toHaveBeenCalled()
  await expect(
    importPioneerUsbPlaylistToSet(
      { ...request, cueAnswer: { revision: preview.revision, inherit: [0, 2] } },
      progress
    )
  ).resolves.toEqual({
    status: 'imported',
    count: 3,
    unreadableCues: 1
  })
  expect(loadPioneerPlaylistTracksByDrivePath).toHaveBeenCalledWith(
    request.rootPath,
    request.playlistId,
    request.libraryType,
    { includeRuntime: false, includeMissingEntries: true }
  )
  expect(readPioneerUsbSourceRevision).toHaveBeenCalledTimes(5)
})

it('reports missing audio and unresolved entries before it stages any files', async () => {
  vi.mocked(loadPioneerPlaylistTracksByDrivePath).mockResolvedValue(
    sourcePlaylist([rows[0], { ...rows[2], fileMissing: true }], 3)
  )
  await expect(importPioneerUsbPlaylistToSet(request, progress)).resolves.toEqual({
    status: 'missing',
    count: 2,
    tracks: [{ position: 2, name: 'Track 25' }]
  })
  expect(attachPioneerPlaylistRuntime).not.toHaveBeenCalled()
  expect(appendSetCustodyItems).not.toHaveBeenCalled()
})

it('discards an import if the USB library changes during Cue hydration', async () => {
  vi.mocked(readPioneerUsbSourceRevision)
    .mockResolvedValueOnce('revision-1')
    .mockResolvedValue('revision-2')
  await expect(importPioneerUsbPlaylistToSet(request, progress)).rejects.toThrow('changed')
  expect(appendSetCustodyItems).not.toHaveBeenCalled()
})
