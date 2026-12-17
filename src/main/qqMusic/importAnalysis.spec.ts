// Build the song-cache worker with pnpm run build before running this integration test.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { buildUnifiedDisplayWaveformDetailFromPersistedMixxx } from '@shared/unifiedDisplayWaveform'
import { buildWaveformSurfaceCacheDataFromUnifiedDisplay } from '@shared/waveformSurfaceCache'
import { initLibraryDb, closeLibraryDb } from '../libraryDb'
import { insertLibraryNode } from '../libraryTreeDb'
import {
  loadSongCacheEntry,
  upsertSongCacheEntry,
  upsertWaveformSurfaceCacheEntry,
  loadWaveformListPreviewCacheData,
  loadWaveformGlobalOverviewCacheData
} from '../libraryCacheDb'
import type { NeteaseImportResult } from '../netease/import'
import { registerQqMusicHandlers } from './ipc'
import { appendQqSet, fulfillQqSet } from './setPending'
import { appendSetCustodyItems } from '../services/appendSetCustodyItems'
import { getSetCustodyDirAbs } from '../services/setCustody'
import { resolveBundledFfmpegPath } from '../ffmpeg'
import store from '../store'
import { getQqDownloadRoot } from './downloadPath'

vi.mock('../workerPath', () => ({
  resolveMainWorkerPath: (_dirname: string, filename: string) =>
    path.resolve('out/main/workers', filename)
}))
vi.mock('electron', () => ({
  app: { getPath: () => '' },
  session: {},
  ipcMain: { on: vi.fn(), handle: vi.fn() },
  BrowserWindow: class {}
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))
vi.mock('../netease/library', () => ({}))
vi.mock('../libraryTreeWatcher', () => ({ beginLibraryTreeWatcherBulkOperation: () => () => {} }))
vi.mock('../services/globalSongSearch', () => ({ markGlobalSongSearchDirty: vi.fn() }))
vi.mock('../cloudSyncScheduler', () => ({ scheduleCuratedLibrarySyncAfterLocalChange: vi.fn() }))
vi.mock('../curatedArtistLibrary', () => ({ rememberCuratedArtistsForAddedTracks: async () => {} }))
vi.mock('../services/keyAnalysisQueue', () => ({ cancelKeyAnalysisForPaths: vi.fn() }))

const previousRoot = store.databaseDir
let root = ''
afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previousRoot
  if (root) await fs.rm(root, { recursive: true, force: true })
})

it.each(['FilterLibrary', 'CuratedLibrary', 'selected SET', 'playlist SET'])(
  'copies QQ analysis and waveforms into %s while keeping the download intact',
  async (route) => {
    const isSet = route.endsWith('SET')
    const library = isSet ? 'SetLibrary' : route
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-qq-import-analysis-'))
    store.databaseDir = root
    const songListPath = path.join('library', library, 'Target')
    const destination = path.join(root, songListPath)
    await fs.mkdir(destination, { recursive: true })
    expect(initLibraryDb(root)).toBeTruthy()
    insertLibraryNode({ uuid: 'root', parentUuid: null, dirName: 'library', nodeType: 'root' })
    insertLibraryNode({
      uuid: 'library',
      parentUuid: 'root',
      dirName: library,
      nodeType: 'library'
    })
    insertLibraryNode({
      uuid: 'target',
      parentUuid: 'library',
      dirName: 'Target',
      nodeType: isSet ? 'setList' : 'songList'
    })
    const mid = '00123456789abc'
    const source = getQqDownloadRoot(root)
    const file = path.join(source, mid, mid + '.flac')
    await fs.mkdir(path.dirname(file), { recursive: true })
    execFileSync(resolveBundledFfmpegPath(), [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=duration=1',
      file
    ])
    const stat = await fs.stat(file)
    const bytes = await fs.readFile(file)
    await fs.writeFile(
      path.join(path.dirname(file), 'track.json'),
      JSON.stringify({
        mid,
        format: 'flac',
        bytes: stat.size,
        title: 'Track',
        artist: 'Artist',
        album: '',
        seconds: 1
      })
    )
    const info = {
      filePath: file,
      fileName: path.basename(file),
      fileFormat: 'FLAC',
      cover: null,
      title: 'Track',
      artist: 'Artist',
      album: undefined,
      duration: '00:01',
      genre: undefined,
      label: undefined,
      bitrate: undefined,
      container: 'FLAC',
      bpm: 126,
      key: '8A'
    }
    expect(
      await upsertSongCacheEntry(source, file, { size: stat.size, mtimeMs: stat.mtimeMs, info })
    ).toBe(true)
    const band = { left: Uint8Array.of(25, 96), right: Uint8Array.of(30, 102) }
    const detail = buildUnifiedDisplayWaveformDetailFromPersistedMixxx({
      duration: 1,
      sampleRate: 44100,
      bands: { all: band, low: band, mid: band, high: band }
    })!
    const surfaces = buildWaveformSurfaceCacheDataFromUnifiedDisplay(detail)!
    expect(await upsertWaveformSurfaceCacheEntry(source, file, stat, surfaces)).toBe(true)
    const missing = '00123456789xyz'
    let copied: string
    if (route === 'selected SET') {
      const notify = vi.fn()
      const result = await appendQqSet('target', 'downloaded', [missing, mid, mid], notify)
      expect(result).toEqual({ added: 1, missing: 1, addedMids: [mid] })
      const ready = await fulfillQqSet('qqmusic-pending:downloaded:' + mid, notify)
      expect(ready.error).toBeUndefined()
      copied = ready.filePath!
    } else if (route === 'playlist SET') {
      const rows = await appendSetCustodyItems({ playlistUuid: 'target', items: [{ song: info }] })
      copied = rows[0].filePath
    } else {
      registerQqMusicHandlers(() => null)
      const handler = vi
        .mocked(ipcMain.handle)
        .mock.calls.find(([name]) => name === 'qqmusic:import')![1]
      const result: NeteaseImportResult = await handler({} as IpcMainInvokeEvent, {
        playlistId: 'downloaded',
        mids: [missing, mid, mid],
        songListPath,
        songListUUID: 'target',
        deduplicateMode: 'none'
      })
      expect(result).toMatchObject({
        total: 2,
        imported: 1,
        skippedUnavailable: 1,
        importedSongIds: [mid]
      })
      expect(result.errorSamples[0]).toContain(missing)
      copied = result.importedPaths[0]
      expect(path.dirname(copied)).toBe(destination)
    }
    for (const [listRoot, filePath] of [
      [source, file],
      [isSet ? getSetCustodyDirAbs() : destination, copied]
    ]) {
      expect(await fs.readFile(filePath)).toEqual(bytes)
      const entry = await loadSongCacheEntry(listRoot, filePath)
      expect(entry?.info).toMatchObject({
        filePath,
        fileName: path.basename(filePath),
        bpm: 126,
        key: '8A'
      })
      const currentStat = await fs.stat(filePath)
      const preview = await loadWaveformListPreviewCacheData(listRoot, filePath, currentStat)
      const overview = await loadWaveformGlobalOverviewCacheData(listRoot, filePath, currentStat)
      expect(preview?.detailPeakTop).toEqual(surfaces.listPreview.detailPeakTop)
      expect(overview?.overviewTop).toEqual(surfaces.globalOverview.overviewTop)
    }
  }
)
