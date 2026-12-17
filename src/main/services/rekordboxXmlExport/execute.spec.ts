import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DOMParser } from '@xmldom/xmldom'
import { beforeEach, expect, it, vi } from 'vitest'
import store from '../../store'
import type { RekordboxXmlExportRequest } from '../../../shared/rekordboxXmlExport'
import {
  protectSetReferencedFilesForDeletion,
  removeSetItemsByIdsWithCustodyCleanup
} from '../../ipc/setListHandlers'
import { listSetItemsByIds } from '../../setListDb'
import { moveFileToRecycleBin } from '../../recycleBinService'
import { resolveLibraryPath } from '../../utils'
import { scanSongListOffMainThread } from '../songListScanWorker'
import { requestCancelRekordboxXmlExport, runRekordboxXmlExportJob } from './execute'

vi.mock('electron', () => ({ app: { getVersion: () => '1' } }))
vi.mock('../../store', () => ({
  default: { databaseDir: process.cwd(), settingConfig: { audioExt: ['.wav'] } }
}))
vi.mock('../../log', () => ({ log: { error: vi.fn() }, getLogPath: () => '' }))
vi.mock('../../utils', () => ({ resolveLibraryPath: vi.fn() }))
vi.mock('../globalSongSearch', () => ({ markGlobalSongSearchDirty: vi.fn() }))
vi.mock('../playlistTrackNumbers', () => ({ compactSongListTrackNumbersByFilePaths: vi.fn() }))
vi.mock('../metadataEditor', () => ({ readTrackMetadata: async () => null }))
vi.mock('../songListScanWorker', () => ({ scanSongListOffMainThread: vi.fn() }))
vi.mock('../sharedSongHotCues', () => ({ loadSharedSongHotCueDefinition: async () => null }))
vi.mock('../sharedSongMemoryCues', () => ({ loadSharedSongMemoryCueDefinition: async () => null }))
vi.mock('../../recycleBinService', () => ({ moveFileToRecycleBin: vi.fn() }))
vi.mock('../../setListDb', () => ({ listSetItemsByIds: vi.fn() }))
vi.mock('../../ipc/setListHandlers', () => ({
  protectSetReferencedFilesForDeletion: vi.fn(async (paths: string[]) => ({
    protectedFiles: [],
    unprotectedFiles: paths
  })),
  removeSetItemsByIdsWithCustodyCleanup: vi.fn()
}))

const createTestRoot = async (prefix: string) =>
  realpath(await mkdtemp(path.join(tmpdir(), prefix)))

beforeEach(() => vi.clearAllMocks())

const selectedRequest = (root: string, source: string): RekordboxXmlExportRequest => ({
  jobId: 'selected',
  targetRootDir: root,
  exportDirName: 'Output',
  xmlFileName: 'list.xml',
  xmlPlaylistName: 'Playlist',
  mode: 'copy',
  sourceLibraryName: 'FilterLibrary',
  source: {
    kind: 'selected-tracks',
    songListUUID: 'list',
    tracks: [{ filePath: source }]
  }
})

