// Run: pnpm exec vitest run src/main/ipc/setListHealth.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildNeteasePendingPath } from '../../shared/netease'
import { createSongBeatGridMapV2FromFixedGrid } from '../../shared/songBeatGridMapV2'
import { buildWaveformSurfaceCacheDataFromUnifiedDisplay } from '../../shared/waveformSurfaceCache'
import { closeLibraryDb, initLibraryDb, type SqliteDatabase } from '../libraryDb'
import { upsertWaveformSurfaceCacheEntry } from '../libraryCacheDb'
import { appendSetItems, listSetItemsByPlaylist } from '../setListDb'
import store from '../store'
import * as scan from '../services/scanSongs'
import * as cache from '../services/setListCachedSongScan'
import { createPackageWaveformFixture } from '../services/setPackage/waveformTestFixtures'
import { loadSetPlaylistSongs, registerSetListHandlers } from './setListHandlers'

type LoadItems = (
  event: unknown,
  uuid: string,
  options?: { healthCheck?: boolean; requireComplete?: boolean }
) => ReturnType<typeof loadSetPlaylistSongs>

let loadItems: LoadItems
vi.mock('electron', () => ({
  app: {
    getVersion: () => '0.0.0-test',
    isPackaged: false,
    getPath: () => os.tmpdir(),
    isReady: () => true,
    whenReady: () => Promise.resolve()
  },
  ipcMain: {
    handle(channel: string, handler: LoadItems) {
      if (channel === 'setList:load-items') loadItems = handler
    },
    on: () => {}
  },
  BrowserWindow: class {
    static getAllWindows() {
      return []
    }
  },
  screen: {},
  dialog: {},
  nativeImage: {},
  Notification: class {}
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../window/mainWindow', () => ({ default: { instance: null } }))
vi.mock('../log', () => ({ log: { error: vi.fn() } }))
vi.mock('../services/globalSongSearch', () => ({ markGlobalSongSearchDirty: () => {} }))
vi.mock('../services/libraryMerge/runtime', () => ({ assertLibraryMergeMutationAllowed: () => {} }))

const previousRoot = store.databaseDir
let root: string
let source: string
let db: SqliteDatabase

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-set-health-'))
  store.databaseDir = root
  source = path.join(root, 'library', 'House')
  await fs.mkdir(source, { recursive: true })
  const instance = initLibraryDb(root)
  if (!instance) throw new Error('temporary database unavailable')
  db = instance
  db.exec(`INSERT INTO library_nodes (uuid, parent_uuid, dir_name, node_type) VALUES
    ('root', NULL, 'library', 'root'), ('set', 'root', 'Set', 'setList'),
    ('house', 'root', 'House', 'songList'), ('other', 'root', 'Other', 'songList')`)
  registerSetListHandlers()
})

afterEach(async () => {
  vi.restoreAllMocks()
  closeLibraryDb()
  store.databaseDir = previousRoot
  await fs.rm(root, { recursive: true, force: true })
})

const addCache = async (filePath: string, info: Record<string, unknown>, stale = false) => {
  const stat = await fs.stat(filePath)
  db.prepare(
    'INSERT INTO song_cache (list_root, file_path, size, mtime_ms, info_json) VALUES (?, ?, ?, ?, ?)'
  ).run(
    source,
    filePath,
    stat.size + Number(stale),
    stat.mtimeMs,
    JSON.stringify({ filePath, ...info })
  )
}

describe('setList:load-items health checks', () => {
  it('checks duplicate waveforms at the current file location and skips missing or pending files', async () => {
    const track = path.join(source, 'A.mp3')
    await fs.writeFile(track, 'fixture')
    const grid = createSongBeatGridMapV2FromFixedGrid({
      bpm: 128,
      firstBeatMs: 125,
      downbeatBeatOffset: 0,
      source: 'manual'
    })
    await addCache(track, { title: 'Cached title', beatGridMap: grid, key: '8A' })
    const surfaces = buildWaveformSurfaceCacheDataFromUnifiedDisplay(createPackageWaveformFixture())
    if (!surfaces) throw new Error('waveform fixture missing')
    expect(
      await upsertWaveformSurfaceCacheEntry(source, track, await fs.stat(track), surfaces)
    ).toBe(true)
    const items = appendSetItems('set', [
      { filePath: track, originPlaylistUuid: 'house' },
      { filePath: track, originPlaylistUuid: 'other' },
      { filePath: track, originPlaylistUuid: 'other' },
      { filePath: path.join(source, 'missing.mp3') },
      { filePath: buildNeteasePendingPath('42') }
    ])
    db.prepare('UPDATE set_items SET sort_order = sort_order + 1').run()
    const changes = db.prepare('SELECT total_changes() AS count')
    const before = changes.get()
    const comments = vi.spyOn(cache, 'readMissingSetComments')
    const result = await loadItems({}, 'set', { healthCheck: true })
    expect(result.songListUUID).toBe('set')
    expect(result.scanData.map((song) => song.setItemId)).toEqual(items.map((item) => item.id))
    expect(result.scanData[0]).toMatchObject({
      title: 'Cached title',
      beatGridMap: grid,
      key: '8A'
    })
    expect(result.scanData[3].fileMissing).toBe(true)
    expect(result.scanData[4].neteasePendingDownload).toBe(true)
    expect(result.scanData[4].fileMissing).toBeFalsy()
    expect(result.scanData.slice(0, 3).map((song) => song.waveformPreviewListRoot)).toEqual([
      source,
      source,
      source
    ])
    expect(result.missingWaveformItemIds).toEqual([])
    expect(comments).not.toHaveBeenCalled()
    expect(changes.get()).toEqual(before)
  })

  it('uses the same absolute path for missing entries stored in either path format', async () => {
    const absolute = path.join(source, 'gone.wav')
    appendSetItems('set', [{ filePath: 'House/gone.wav' }, { filePath: absolute }])
    const { scanData } = await loadItems({}, 'set', { healthCheck: true })
    expect(scanData.map((song) => song.filePath)).toEqual([absolute, absolute])
    expect(scanData.every((song) => song.fileMissing)).toBe(true)
  })

  it('uses valid partial analysis, keeps a snapshot only without cache evidence and skips tag scans', async () => {
    const paths = ['partial.mp3', 'snapshot.mp3', 'changed.mp3'].map((name) =>
      path.join(source, name)
    )
    await Promise.all(paths.map((file) => fs.writeFile(file, 'fixture')))
    await addCache(paths[0], { analysisOnly: true, key: '8A', beatGridStatus: 'no-bpm' })
    await addCache(paths[2], { title: 'Old', key: '10A' }, true)
    const items = appendSetItems(
      'set',
      paths.map((filePath) => ({ filePath, originPlaylistUuid: 'house', analysis: { key: '4B' } }))
    )
    const scanFiles = vi.spyOn(scan, 'scanSongList')
    const changes = db.prepare('SELECT total_changes() AS count')
    const before = changes.get()
    const result = await loadItems({}, 'set', { healthCheck: true })
    expect(result.scanData.map((song) => song.key)).toEqual(['8A', '4B', undefined])
    expect(result.scanData[0].beatGridStatus).toBe('no-bpm')
    expect(result.scanData.some((song) => song.fileMissing)).toBe(false)
    expect(result.missingWaveformItemIds).toEqual(items.map((item) => item.id))
    expect(scanFiles).not.toHaveBeenCalled()
    expect(changes.get()).toEqual(before)
  })

  it('distinguishes an empty list from a failed cache read', async () => {
    await expect(loadItems({}, 'set', { healthCheck: true })).resolves.toEqual({
      scanData: [],
      songListUUID: 'set',
      missingWaveformItemIds: []
    })
    const filePath = path.join(source, 'track.mp3')
    await fs.writeFile(filePath, 'fixture')
    appendSetItems('set', [{ filePath }])
    db.exec('DROP TABLE song_cache')
    await expect(
      loadItems({}, 'set', { healthCheck: true, requireComplete: false })
    ).rejects.toThrow()
  })

  it('uses the current cache root without a known source and never cleans a stale waveform', async () => {
    const filePath = path.join(root, 'external.mp3')
    await fs.writeFile(filePath, 'fixture')
    await addCache(filePath, { title: 'External', key: '8A' })
    const [item] = appendSetItems('set', [{ filePath }])
    const surfaces = buildWaveformSurfaceCacheDataFromUnifiedDisplay(createPackageWaveformFixture())
    if (!surfaces) throw new Error('waveform fixture missing')
    expect(
      await upsertWaveformSurfaceCacheEntry(source, filePath, await fs.stat(filePath), surfaces)
    ).toBe(true)
    const read = () => loadItems({}, 'set', { healthCheck: true })
    await expect(read()).resolves.toMatchObject({ missingWaveformItemIds: [] })
    db.prepare('UPDATE waveform_surface_cache SET size = size + 1').run()
    const changes = db.prepare('SELECT total_changes() AS count')
    const before = changes.get()
    await expect(read()).resolves.toMatchObject({ missingWaveformItemIds: [item.id] })
    expect(changes.get()).toEqual(before)
    db.exec('DROP TABLE waveform_surface_cache')
    await expect(read()).rejects.toThrow()
  })

  it('preserves normal display loading, including snapshot updates and comment reads', async () => {
    const filePath = path.join(source, 'track.mp3')
    await fs.writeFile(filePath, 'fixture')
    await addCache(filePath, { title: 'Cached', key: '8A' })
    appendSetItems('set', [{ filePath, originPlaylistUuid: 'house' }])
    const comments = vi.spyOn(cache, 'readMissingSetComments').mockResolvedValue(new Map())
    const result = await loadItems({}, 'set')
    expect(result).not.toHaveProperty('missingWaveformItemIds')
    expect(result.scanData[0].key).toBe('8A')
    expect(comments).toHaveBeenCalledOnce()
    expect(listSetItemsByPlaylist('set')[0].analysisJson).toContain('8A')
  })
})
