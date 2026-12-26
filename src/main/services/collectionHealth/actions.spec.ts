import path from 'node:path'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import type {
  CollectionHealthCheckResult,
  CollectionHealthTrackHit
} from '../../../shared/collectionHealth'
import type { ISongInfo } from '../../../types/globals'
import { readTrackMetadataForEdit, updateTrackMetadata } from '../metadataEditor'
import { loadSongCacheEntry, upsertSongCacheEntry } from '../../libraryCacheDb'
import { mainFilePathKey } from '../../filePathComparison'
import { fileRevision } from '../trackFileRevision'
import { unifyAlbumTags } from './actions'
import {
  getCollectionHealthSnapshot,
  notifyCollectionHealthTracksChanged,
  resolveCollectionHealthTrack
} from './scan'
import type { LibraryTrack } from './libraryTracks'
import { getCollectionHealthLibraryRoot } from './libraryTracks'

vi.mock('../metadataEditor', () => ({
  readTrackMetadataForEdit: vi.fn(),
  updateTrackMetadata: vi.fn()
}))
vi.mock('../libraryMerge/runtime', () => ({ isLibraryMergeMutationLocked: () => false }))
vi.mock('./libraryTracks', () => ({ getCollectionHealthLibraryRoot: vi.fn() }))
vi.mock('../../libraryCacheDb', () => ({
  loadSongCacheEntry: vi.fn(),
  upsertSongCacheEntry: vi.fn()
}))
vi.mock('./scan', () => ({
  getCollectionHealthSnapshot: vi.fn(),
  notifyCollectionHealthTracksChanged: vi.fn(),
  resolveCollectionHealthTrack: vi.fn()
}))

let folder: string
afterEach(async () => {
  if (folder) await rm(folder, { recursive: true, force: true })
})

it('normalizes the selected whitespace variant and reports changed and unsynchronized files', async () => {
  const listRoot = (folder = await mkdtemp(path.join(tmpdir(), 'frkb-reviewed-albums-')))
  vi.mocked(getCollectionHealthLibraryRoot).mockReturnValue(listRoot)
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
  const gone = mkHit('gone.flac')
  await writeFile(apply.filePath, 'original')
  await writeFile(changed.filePath, 'changed')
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
      quality: empty,
      corrupt: empty,
      noCover: empty,
      duplicates: empty,
      genreTags: empty,
      incompleteAlbums: empty,
      albumTags: {
        ...empty,
        albumGroups: [
          {
            kind: 'albumGroup' as const,
            groupKey: 'album',
            displayName: 'Album',
            trackCount: 3,
            variants: [
              { album: 'Album', count: 1, artists: [], tracks: [keep] },
              { album: ' Album ', count: 1, artists: [], tracks: [apply] },
              { album: 'album', count: 2, artists: [], tracks: [changed, gone] }
            ]
          }
        ]
      }
    }
  }
  vi.mocked(getCollectionHealthSnapshot).mockReturnValue(snapshot)
  vi.mocked(notifyCollectionHealthTracksChanged).mockReturnValue(snapshot)
  const tracks: LibraryTrack[] = [apply, changed].map((hit, index) => ({
    ...hit,
    absFilePath: hit.filePath,
    album: index === 0 ? ' Album ' : 'album',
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
  const revision = fileRevision(await stat(apply.filePath))
  const changedRevision = fileRevision(await stat(changed.filePath))
  const detail = { filePath: apply.filePath, fileName: apply.fileName, fileExtension: '.flac' }
  vi.mocked(readTrackMetadataForEdit)
    .mockResolvedValueOnce({
      ...detail,
      album: ' Album ',
      title: 'Keep this title',
      editRevision: revision
    })
    .mockResolvedValueOnce({
      ...detail,
      filePath: changed.filePath,
      album: 'Different album',
      editRevision: changedRevision
    })
  vi.mocked(updateTrackMetadata).mockResolvedValue({
    songInfo: { filePath: apply.filePath, album: 'Album' } as ISongInfo,
    detail: { ...detail, album: 'Album' },
    libraryUpdateFailed: true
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
  vi.mocked(upsertSongCacheEntry).mockResolvedValue(true)
  const response = await unifyAlbumTags({
    requestId: 4,
    groupKey: 'album',
    album: ' Album ',
    tracks: [apply, changed, gone].map(({ listRoot, filePath }, index) => ({
      listRoot,
      filePath,
      expectedAlbum: index === 0 ? ' Album ' : 'album'
    }))
  })
  expect(updateTrackMetadata).toHaveBeenCalledExactlyOnceWith(
    { filePath: apply.filePath, album: 'Album', editRevision: revision },
    expect.objectContaining({
      assertCurrent: expect.any(Function),
      verifyStaged: expect.any(Function)
    })
  )
  expect(response?.failed).toEqual([
    { filePath: changed.filePath, error: 'REVIEW_CHANGED' },
    { filePath: gone.filePath, error: 'REVIEW_CHANGED' }
  ])
  expect(response?.libraryUpdateFailed).toEqual([apply.filePath])
  expect(response?.updates).toEqual([
    { song: { filePath: apply.filePath, album: 'Album' } },
    { song: { filePath: changed.filePath, album: 'Different album' } }
  ])
  expect(tracks.map((track) => track.album)).toEqual(['Album', 'Different album'])
  const options = vi.mocked(upsertSongCacheEntry).mock.calls[0][4]
  expect(options?.shouldPersist?.()).toBe(true)
  expect(options?.decide?.(cached)).toEqual({
    info: { ...cached.info, album: 'Different album' }
  })
})
