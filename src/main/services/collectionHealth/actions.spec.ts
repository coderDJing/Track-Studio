import path from 'node:path'
import { expect, it, vi } from 'vitest'
import type {
  CollectionHealthCheckResult,
  CollectionHealthTrackHit
} from '../../../shared/collectionHealth'
import type { ISongInfo } from '../../../types/globals'
import { readTrackMetadataForEdit, updateTrackMetadata } from '../metadataEditor'
import { loadSongCacheEntry, upsertSongCacheEntry } from '../../libraryCacheDb'
import { mainFilePathKey } from '../../filePathComparison'
import { unifyAlbumTags } from './actions'
import {
  getCollectionHealthSnapshot,
  notifyCollectionHealthTracksChanged,
  resolveCollectionHealthTrack
} from './scan'
import type { LibraryTrack } from './libraryTracks'

vi.mock('../metadataEditor', () => ({
  readTrackMetadataForEdit: vi.fn(),
  updateTrackMetadata: vi.fn()
}))
vi.mock('../libraryMerge/runtime', () => ({ isLibraryMergeMutationLocked: () => false }))
vi.mock('../../libraryCacheDb', () => ({
  loadSongCacheEntry: vi.fn(),
  upsertSongCacheEntry: vi.fn()
}))
vi.mock('./scan', () => ({
  getCollectionHealthSnapshot: vi.fn(),
  notifyCollectionHealthTracksChanged: vi.fn(),
  resolveCollectionHealthTrack: vi.fn()
}))

it('writes only the reviewed album tag and leaves changes made since the review alone', async () => {
  const listRoot = path.resolve('test-data', 'albums')
  const mkHit = (name: string): CollectionHealthTrackHit => ({
    kind: 'track',
    listRoot,
    filePath: path.join(listRoot, name),
    fileName: name,
    songListName: 'Album',
    songListPath: 'Album',
    songListUuid: 'album'
  })
  const keep = mkHit('keep.flac')
  const apply = mkHit('apply.flac')
  const changed = mkHit('changed.flac')
  const empty: CollectionHealthCheckResult = {
    status: 'ready',
    total: 3,
    done: 3,
    hitCount: 0,
    ignoredCount: 0,
    trackHits: [],
    ignoredTracks: [],
    albumGroups: [],
    duplicateGroups: []
  }
  const snapshot = {
    requestId: 4,
    libraryName: 'CuratedLibrary',
    lowBitrateThresholdKbps: 192,
    scannedAtMs: 0,
    checks: {
      lowBitrate: empty,
      noCover: empty,
      duplicates: empty,
      genreTags: empty,
      albumTags: {
        ...empty,
        albumGroups: [
          {
            kind: 'albumGroup' as const,
            groupKey: 'album',
            displayName: 'Album',
            trackCount: 3,
            artistConflict: false,
            variants: [
              { album: 'Album', count: 1, artists: [], tracks: [keep] },
              { album: 'album', count: 2, artists: [], tracks: [apply, changed] }
            ]
          }
        ]
      }
    }
  }
  vi.mocked(getCollectionHealthSnapshot).mockReturnValue(snapshot)
  vi.mocked(notifyCollectionHealthTracksChanged).mockReturnValue(snapshot)
  const tracks: LibraryTrack[] = [apply, changed].map((hit) => ({
    ...hit,
    absFilePath: hit.filePath,
    album: 'album',
    title: hit.fileName,
    artist: '',
    duration: '',
    bitrate: null,
    size: 100,
    mtimeMs: 2
  }))
  vi.mocked(resolveCollectionHealthTrack).mockImplementation(
    (_requestId, ref) =>
      tracks.find((item) => mainFilePathKey(item.filePath) === mainFilePathKey(ref.filePath)) ??
      null
  )
  const revision = { size: 100, mtimeMs: 2, ctimeMs: 3, dev: 4, ino: 5 }
  const detail = { filePath: apply.filePath, fileName: apply.fileName, fileExtension: '.flac' }
  vi.mocked(readTrackMetadataForEdit)
    .mockResolvedValueOnce({
      ...detail,
      album: 'album',
      title: 'Keep this title',
      editRevision: revision
    })
    .mockResolvedValueOnce({
      ...detail,
      filePath: changed.filePath,
      album: 'Different album',
      editRevision: revision
    })
  vi.mocked(updateTrackMetadata).mockResolvedValue({
    songInfo: { filePath: apply.filePath, album: 'Album' } as ISongInfo,
    detail: { ...detail, album: 'Album' }
  })
  const cached = {
    size: 100,
    mtimeMs: 2,
    info: {
      filePath: changed.filePath,
      album: 'album',
      title: 'Original cached title'
    } as ISongInfo
  }
  vi.mocked(loadSongCacheEntry).mockResolvedValue(cached)
  const response = await unifyAlbumTags({
    requestId: 4,
    groupKey: 'album',
    album: 'Album',
    tracks: [apply, changed].map(({ listRoot, filePath }) => ({
      listRoot,
      filePath,
      expectedAlbum: 'album'
    }))
  })
  expect(updateTrackMetadata).toHaveBeenCalledExactlyOnceWith({
    filePath: apply.filePath,
    album: 'Album',
    patchRevision: revision
  })
  expect(response?.failed).toEqual([{ filePath: changed.filePath, error: 'REVIEW_CHANGED' }])
  expect(tracks.map((track) => track.album)).toEqual(['Album', 'Different album'])
  const options = vi.mocked(upsertSongCacheEntry).mock.calls[0][4]
  expect(options?.decide?.(cached)).toEqual({
    info: { ...cached.info, album: 'Different album' }
  })
})
