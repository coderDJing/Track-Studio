import { beforeEach, expect, it, vi } from 'vitest'
import type { RekordboxDesktopPlaylistRequest } from '../../../shared/rekordboxDesktopPlaylist'
import { createRekordboxDesktopPlaylist } from './createPlaylist'

const mocks = vi.hoisted(() => ({ scan: vi.fn(), write: vi.fn() }))
vi.mock('../../store', () => ({
  default: { databaseDir: '/music', settingConfig: { audioExt: ['.wav'] } }
}))
vi.mock('../../utils', () => ({ resolveLibraryPath: () => ({ absPath: '/music/playlist' }) }))
vi.mock('../../libraryDb', () => ({ getLibraryDb: vi.fn() }))
vi.mock('../../log', () => ({ log: { error: vi.fn() }, getLogPath: () => '' }))
vi.mock('../playerTags', () => ({ tagsForPlaylistWrite: vi.fn(), rememberWrittenTagIds: vi.fn() }))
vi.mock('../metadataEditor', () => ({ readTrackMetadata: vi.fn() }))
vi.mock('../sharedSongHotCues', () => ({ loadSharedSongHotCueDefinition: vi.fn() }))
vi.mock('../sharedSongMemoryCues', () => ({ loadSharedSongMemoryCueDefinition: vi.fn() }))
vi.mock('../songListScanWorker', () => ({ scanSongListOffMainThread: mocks.scan }))
vi.mock('./helper', () => ({ runRekordboxDesktopHelper: mocks.write }))
vi.mock('./detect', () => ({ requireRekordboxDesktopLibraryProbe: async () => ({}) }))

const request: RekordboxDesktopPlaylistRequest = {
  jobId: 'playlist-write',
  source: {
    kind: 'playlist',
    songListUUID: 'song-list',
    songListPath: 'library/FilterLibrary/Playlist',
    playlistName: 'Playlist'
  },
  target: { mode: 'create', playlistName: 'Playlist' }
}

beforeEach(() => vi.clearAllMocks())

it('blocks a partial scan and dismisses progress before writing to Rekordbox', async () => {
  mocks.scan.mockResolvedValueOnce({
    scanData: [{ filePath: '/music/playlist/track.wav' }],
    perf: { skippedCount: 0, failedCount: 1 }
  })
  const reportProgress = vi.fn()
  await expect(createRekordboxDesktopPlaylist(request, { reportProgress })).resolves.toMatchObject({
    ok: false,
    summary: { errorCode: 'PLAYLIST_SCAN_INCOMPLETE' }
  })
  expect(mocks.write).not.toHaveBeenCalled()
  expect(reportProgress).toHaveBeenLastCalledWith(expect.objectContaining({ dismiss: true }))
})

it('dismisses progress when the source directory cannot be scanned', async () => {
  mocks.scan.mockRejectedValueOnce(new Error('Directory unavailable'))
  const reportProgress = vi.fn()
  await expect(createRekordboxDesktopPlaylist(request, { reportProgress })).resolves.toMatchObject({
    ok: false,
    summary: { errorCode: 'PLAYLIST_SCAN_FAILED' }
  })
  expect(mocks.write).not.toHaveBeenCalled()
  expect(reportProgress).toHaveBeenLastCalledWith(expect.objectContaining({ dismiss: true }))
})
