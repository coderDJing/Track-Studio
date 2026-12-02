import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DOMParser } from '@xmldom/xmldom'
import { expect, it, vi } from 'vitest'
import type { RekordboxXmlExportRequest } from '../../../shared/rekordboxXmlExport'
import { runRekordboxXmlExportJob } from './execute'

vi.mock('electron', () => ({ app: { getVersion: () => '1' } }))
vi.mock('../../store', () => ({ default: { databaseDir: process.cwd() } }))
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
