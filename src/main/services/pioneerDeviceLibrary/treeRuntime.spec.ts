import { beforeEach, describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import { attachPioneerPlaylistRuntime, loadPioneerPlaylistTracksByDrivePath } from './tree'
import { readOneLibraryPlaylistTracks } from './oneLibraryDb'
import {
  readPioneerBeatGridsInWorker,
  readPioneerCuesInWorker,
  readPioneerPlaylistAnlzInWorker
} from './workerPool'
import type { IPioneerPlaylistTrack } from '../../../types/globals'

vi.mock('../../log', () => ({ log: { error: vi.fn() } }))
vi.mock('./deviceDetection', () => ({
  probePioneerDeviceLibraryRoot: async () => ({ oneLibraryDbPath: 'exportLibrary.db' })
}))
vi.mock('./oneLibraryDb', () => ({
  OneLibraryPlaylistNotFoundError: class extends Error {},
  readOneLibraryPlaylistTracks: vi.fn(),
  readOneLibraryPlaylistTree: vi.fn()
}))
vi.mock('../fileExistenceCheck', () => ({
  markMissingFiles: vi.fn(),
  applyMissingFileFlags: (tracks: IPioneerPlaylistTrack[]) => tracks
}))
vi.mock('../audioTimeBasisOffset', () => ({
  resolveAudioTimeBasisOffsetMsForFile: vi.fn(),
  resolveAudioTimeBasisOffsetMsForFiles: vi.fn()
}))
vi.mock('./workerPool', () => ({
  readPioneerBeatGridsInWorker: vi.fn(),
  readPioneerCuesInWorker: vi.fn(),
  readPioneerPlaylistAnlzInWorker: vi.fn(),
  readPioneerPlaylistTracksInWorker: vi.fn(),
  readPioneerPlaylistTreeInWorker: vi.fn()
}))

const fixtureRoot = process.platform === 'win32' ? 'E:\\' : '/Volumes/Fixture USB'
const makeTrack = (): IPioneerPlaylistTrack => ({
  rowKey: 'pioneer:11:1:1',
  playlistId: 11,
  playlistName: 'Fixture',
  trackId: 1,
  entryIndex: 1,
  title: 'Fixture track',
  artist: '',
  album: '',
  label: '',
  genre: '',
  filePath: path.join(fixtureRoot, 'Contents', '1.mp3'),
  fileName: '1.mp3',
  fileFormat: 'MP3',
  container: 'MP3',
  duration: '03:00',
  durationSec: 180,
  analyzePath: '/PIONEER/USBANLZ/1/ANLZ0000.DAT',
  hotCues: [{ slot: 0, sec: 99, comment: 'Stale cached cue' }],
  memoryCues: [{ sec: 100 }]
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(readPioneerBeatGridsInWorker).mockResolvedValue({ total: 1 })
})

it('distinguishes a damaged OneLibrary database from other failures without returning empty rows', async () => {
  const read = vi.mocked(readOneLibraryPlaylistTracks)
  read.mockImplementationOnce(() => {
    throw new Error('database disk image is malformed')
  })
  const load = () => loadPioneerPlaylistTracksByDrivePath(fixtureRoot, 11, 'oneLibrary')
  await expect(load()).rejects.toThrow('ONE_LIBRARY_DATABASE_CORRUPT')
  const other = new Error('Drive removed')
  read.mockImplementationOnce(() => {
    throw other
  })
  await expect(load()).rejects.toBe(other)
})

describe('strict cue runtime attachment', () => {
  it('attaches the same analyzed cues to each occurrence of a repeated play', async () => {
    const first = makeTrack()
    const second = { ...first, rowKey: 'pioneer:11:2:1', entryIndex: 2 }
    vi.mocked(readPioneerPlaylistAnlzInWorker).mockImplementation(async (paths, progress) => {
      expect(paths).toHaveLength(1)
      progress?.({
        analyzeFilePath: paths[0],
        cues: { hotCues: [{ slot: 0, timeSec: 20 }], memoryCues: [] }
      })
      return { total: 1 }
    })
    const result = await attachPioneerPlaylistRuntime(fixtureRoot, [first, second], {
      includeCues: true
    })
    expect(result.map(({ rowKey, hotCues }) => [rowKey, hotCues?.[0]?.sec])).toEqual([
      [first.rowKey, 20],
      [second.rowKey, 20]
    ])
  })
  it('does not continue with grid hydration when the cue worker fails', async () => {
    vi.mocked(readPioneerCuesInWorker).mockRejectedValue(new Error('worker crashed'))
    await expect(
      attachPioneerPlaylistRuntime(fixtureRoot, [makeTrack()], {
        includeCues: true,
        requireCues: true
      })
    ).rejects.toThrow('worker crashed')
    expect(readPioneerBeatGridsInWorker).not.toHaveBeenCalled()
  })

  it('keeps confirmed empty cues after grid hydration', async () => {
    vi.mocked(readPioneerCuesInWorker).mockImplementation(async (paths, progress) => {
      progress?.({ analyzeFilePath: paths[0], dump: { hotCues: [], memoryCues: [] } })
      return { total: 1 }
    })
    const result = await attachPioneerPlaylistRuntime(fixtureRoot, [makeTrack()], {
      includeCues: true,
      requireCues: true
    })
    expect(result[0]).toMatchObject({ hotCues: [], memoryCues: [] })
    expect(readPioneerBeatGridsInWorker).toHaveBeenCalledOnce()
  })
})
