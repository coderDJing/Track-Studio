import { mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DOMParser } from '@xmldom/xmldom'
import { expect, it, vi } from 'vitest'
import type { RekordboxXmlExportRequest } from '../../../shared/rekordboxXmlExport'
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
vi.mock('../../setListDb', () => ({ removeSetItemsByIds: vi.fn() }))
vi.mock('../../ipc/setListHandlers', () => ({ protectSetReferencedFilesForDeletion: vi.fn() }))

it('stops a whole-playlist export when the disk scan returns only some tracks', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'frkb-xml-incomplete-'))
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
  const root = await mkdtemp(path.join(tmpdir(), 'frkb-xml-'))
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
  const root = await mkdtemp(path.join(tmpdir(), 'frkb-move-'))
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
        sourceLibraryName: 'SetLibrary',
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
  const root = await mkdtemp(path.join(tmpdir(), 'frkb-cancel-'))
  try {
    const source = path.join(root, 'original.wav')
    await writeFile(source, 'source audio')
    const response = await runRekordboxXmlExportJob({
      control: { cancelled: false },
      request: {
        jobId: 'cancel-at-xml',
        mode: 'move',
        sourceLibraryName: 'SetLibrary',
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