it('stops a whole-playlist export when the disk scan returns only some tracks', async () => {
  const root = await createTestRoot('frkb-xml-incomplete-')
  const first = path.join(root, 'first.wav')
  try {
    await writeFile(first, 'audio')
    vi.mocked(resolveLibraryPath).mockReturnValueOnce({
      absPath: root,
      mappedPath: 'library/FilterLibrary/Playlist'
    })
    vi.mocked(scanSongListOffMainThread).mockResolvedValueOnce({
      scanData: [{ filePath: first }],
      perf: { skippedCount: 1, failedCount: 0 }
    } as Awaited<ReturnType<typeof scanSongListOffMainThread>>)
    const result = await runRekordboxXmlExportJob({
      request: {
        jobId: 'incomplete',
        targetRootDir: root,
        exportDirName: 'Playlist',
        xmlFileName: 'list.xml',
        xmlPlaylistName: 'Playlist',
        mode: 'move',
        sourceLibraryName: 'FilterLibrary',
        source: {
          kind: 'playlist',
          songListPath: 'library/FilterLibrary/Playlist',
          songListUUID: 'list',
          playlistName: 'Playlist'
        }
      },
      control: { cancelled: false }
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.summary.errorCode, result.summary.errorMessage).toBe('PLAYLIST_SCAN_INCOMPLETE')
    }
    expect(await readdir(root)).toEqual(['first.wav'])
    expect(moveFileToRecycleBin).not.toHaveBeenCalled()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('writes independent, ordered mixed SET exports with playable paths and per-entry cues', async () => {
  const root = await createTestRoot('frkb-xml-')
  try {
    const cached = path.join(root, 'cached.mp3')
    const local = path.join(root, 'local.wav')
    await Promise.all([writeFile(cached, 'cached'), writeFile(local, 'local')])
    const track = { filePath: cached, displayName: '中文 #50% & 🎧', artist: 'A\u0001&B' }
    const request: RekordboxXmlExportRequest = {
      jobId: 'first',
      targetRootDir: root,
      exportDirName: '混合 SET',
      xmlFileName: 'set.xml',
      xmlPlaylistName: '混合 SET',
      mode: 'copy',
      sourceLibraryName: 'SetLibrary',
      source: {
        kind: 'selected-tracks',
        songListUUID: 'set',
        tracks: [
          { ...track, setItemId: 'c', playlistTrackNumber: 3, memoryCues: [{ sec: 12 }] },
          { filePath: local, setItemId: 'b', playlistTrackNumber: 2 },
          { ...track, setItemId: 'a', playlistTrackNumber: 1, hotCues: [{ slot: 0, sec: 4 }] }
        ]
      }
    }
    const jobs = await Promise.all(
      ['first', 'second'].map((jobId) =>
        runRekordboxXmlExportJob({ request: { ...request, jobId }, control: { cancelled: false } })
      )
    )
    const dirs = new Set<string>()
    for (const job of jobs) {
      if (!job.ok) throw new Error(job.summary.errorMessage)
      dirs.add(job.summary.exportDirPath)
      const xml = await readFile(job.summary.xmlPath, 'utf8')
      const doc = new DOMParser().parseFromString(xml, 'application/xml')
      const tracks = Array.from(doc.getElementsByTagName('TRACK'))
      const collection = tracks.filter((el) => el.hasAttribute('TrackID'))
      expect(collection.map((el) => el.getAttribute('TrackID'))).toEqual(['1', '2', '3'])
      expect(
        tracks.filter((el) => el.hasAttribute('Key')).map((el) => el.getAttribute('Key'))
      ).toEqual(['1', '2', '3'])
      expect(collection[0].getAttribute('Artist')).toBe('A&B')
      expect(collection[0].getAttribute('Name')).toBe(track.displayName)
      const paths = collection.map((el) => fileURLToPath(el.getAttribute('Location')!))
      expect(new Set(paths).size).toBe(3)
      expect(paths.every((p) => path.dirname(p) === job.summary.exportDirPath)).toBe(true)
      expect(await Promise.all(paths.map((p) => readFile(p, 'utf8')))).toEqual([
        'cached',
        'local',
        'cached'
      ])
      expect(
        collection.map((el) =>
          Array.from(el.getElementsByTagName('POSITION_MARK')).map((mark) => [
            mark.getAttribute('Num'),
            mark.getAttribute('Start')
          ])
        )
      ).toEqual([[['0', '4']], [], [['-1', '12']]])
    }
    expect(dirs.size).toBe(2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps the completed XML and every audio file if moving the second source fails', async () => {
  const root = await createTestRoot('frkb-move-')
  const first = path.join(root, 'first.wav')
  const second = path.join(root, 'second.wav')
  try {
    await Promise.all([writeFile(first, 'first audio'), writeFile(second, 'second audio')])
    vi.mocked(moveFileToRecycleBin)
      .mockImplementationOnce(async (srcPath) => {
        await rename(srcPath, path.join(root, 'recycled.wav'))
        return { status: 'moved', srcPath }
      })
      .mockResolvedValueOnce({ status: 'failed', srcPath: second, error: 'source busy' })
    let cleanupReported = false
    const response = await runRekordboxXmlExportJob({
      control: { cancelled: false },
      reportProgress: (progress) => {
        if (progress.titleKey !== 'rekordboxXmlExport.movingTracks') return
        cleanupReported = true
        expect(progress).toMatchObject({ cancelable: false, noProgress: true })
        expect(requestCancelRekordboxXmlExport('move-failure')).toBe(false)
      },
      request: {
        jobId: 'move-failure',
        mode: 'move',
        sourceLibraryName: 'FilterLibrary',
        targetRootDir: root,
        exportDirName: 'Output',
        xmlFileName: 'set.xml',
        xmlPlaylistName: 'Set',
        source: {
          kind: 'selected-tracks',
          songListUUID: 'set',
          tracks: [
            { filePath: first, displayName: 'First', setItemId: '1', playlistTrackNumber: 1 },
            { filePath: second, displayName: 'Second', setItemId: '2', playlistTrackNumber: 2 }
          ]
        }
      }
    })
    expect(cleanupReported).toBe(true)
    const output = path.join(root, 'Output')
    expect(response).toMatchObject({
      ok: false,
      summary: {
        errorCode: 'SOURCE_CLEANUP_FAILED',
        rolledBack: false,
        libraryChanged: null,
        retainedExportDir: output
      }
    })
    expect(await readFile(path.join(output, 'First.wav'), 'utf8')).toBe('first audio')
    expect(await readFile(path.join(output, 'Second.wav'), 'utf8')).toBe('second audio')
    expect(await readFile(path.join(output, 'set.xml'), 'utf8')).toContain('Second')
    expect(await readFile(second, 'utf8')).toBe('second audio')
    expect(await readFile(path.join(root, 'recycled.wav'), 'utf8')).toBe('first audio')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('honors cancellation before source cleanup and removes the staged export', async () => {
  const root = await createTestRoot('frkb-cancel-')
  try {
    const source = path.join(root, 'original.wav')
    await writeFile(source, 'source audio')
    const response = await runRekordboxXmlExportJob({
      control: { cancelled: false },
      request: {
        jobId: 'cancel-at-xml',
        mode: 'move',
        sourceLibraryName: 'FilterLibrary',
        targetRootDir: root,
        exportDirName: 'Output',
        xmlFileName: 'set.xml',
        xmlPlaylistName: 'Demo',
        source: {
          kind: 'selected-tracks',
          songListUUID: 'set',
          tracks: [{ filePath: source, setItemId: '1' }]
        }
      },
      reportProgress: (progress) => {
        if (progress.titleKey === 'rekordboxXmlExport.buildingXml') {
          expect(progress.cancelable).toBe(true)
          expect(requestCancelRekordboxXmlExport('cancel-at-xml')).toBe(true)
        }
      }
    })
    expect(response).toMatchObject({
      ok: false,
      summary: { cancelled: true, rolledBack: true, libraryChanged: false }
    })
    expect(await readFile(source, 'utf8')).toBe('source audio')
    expect(await readdir(root)).toEqual(['original.wav'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('refuses a destination that points into the music library or no longer exists', async () => {
  const root = await createTestRoot('frkb-xml-target-')
  const source = path.join(root, 'source.wav')
  const library = path.join(root, 'library')
  const alias = path.join(root, 'library-alias')
  const initialLibrary = store.databaseDir
  try {
    await mkdir(library)
    await writeFile(source, 'audio')
    await symlink(library, alias, process.platform === 'win32' ? 'junction' : 'dir')
    store.databaseDir = library
    for (const [targetRootDir, errorCode] of [
      [alias, 'TARGET_INSIDE_LIBRARY'],
      [path.join(root, 'unmounted'), 'TARGET_UNAVAILABLE']
    ]) {
      const result = await runRekordboxXmlExportJob({
        request: { ...selectedRequest(root, source), targetRootDir },
        control: { cancelled: false }
      })
      expect(result).toMatchObject({ ok: false, summary: { errorCode } })
    }
    expect(await readdir(library)).toEqual([])
    expect(await readdir(root)).not.toContain('unmounted')
  } finally {
    store.databaseDir = initialLibrary
    await rm(root, { recursive: true, force: true })
  }
})

it.skipIf(process.platform === 'win32')(
  'exports an independent audio file when a source path is a link',
  async () => {
    const root = await createTestRoot('frkb-xml-link-')
    const source = path.join(root, 'source.wav')
    const alias = path.join(root, 'alias.wav')
    try {
      await writeFile(source, 'audio')
      await symlink(source, alias, 'file')
      const result = await runRekordboxXmlExportJob({
        request: selectedRequest(root, alias),
        control: { cancelled: false }
      })
      if (!result.ok) throw new Error(result.summary.errorMessage)
      await rm(source)
      expect((await lstat(result.summary.exportedFilePaths[0])).isFile()).toBe(true)
      expect(await readFile(result.summary.exportedFilePaths[0], 'utf8')).toBe('audio')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)

it('keeps another process’ destination files intact during a collision and rollback', async () => {
  const root = await createTestRoot('frkb-xml-destination-')
  const source = path.join(root, 'source.wav')
  const destination = path.join(root, 'Output')
  const existingTrack = path.join(destination, 'source.wav')
  const existingXml = path.join(destination, 'list.xml')
  try {
    await writeFile(source, 'audio')
    const result = await runRekordboxXmlExportJob({
      request: selectedRequest(root, source),
      control: { cancelled: false },
      reportProgress: async (progress) => {
        if (progress.titleKey === 'rekordboxXmlExport.copyingTracks' && progress.now === 0) {
          await writeFile(existingTrack, 'another track')
        }
        if (progress.titleKey === 'rekordboxXmlExport.buildingXml') {
          expect(await readFile(path.join(destination, 'source (1).wav'), 'utf8')).toBe('audio')
          await writeFile(existingXml, 'another playlist')
        }
      }
    })
    expect(result).toMatchObject({
      ok: false,
      summary: { rolledBack: false, libraryChanged: false }
    })
    expect((await readdir(destination)).sort()).toEqual(['list.xml', 'source.wav'])
    expect(await readFile(existingTrack, 'utf8')).toBe('another track')
    expect(await readFile(existingXml, 'utf8')).toBe('another playlist')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('leaves a replaced source alone instead of moving it after exporting the old version', async () => {
  const root = await createTestRoot('frkb-xml-replaced-')
  const source = path.join(root, 'source.wav')
  const oldSource = path.join(root, 'old.wav')
  try {
    await writeFile(source, 'old audio')
    const result = await runRekordboxXmlExportJob({
      request: { ...selectedRequest(root, source), mode: 'move' },
      control: { cancelled: false },
      reportProgress: async (progress) => {
        if (progress.titleKey === 'rekordboxXmlExport.buildingXml') {
          await rename(source, oldSource)
          await writeFile(source, 'new audio')
        }
      }
    })
    expect(result).toMatchObject({
      ok: false,
      summary: { rolledBack: true, libraryChanged: false }
    })
    expect(await readFile(source, 'utf8')).toBe('new audio')
    expect(await readFile(oldSource, 'utf8')).toBe('old audio')
    expect(await readdir(root)).not.toContain('Output')
    expect(moveFileToRecycleBin).not.toHaveBeenCalled()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('removes only the exported SET membership and preserves the referenced file', async () => {
  const root = await createTestRoot('frkb-xml-set-ref-')
  const source = path.join(root, 'shared.wav')
  const record = {
    id: 'selected-item',
    playlistUuid: 'set',
    filePath: source,
    sortOrder: 1,
    createdAtMs: 0
  }
  try {
    await writeFile(source, 'audio still shared')
    vi.mocked(listSetItemsByIds).mockReturnValue([record])
    vi.mocked(removeSetItemsByIdsWithCustodyCleanup).mockResolvedValue(1)
    const request: RekordboxXmlExportRequest = {
      ...selectedRequest(root, source),
      mode: 'move',
      sourceLibraryName: 'SetLibrary',
      source: {
        kind: 'selected-tracks',
        songListUUID: 'set',
        tracks: [{ filePath: source, setItemId: record.id }]
      }
    }
    const result = await runRekordboxXmlExportJob({ request, control: { cancelled: false } })
    expect(result).toMatchObject({ ok: true, summary: { removedSetItemIds: [record.id] } })
    expect(removeSetItemsByIdsWithCustodyCleanup).toHaveBeenCalledWith([record.id])
    expect(await readFile(source, 'utf8')).toBe('audio still shared')
    expect(moveFileToRecycleBin).not.toHaveBeenCalled()
    expect(protectSetReferencedFilesForDeletion).not.toHaveBeenCalled()

    vi.mocked(listSetItemsByIds).mockReturnValue([{ ...record, playlistUuid: 'other-set' }])
    const stale = await runRekordboxXmlExportJob({ request, control: { cancelled: false } })
    expect(stale).toMatchObject({ ok: false, summary: { libraryChanged: false } })
    expect(removeSetItemsByIdsWithCustodyCleanup).toHaveBeenCalledTimes(1)
    expect(await readdir(root)).not.toContain('Output (1)')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('validates per-track setPlaylistUuid when moving tracks from a cross-SET smart playlist', async () => {
  const root = await createTestRoot('frkb-xml-smart-set-move-')
  const first = path.join(root, 'first.wav')
  const second = path.join(root, 'second.wav')
  const records = [
    { id: 'set-item-a', playlistUuid: 'set-a', filePath: first, sortOrder: 1, createdAtMs: 0 },
    { id: 'set-item-b', playlistUuid: 'set-b', filePath: second, sortOrder: 2, createdAtMs: 0 }
  ]
  try {
    await Promise.all([writeFile(first, 'audio-a'), writeFile(second, 'audio-b')])
    vi.mocked(listSetItemsByIds).mockReturnValue(records)
    vi.mocked(removeSetItemsByIdsWithCustodyCleanup).mockResolvedValue(2)
    const request: RekordboxXmlExportRequest = {
      ...selectedRequest(root, first),
      mode: 'move',
      sourceLibraryName: 'SetLibrary',
      source: {
        kind: 'selected-tracks',
        songListUUID: 'saved-filter:cross-set',
        tracks: [
          { filePath: first, setItemId: 'set-item-a', setPlaylistUuid: 'set-a' },
          { filePath: second, setItemId: 'set-item-b', setPlaylistUuid: 'set-b' }
        ]
      }
    }
    const result = await runRekordboxXmlExportJob({ request, control: { cancelled: false } })
    expect(result).toMatchObject({
      ok: true,
      summary: { removedSetItemIds: ['set-item-a', 'set-item-b'] }
    })
    expect(removeSetItemsByIdsWithCustodyCleanup).toHaveBeenCalledWith(['set-item-a', 'set-item-b'])

    vi.mocked(listSetItemsByIds).mockReturnValue([
      records[0],
      { ...records[1], playlistUuid: 'wrong-set' }
    ])
    const mismatched = await runRekordboxXmlExportJob({ request, control: { cancelled: false } })
    expect(mismatched).toMatchObject({ ok: false, summary: { libraryChanged: false } })
    expect(removeSetItemsByIdsWithCustodyCleanup).toHaveBeenCalledTimes(1)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('can cancel before file preparation starts', async () => {
  const root = await createTestRoot('frkb-xml-preparing-')
  try {
    const result = await runRekordboxXmlExportJob({
      request: selectedRequest(root, path.join(root, 'absent.wav')),
      control: { cancelled: false },
      reportProgress: (progress) => {
        if (!progress.dismiss) {
          expect(progress).toMatchObject({ cancelable: true, noProgress: true })
          expect(requestCancelRekordboxXmlExport('selected')).toBe(true)
        }
      }
    })
    expect(result).toMatchObject({ ok: false, summary: { cancelled: true, rolledBack: true } })
    expect(await readdir(root)).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('exports Rekordbox XML Rating and Colour attributes when rating and colorId are present', async () => {
  const root = await createTestRoot('frkb-xml-attributes-')
  const first = path.join(root, 'rated.wav')
  const second = path.join(root, 'plain.wav')
  try {
    await writeFile(first, 'audio-1')
    await writeFile(second, 'audio-2')
    const result = await runRekordboxXmlExportJob({
      request: {
        jobId: 'attrs',
        targetRootDir: root,
        exportDirName: 'Out',
        xmlFileName: 'out.xml',
        xmlPlaylistName: 'Rated',
        mode: 'copy',
        sourceLibraryName: 'FilterLibrary',
        source: {
          kind: 'selected-tracks',
          songListUUID: 'list',
          tracks: [
            { filePath: first, displayName: 'Rated Track', rating: 5, colorId: 1 },
            { filePath: second, displayName: 'Plain Track', rating: 0, colorId: 0 }
          ]
        }
      },
      control: { cancelled: false }
    })
    expect(result.ok).toBe(true)
    const xml = await readFile(path.join(root, 'Out', 'out.xml'), 'utf8')
    const doc = new DOMParser().parseFromString(xml, 'text/xml')
    const tracks = Array.from(doc.getElementsByTagName('TRACK'))
    const ratedNode = tracks.find((node) => node.getAttribute('Name') === 'Rated Track')
    const plainNode = tracks.find((node) => node.getAttribute('Name') === 'Plain Track')
    expect(ratedNode?.getAttribute('Rating')).toBe('255')
    expect(ratedNode?.getAttribute('Colour')).toBe('0xFF007F')
    expect(plainNode?.hasAttribute('Rating')).toBe(false)
    expect(plainNode?.hasAttribute('Colour')).toBe(false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
