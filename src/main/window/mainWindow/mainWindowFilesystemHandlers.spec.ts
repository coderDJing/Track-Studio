// Run: pnpm exec vitest run src/main/window/mainWindow/mainWindowFilesystemHandlers.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import fsExtra from 'fs-extra'
import os from 'node:os'
import path from 'node:path'
import type { FileSystemOperation } from '../../../shared/fileSystemOperation'

const ipcHandlers = new Map<string, (...args: unknown[]) => Promise<unknown>>()

vi.mock('electron', () => ({
  app: {
    getVersion: () => '0.0.0-test',
    isPackaged: false,
    quit: vi.fn(),
    getPath: () => os.tmpdir(),
    isReady: () => true,
    whenReady: () => Promise.resolve()
  },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => {
      ipcHandlers.set(channel, handler)
    },
    on: () => {}
  },
  BrowserWindow: class {
    static getAllWindows() {
      return []
    }
  },
  screen: {},
  shell: {},
  dialog: { showMessageBox: vi.fn() },
  nativeImage: {},
  Notification: class {}
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('./index', () => ({ default: { instance: null } }))
vi.mock('../mixtapeWindow', () => ({ isMixtapeWindowOpenByPlaylistId: () => false }))
vi.mock('../../services/globalSongSearch', () => ({ markGlobalSongSearchDirty: () => {} }))
vi.mock('../../services/libraryMerge/runtime', () => ({
  assertLibraryMergeMutationAllowed: () => {}
}))
vi.mock('../../cloudSyncScheduler', () => ({ scheduleCuratedLibrarySyncIfUnderCurated: () => {} }))
vi.mock('../../services/songCacheReadWorker', async () => {
  const { readSongCacheRows, readSongCacheTrackFieldRows } =
    await import('../../libraryCacheDb/songCacheRead')
  return {
    readSongCacheOffMainThread: async (...args: Parameters<typeof readSongCacheRows>) =>
      readSongCacheRows(...args),
    readSongCacheTrackFieldsOffMainThread: async (
      ...args: Parameters<typeof readSongCacheTrackFieldRows>
    ) => readSongCacheTrackFieldRows(...args)
  }
})

import { closeLibraryDb, initLibraryDb } from '../../libraryDb'
import { writeProbe } from '../../services/collectionHealth/store'
import { cleanOrphanDataOnStartup } from '../../services/orphanDataCleanup'
import {
  appendMixtapeItems,
  getMixtapeProjectMixMode,
  upsertMixtapeProjectMixMode
} from '../../mixtapeDb'
import { isMixtapeStudioProject } from '../../mixtapeProjectTempoDb'
import store from '../../store'
import { insertLibraryNode, loadLibraryNodes, syncLibraryTreeFromDisk } from '../../libraryTreeDb'
import { appendSetItems, listSetItemsByPlaylist } from '../../setListDb'
import {
  getRecycleBinRecord,
  listRecycleBinRecords,
  upsertRecycleBinRecord
} from '../../recycleBinDb'
import { restoreRecycleBinFile } from '../../recycleBinService'
import { loadSongCacheEntry } from '../../libraryCacheDb'
import * as playlistTrackNumbers from '../../services/playlistTrackNumbers'
import { registerMainWindowFilesystemHandlers } from './mainWindowFilesystemHandlers'

const previousDatabaseDir = store.databaseDir
const previousAudioExt = store.settingConfig.audioExt
let root = ''
let setLibraryUuid = ''

const createSet = async (uuid: string, parentUuid = setLibraryUuid, parentPath = 'SetLibrary') => {
  const rendererPath = `library/${parentPath}/${uuid}`
  await fs.mkdir(path.join(root, rendererPath), { recursive: true })
  insertLibraryNode({ uuid, parentUuid, dirName: uuid, nodeType: 'setList' })
  return rendererPath
}

const writeSong = async (relativePath: string) => {
  const filePath = path.join(root, 'library', relativePath)
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, 'test audio')
  return filePath
}

const operate = async (operation: FileSystemOperation) => {
  const handler = ipcHandlers.get('operateFileSystemChange')
  if (!handler) throw new Error('filesystem handler missing')
  return handler({}, [operation])
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-set-delete-'))
  store.databaseDir = root
  store.settingConfig.audioExt = ['.mp3']
  await fs.mkdir(path.join(root, 'library', 'SetLibrary'), { recursive: true })
  await fs.mkdir(path.join(root, 'library', 'MixtapeLibrary'), { recursive: true })
  if (!initLibraryDb(root)) throw new Error('test database did not open')
  await syncLibraryTreeFromDisk(root, {
    coreDirNames: {
      FilterLibrary: 'FilterLibrary',
      CuratedLibrary: 'CuratedLibrary',
      SetLibrary: 'SetLibrary',
      MixtapeLibrary: 'MixtapeLibrary',
      RecordingLibrary: 'RecordingLibrary',
      RecycleBin: 'RecycleBin'
    }
  })
  const setLibrary = loadLibraryNodes()?.find((node) => node.dirName === 'SetLibrary')
  if (!setLibrary) throw new Error('SET library missing')
  setLibraryUuid = setLibrary.uuid
  ipcHandlers.clear()
  registerMainWindowFilesystemHandlers(() => null)
})

afterEach(async () => {
  closeLibraryDb()
  store.databaseDir = previousDatabaseDir
  store.settingConfig.audioExt = previousAudioExt
  await fs.rm(root, { recursive: true, force: true })
})

it('initializes new Mixtapes in Studio without converting a legacy project', async () => {
  const parent = loadLibraryNodes()?.find((node) => node.dirName === 'MixtapeLibrary')
  if (!parent) throw new Error('Mixtape library missing')
  insertLibraryNode({
    uuid: 'legacy-mix',
    parentUuid: parent.uuid,
    dirName: 'legacy-mix',
    nodeType: 'mixtapeList'
  })
  upsertMixtapeProjectMixMode('legacy-mix', 'stem')

  expect(
    await operate({
      type: 'create',
      path: 'library/MixtapeLibrary/new-studio-mix',
      uuid: 'new-studio-mix',
      nodeType: 'mixtapeList'
    })
  ).toMatchObject({ success: true })
  expect(isMixtapeStudioProject('new-studio-mix')).toBe(true)
  expect(getMixtapeProjectMixMode('new-studio-mix')).toBe('eq')
  expect(isMixtapeStudioProject('legacy-mix')).toBe(false)
  expect(getMixtapeProjectMixMode('legacy-mix')).toBe('stem')
})

it('reports a SET creation conflict instead of claiming a new UUID was saved', async () => {
  const setPath = await createSet('existing-set')
  const result = await operate({
    type: 'create',
    path: setPath,
    uuid: 'optimistic-set',
    nodeType: 'setList'
  })
  expect(result).toMatchObject({ success: false })
  expect(loadLibraryNodes()?.find((node) => node.uuid === 'existing-set')?.nodeType).toBe('setList')
  expect(loadLibraryNodes()?.some((node) => node.uuid === 'optimistic-set')).toBe(false)
  expect(await fs.stat(path.join(root, setPath)).then((stat) => stat.isDirectory())).toBe(true)
})

it('persists a new SET as the requested UUID before returning success', async () => {
  const setPath = 'library/SetLibrary/New Set'
  const result = await operate({
    type: 'create',
    path: setPath,
    uuid: 'new-set',
    nodeType: 'setList'
  })
  expect(result).toMatchObject({ success: true })
  expect(loadLibraryNodes()?.find((node) => node.uuid === 'new-set')).toMatchObject({
    parentUuid: setLibraryUuid,
    nodeType: 'setList',
    dirName: 'New Set'
  })
  expect((await fs.stat(path.join(root, setPath))).isDirectory()).toBe(true)
})

it('checks playlist identity on disk and keeps UUID-only directory checks SET-specific', async () => {
  const { registerLibraryMaintenanceHandlers } =
    await import('../../ipc/libraryMaintenanceHandlers')
  registerLibraryMaintenanceHandlers()
  const exists = ipcHandlers.get('dirPathExists')!
  const playlistPath = 'library/CuratedLibrary/Weekend'
  await writeSong('CuratedLibrary/Weekend/track.mp3')
  await syncLibraryTreeFromDisk(root)
  const playlist = loadLibraryNodes()?.find((node) => node.dirName === 'Weekend')
  if (!playlist) throw new Error('curated playlist missing')
  const setPath = await createSet('listening-set')

  expect(await exists({}, playlistPath)).toBe(true)
  expect(await exists({}, setPath, 'listening-set')).toBe(true)
  expect(await exists({}, setPath, 'listening-set', 'songList')).toBe(false)
  expect(await exists({}, playlistPath, playlist.uuid)).toBe(false)
  expect(await exists({}, playlistPath, undefined, 'songList')).toBe(false)
  expect(await exists({}, playlistPath, 'old-uuid', 'songList')).toBe(false)
  expect(await exists({}, playlistPath, playlist.uuid, 'songList')).toBe(true)

  const directory = path.join(root, playlistPath)
  await fs.rename(directory, directory + '-moved')
  expect(await exists({}, playlistPath, playlist.uuid, 'songList')).toBe(false)
  await fs.writeFile(directory, 'not a directory')
  expect(await exists({}, playlistPath, playlist.uuid, 'songList')).toBe(false)
})

describe('deleting SET library nodes', () => {
  it.each([
    { type: 'delete', hasStoredAudio: false },
    { type: 'delete', hasStoredAudio: true },
    { type: 'permanentlyDelete', hasStoredAudio: false }
  ] as const)(
    '$type (stored audio: $hasStoredAudio) recycles orphan custody audio',
    async ({ type, hasStoredAudio }) => {
      const setPath = await createSet('set-a')
      const custodyPath = await writeSong('SetLibrary/__set_custody__/package/orphan.mp3')
      const sourcePath = await writeSong('CuratedLibrary/source.mp3')
      if (hasStoredAudio) await writeSong('SetLibrary/set-a/stored.mp3')
      appendSetItems('set-a', [
        { filePath: custodyPath },
        { filePath: custodyPath },
        { filePath: sourcePath }
      ])

      expect(await operate({ type, path: setPath, uuid: 'set-a', nodeType: 'setList' })).toEqual({
        success: true,
        details: [
          {
            uuid: 'set-a',
            status:
              type === 'permanentlyDelete'
                ? 'permanently_deleted'
                : hasStoredAudio
                  ? 'recycled'
                  : 'removed'
          }
        ]
      })
      expect(loadLibraryNodes()?.some((node) => node.uuid === 'set-a')).toBe(false)
      expect(listSetItemsByPlaylist('set-a')).toEqual([])
      await expect(fs.stat(custodyPath)).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(fs.stat(path.dirname(custodyPath))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(await fs.readFile(sourcePath, 'utf8')).toBe('test audio')
      expect(await fs.readFile(path.join(root, 'library/RecycleBin/orphan.mp3'), 'utf8')).toBe(
        'test audio'
      )
      expect(
        listRecycleBinRecords().filter((record) => record.sourceType === 'set_custody_orphan')
      ).toMatchObject([{ filePath: 'RecycleBin/orphan.mp3', sourceType: 'set_custody_orphan' }])
      if (hasStoredAudio) {
        expect(await fs.readFile(path.join(root, 'library/RecycleBin/stored.mp3'), 'utf8')).toBe(
          'test audio'
        )
      }
    }
  )

  it('keeps shared custody audio until the last SET referencing it is deleted', async () => {
    const firstPath = await createSet('set-a')
    const secondPath = await createSet('set-b')
    const custodyPath = await writeSong('SetLibrary/__set_custody__/shared.mp3')
    appendSetItems('set-a', [{ filePath: custodyPath }])
    const [remainingItem] = appendSetItems('set-b', [{ filePath: custodyPath }])

    expect(await operate({ type: 'delete', path: firstPath, uuid: 'set-a' })).toMatchObject({
      success: true
    })
    expect(await fs.readFile(custodyPath, 'utf8')).toBe('test audio')
    expect(listSetItemsByPlaylist('set-b')).toEqual([remainingItem])
    expect(listRecycleBinRecords()).toEqual([])

    expect(await operate({ type: 'delete', path: secondPath, uuid: 'set-b' })).toMatchObject({
      success: true
    })
    await expect(fs.stat(custodyPath)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(listRecycleBinRecords()).toMatchObject([{ filePath: 'RecycleBin/shared.mp3' }])
  })

  it('recycles custody audio shared by SETs inside a deleted folder', async () => {
    const folderPath = 'library/SetLibrary/folder'
    await fs.mkdir(path.join(root, folderPath))
    insertLibraryNode({
      uuid: 'folder',
      parentUuid: setLibraryUuid,
      dirName: 'folder',
      nodeType: 'dir'
    })
    await createSet('set-a', 'folder', 'SetLibrary/folder')
    await createSet('set-b', 'folder', 'SetLibrary/folder')
    const custodyPath = await writeSong('SetLibrary/__set_custody__/shared.mp3')
    appendSetItems('set-a', [{ filePath: custodyPath }])
    appendSetItems('set-b', [{ filePath: custodyPath }])

    expect(
      await operate({ type: 'delete', path: folderPath, uuid: 'folder', nodeType: 'dir' })
    ).toMatchObject({ success: true })
    expect(listSetItemsByPlaylist('set-a')).toEqual([])
    expect(listSetItemsByPlaylist('set-b')).toEqual([])
    await expect(fs.stat(custodyPath)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(listRecycleBinRecords()).toMatchObject([{ filePath: 'RecycleBin/shared.mp3' }])
  })
})

it('deleting a parent recovers the last Mixtape vault paths and preserves cross-playlist references', async () => {
  const folder = 'library/MixtapeLibrary/folder'
  await fs.mkdir(path.join(root, folder, 'mix'), { recursive: true })
  const parent = loadLibraryNodes()?.find((node) => node.dirName === 'MixtapeLibrary')
  if (!parent) throw new Error('Missing MixtapeLibrary test fixture')
  insertLibraryNode({ uuid: 'folder', parentUuid: parent.uuid, dirName: 'folder', nodeType: 'dir' })
  insertLibraryNode({ uuid: 'mix', parentUuid: 'folder', dirName: 'mix', nodeType: 'mixtapeList' })
  const unused = await writeSong('MixtapeLibrary/.mixtape_vault/unused.mp3')
  const shared = await writeSong('MixtapeLibrary/.mixtape_vault/shared.mp3')
  await createSet('consumer')
  appendSetItems('consumer', [{ filePath: shared }])
  expect(appendMixtapeItems('mix', [{ filePath: unused }, { filePath: shared }]).inserted).toBe(2)
  expect(
    await operate({ type: 'delete', uuid: 'folder', path: folder, nodeType: 'dir' })
  ).toMatchObject({ success: true })
  await expect(fs.stat(unused)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await fs.readFile(shared, 'utf8')).toBe('test audio')
})

it('repairs historic residues on cold open, preserves live files and retries a failed directory', async () => {
  let db = initLibraryDb(root)!
  const lib = path.join(root, 'library')
  const recycle = path.join(lib, 'RecycleBin')
  await fs.mkdir(recycle, { recursive: true })
  const custody = 'SetLibrary/__set_custody__'
  const orphan = await writeSong(custody + '/old/orphan.mp3')
  const shared = await writeSong(custody + '/shared.mp3')
  const onlyMix = await writeSong('MixtapeLibrary/.mixtape_vault/orphan-mix.mp3')
  const foreignReference = await writeSong(custody + '/cloud/relocated.mp3')
  const storeDir = path.join(lib, 'NeteaseLibrary', '.store')
  const backup = '.123.old.01234567-1234-1234-1234-0123456789ab.mp3'
  const old = await writeSong('NeteaseLibrary/.store/' + backup)
  const final = await writeSong('NeteaseLibrary/.store/123.mp3')
  const onlyBackup = await writeSong('NeteaseLibrary/.store/' + backup.replace('.123.', '.124.'))
  const other = await writeSong('NeteaseLibrary/.store/.notes.mp3')
  await createSet('keep')
  appendSetItems('keep', [
    { filePath: shared },
    { filePath: 'E:/old/library/' + custody + '/cloud/relocated.mp3' }
  ])
  const songRoot = 'library/CuratedLibrary/old'
  const live = await writeSong('CuratedLibrary/old/live.mp3')
  const probe = db.prepare('INSERT INTO collection_health_probes VALUES (?,?,10,0,0,NULL,0)')
  for (const name of ['live.mp3', 'gone.mp3']) probe.run(songRoot, name)
  db.prepare('INSERT INTO track_version_files VALUES (?,?)').run('old-id', 'RecycleBin/gone.mp3')
  db.prepare('INSERT INTO track_version_files VALUES (?,?)').run('live-id', 'RecycleBin/live.mp3')
  await writeSong('RecycleBin/live.mp3')
  const indexed = db.prepare(
    'INSERT INTO netease_file(list_root,song_id,file_path,size_bytes) VALUES (?,?,?,?)'
  )
  for (const id of ['123', '124'])
    indexed.run(path.dirname(storeDir), id, '.store/' + id + '.mp3', 10)
  // 同一 user_version 的旧库还没有这次增加的触发器，升级必须从重新打开数据库生效。
  for (const trigger of [
    'collection_health_probe_song_deleted',
    'collection_health_probe_song_moved',
    'managed_audio_set_items_deleted',
    'managed_audio_set_items_moved',
    'managed_audio_mixtape_items_deleted',
    'managed_audio_mixtape_items_moved'
  ]) {
    db.exec('DROP TRIGGER ' + trigger)
  }
  closeLibraryDb()
  db = initLibraryDb(root)!
  const realRead = fs.readdir.bind(fs)
  const failOnce = vi.spyOn(fs, 'readdir').mockImplementationOnce(async () => {
    throw Object.assign(new Error('busy'), { code: 'EBUSY' })
  })
  await cleanOrphanDataOnStartup()
  failOnce.mockRestore()
  expect(
    db.prepare("SELECT value FROM meta WHERE key='managed_audio_cleanup_v1'").get()
  ).toBeUndefined()
  await cleanOrphanDataOnStartup()
  expect(db.prepare("SELECT value FROM meta WHERE key='managed_audio_cleanup_v1'").get()).toEqual({
    value: '1'
  })
  for (const removed of [orphan, onlyMix, old, onlyBackup])
    await expect(fs.stat(removed)).rejects.toMatchObject({ code: 'ENOENT' })
  for (const kept of [shared, foreignReference, live, final, other, path.join(storeDir, '124.mp3')])
    expect(await fs.readFile(kept, 'utf8')).toBe('test audio')
  expect(db.prepare('SELECT file_path FROM collection_health_probes').all()).toEqual([
    { file_path: 'live.mp3' }
  ])
  expect(
    db.prepare('SELECT relative_path FROM track_version_files WHERE id=?').get('old-id')
  ).toEqual({ relative_path: null })
  expect(
    db.prepare('SELECT relative_path FROM track_version_files WHERE id=?').get('live-id')
  ).toEqual({ relative_path: 'RecycleBin/live.mp3' })
  const names = await realRead(recycle)
  await cleanOrphanDataOnStartup()
  expect(await realRead(recycle)).toEqual(names)
  db.prepare('DELETE FROM set_items WHERE playlist_uuid=?').run('keep')
  expect(
    db.prepare("SELECT value FROM meta WHERE key='managed_audio_cleanup_v1'").get()
  ).toBeUndefined()
})

it('retries a busy last SET custody file on restart and skips directory links', async () => {
  const setPath = await createSet('busy-set')
  const orphan = await writeSong('SetLibrary/__set_custody__/busy.mp3')
  await fs.mkdir(path.join(root, 'library/RecycleBin'), { recursive: true })
  const outside = path.join(root, 'outside')
  await fs.mkdir(outside)
  await fs.writeFile(path.join(outside, 'outside.mp3'), 'keep outside')
  await fs.symlink(
    outside,
    path.join(path.dirname(orphan), 'link'),
    process.platform === 'win32' ? 'junction' : 'dir'
  )
  const linkedOwner = await writeSong('SetLibrary/__set_custody__/linked/keep.mp3')
  const alias = path.join(root, 'library', 'path-alias')
  await fs.symlink(
    path.dirname(linkedOwner),
    alias,
    process.platform === 'win32' ? 'junction' : 'dir'
  )
  await createSet('use-link')
  appendSetItems('use-link', [{ filePath: path.join(alias, 'keep.mp3') }])
  appendSetItems('busy-set', [{ filePath: orphan }])
  await cleanOrphanDataOnStartup()
  const move = vi
    .spyOn(fsExtra, 'move')
    .mockRejectedValueOnce(Object.assign(new Error('file busy'), { code: 'EBUSY' }))
  try {
    await expect(
      operate({ type: 'delete', uuid: 'busy-set', path: setPath, nodeType: 'setList' })
    ).resolves.toMatchObject({ success: true })
  } finally {
    move.mockRestore()
  }
  expect(await fs.readFile(orphan, 'utf8')).toBe('test audio')
  expect(listSetItemsByPlaylist('busy-set')).toEqual([])
  await cleanOrphanDataOnStartup()
  await expect(fs.stat(orphan)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await fs.readFile(path.join(root, 'library/RecycleBin/busy.mp3'), 'utf8')).toBe(
    'test audio'
  )
  expect(await fs.readFile(linkedOwner, 'utf8')).toBe('test audio')
  expect(await fs.readFile(path.join(outside, 'outside.mp3'), 'utf8')).toBe('keep outside')
})

it.runIf(process.platform === 'win32')(
  'defers a locked audio file before the long Windows move retry',
  async () => {
    const file = await writeSong('SetLibrary/__set_custody__/locked.mp3')
    await fs.mkdir(path.join(root, 'library/RecycleBin'), { recursive: true })
    const db = initLibraryDb(root)!
    const rename = vi
      .spyOn(fs, 'rename')
      .mockRejectedValueOnce(Object.assign(new Error('sharing violation'), { code: 'EBUSY' }))
    const move = vi.spyOn(fsExtra, 'move')
    try {
      await cleanOrphanDataOnStartup()
      expect(rename).toHaveBeenCalledWith(file, file)
      expect(move).not.toHaveBeenCalled()
      expect(
        db.prepare("SELECT value FROM meta WHERE key='managed_audio_cleanup_v1'").get()
      ).toBeUndefined()
    } finally {
      rename.mockRestore()
      move.mockRestore()
    }
    await cleanOrphanDataOnStartup()
    expect(await fs.readFile(path.join(root, 'library/RecycleBin/locked.mp3'), 'utf8')).toBe(
      'test audio'
    )
  }
)

it('removes the probe with its cache key and rejects a late result from the deleted song', () => {
  const db = initLibraryDb(root)!
  const listRoot = 'library/CuratedLibrary/set'
  const filePath = 'one.mp3'
  const probe = { listRoot, filePath, size: 10, mtimeMs: 20, hasCover: true, fingerprint: 'fp' }
  db.prepare('INSERT INTO song_cache VALUES (?,?,?,?,?)').run(listRoot, filePath, 10, 20, '{}')
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM collection_health_probes').get()
  writeProbe(probe)
  expect(count()).toEqual({ n: 1 })
  db.prepare('UPDATE song_cache SET file_path=? WHERE list_root=? AND file_path=?').run(
    'two.mp3',
    listRoot,
    filePath
  )
  writeProbe(probe)
  expect(count()).toEqual({ n: 0 })
  writeProbe({ ...probe, filePath: 'two.mp3' })
  expect(count()).toEqual({ n: 1 })
  db.prepare('DELETE FROM song_cache WHERE list_root=?').run(listRoot)
  expect(count()).toEqual({ n: 0 })
})

it('checks names before applying any filesystem changes in a batch', async () => {
  const handler = ipcHandlers.get('operateFileSystemChange')!
  const base = 'library/SetLibrary'
  const valid = { type: 'create', uuid: 'valid', nodeType: 'setList', path: base + '/Set.2' }
  for (const operation of [
    { ...valid, uuid: 'hidden', path: base + '/.hidden' },
    { type: 'rename', uuid: 'other', path: base + '/Other', newPath: base + '/..' }
  ]) {
    expect(await handler({}, [valid, operation])).toMatchObject({ success: false, details: [] })
    expect(await fs.readdir(path.join(root, base))).not.toContain('Set.2')
  }
})

it.each(['create', 'rename'] as const)(
  'protects an unindexed directory during %s',
  async (type) => {
    const source = await createSet('source')
    const target = 'library/SetLibrary/Occupied'
    const targetPath = path.join(root, target)
    await fs.mkdir(targetPath)
    const before = await fs.stat(targetPath, { bigint: true })
    const result = await operate({
      type,
      path: type === 'create' ? target : source,
      newPath: type === 'rename' ? target : undefined,
      nodeType: type === 'create' ? 'dir' : 'setList',
      uuid: type === 'create' ? 'new-dir' : 'source'
    })
    expect(result).toMatchObject({
      success: false,
      errorCode: 'LIBRARY_NAME_EXISTS',
      name: 'Occupied'
    })
    expect((await fs.stat(targetPath, { bigint: true })).ino).toBe(before.ino)
    expect((await fs.stat(path.join(root, source))).isDirectory()).toBe(true)
    expect(loadLibraryNodes()?.some((node) => node.dirName === 'Occupied')).toBe(false)
  }
)

it('keeps the playlist identity on a case-only rename', async () => {
  const source = await createSet('lowercase')
  const result = await operate({
    type: 'rename',
    uuid: 'lowercase',
    path: source,
    newName: 'Lowercase',
    nodeType: 'setList'
  })
  expect(result).toMatchObject({
    success: true,
    details: [
      {
        status: 'renamed',
        uuid: 'lowercase',
        renamedDirectory: {
          oldPath: path.join(root, source),
          newPath: path.join(root, path.dirname(source), 'Lowercase')
        }
      }
    ]
  })
  expect(await fs.readdir(path.dirname(path.join(root, source)))).toContain('Lowercase')
  expect(loadLibraryNodes()?.find((node) => node.uuid === 'lowercase')?.dirName).toBe('Lowercase')
})

it.each([false, true])(
  'protects both playlists on a move collision (indexed: %s)',
  async (indexed) => {
    const source = await createSet('Original')
    const folder = 'library/SetLibrary/Folder'
    await fs.mkdir(path.join(root, folder))
    insertLibraryNode({
      uuid: 'folder',
      parentUuid: setLibraryUuid,
      dirName: 'Folder',
      nodeType: 'dir'
    })
    const destination = folder + '/Original'
    await fs.mkdir(path.join(root, destination))
    if (indexed) {
      insertLibraryNode({
        uuid: 'occupied',
        parentUuid: 'folder',
        dirName: 'Original',
        nodeType: 'setList'
      })
    }
    await fs.writeFile(path.join(root, destination, 'existing.mp3'), 'destination audio')
    await fs.writeFile(path.join(root, source, 'source.mp3'), 'source audio')
    const op = {
      type: 'move',
      uuid: 'Original',
      path: source,
      newPath: destination,
      nodeType: 'setList'
    } as const
    expect(await operate(op)).toMatchObject({
      success: false,
      errorCode: 'LIBRARY_NAME_EXISTS',
      name: 'Original'
    })
    expect(await fs.readFile(path.join(root, destination, 'existing.mp3'), 'utf8')).toBe(
      'destination audio'
    )
    expect(await fs.readFile(path.join(root, source, 'source.mp3'), 'utf8')).toBe('source audio')
    expect(loadLibraryNodes()?.find((node) => node.uuid === 'Original')?.parentUuid).toBe(
      setLibraryUuid
    )
    if (indexed) {
      const handler = ipcHandlers.get('operateFileSystemChange')!
      const result = await handler({}, [
        { type: 'delete', path: destination, uuid: 'occupied', nodeType: 'setList' },
        op
      ])
      expect(result).toMatchObject({ success: true })
      expect(await fs.readFile(path.join(root, destination, 'source.mp3'), 'utf8')).toBe(
        'source audio'
      )
      expect(loadLibraryNodes()?.find((node) => node.uuid === 'Original')?.parentUuid).toBe(
        'folder'
      )
      expect(listRecycleBinRecords().length).toBeGreaterThan(0)
    }
  }
)

it('creates every destination ancestor before placing a playlist in a new nested folder', async () => {
  const { calculateFileSystemOperations } =
    await import('../../../renderer/src/utils/diffLibraryTree')
  const source = await createSet('Weekend')
  await fs.writeFile(path.join(root, source, 'set.mp3'), 'audio')
  const playlist = { uuid: 'Weekend', dirName: 'Weekend', type: 'setList', order: 1 } as const
  const library = { uuid: setLibraryUuid, dirName: 'SetLibrary', type: 'library' } as const
  const tree = { uuid: 'root', dirName: 'library', type: 'root' } as const
  const old = { ...tree, children: [{ ...library, children: [playlist] }] }
  const inner = {
    uuid: 'month',
    dirName: 'December',
    type: 'dir' as const,
    order: 2,
    children: [playlist]
  }
  const outer = { uuid: 'year', dirName: '2026', type: 'dir' as const, order: 8, children: [inner] }
  const next = { ...tree, children: [{ ...library, children: [outer] }] }
  const operations = calculateFileSystemOperations(old, next)
  const handler = ipcHandlers.get('operateFileSystemChange')!
  expect(await handler({}, operations)).toMatchObject({ success: true })
  expect(
    await fs.readFile(path.join(root, 'library/SetLibrary/2026/December/Weekend/set.mp3'), 'utf8')
  ).toBe('audio')
  expect(loadLibraryNodes()?.find((node) => node.uuid === 'Weekend')?.parentUuid).toBe('month')
  expect(loadLibraryNodes()?.find((node) => node.uuid === 'month')?.parentUuid).toBe('year')
})

it('evacuates a retained SET before deleting its former folder and preserves its track references', async () => {
  const { calculateFileSystemOperations } =
    await import('../../../renderer/src/utils/diffLibraryTree')
  const folderPath = 'library/SetLibrary/Old'
  await fs.mkdir(path.join(root, folderPath))
  insertLibraryNode({ uuid: 'folder', parentUuid: setLibraryUuid, dirName: 'Old', nodeType: 'dir' })
  await createSet('Keep', 'folder', 'SetLibrary/Old')
  const audio = await writeSong('SetLibrary/__set_custody__/keep/song.mp3')
  appendSetItems('Keep', [{ filePath: audio }])
  await writeSong('SetLibrary/Old/Keep/inside.mp3')
  const library = { uuid: setLibraryUuid, dirName: 'library/SetLibrary', type: 'library' } as const
  const keep = { uuid: 'Keep', dirName: 'Keep', type: 'setList' } as const
  const old = {
    ...library,
    children: [{ uuid: 'folder', dirName: 'Old', type: 'dir' as const, children: [keep] }]
  }
  const next = { ...library, children: [keep] }
  const handler = ipcHandlers.get('operateFileSystemChange')!
  expect(await handler({}, calculateFileSystemOperations(old, next))).toMatchObject({
    success: true
  })
  expect(listSetItemsByPlaylist('Keep')).toHaveLength(1)
  expect(await fs.readFile(audio, 'utf8')).toBe('test audio')
  expect(await fs.readFile(path.join(root, 'library/SetLibrary/Keep/inside.mp3'), 'utf8')).toBe(
    'test audio'
  )
  expect(await fsExtra.pathExists(path.join(root, folderPath))).toBe(false)
})

it.each(['empty', 'delete'] as const)(
  'keeps companion files and node identity on a partial %s',
  async (action) => {
    const dir = await createSet('partial')
    const source = await writeSong('SetLibrary/partial/keep.mp3')
    const sidecar = path.join(root, dir, 'notes.txt')
    const marker = path.join(root, dir, '.frkb.uuid')
    await fs.writeFile(marker, 'partial')
    await fs.writeFile(sidecar, 'notes')
    const move = vi
      .spyOn(fsExtra, 'move')
      .mockRejectedValueOnce(new Error('ENOSPC: no space left on device'))
    try {
      if (action === 'empty') {
        expect(await ipcHandlers.get('emptyDir')!({}, dir)).toMatchObject({
          failed: 1,
          hasENOSPC: true,
          removedFilePaths: []
        })
      } else {
        expect(await operate({ type: 'delete', path: dir, uuid: 'partial' })).toMatchObject({
          details: [{ status: 'recycle_failed' }]
        })
      }
    } finally {
      move.mockRestore()
    }
    expect(await fs.readFile(source, 'utf8')).toBe('test audio')
    expect(await fs.readFile(sidecar, 'utf8')).toBe('notes')
    expect(await fs.readFile(marker, 'utf8')).toBe('partial')
    expect(loadLibraryNodes()?.some((node) => node.uuid === 'partial')).toBe(true)
  }
)

it('keeps the playlist UUID marker after successfully emptying the playlist', async () => {
  const dir = await createSet('cleared')
  const src = await writeSong('SetLibrary/cleared/test.mp3')
  await fs.writeFile(path.join(root, dir, '.frkb.uuid'), 'cleared')
  await fs.writeFile(path.join(root, dir, 'notes.txt'), 'notes')
  expect(await ipcHandlers.get('emptyDir')!({}, dir)).toMatchObject({
    failed: 0,
    removedFilePaths: [src]
  })
  expect(await fs.readdir(path.join(root, dir))).toEqual(['.frkb.uuid'])
})

it('keeps the node and its files when the deletion scan cannot read the directory', async () => {
  const dir = await createSet('unreadable')
  const src = await writeSong('SetLibrary/unreadable/keep.mp3')
  const read = vi
    .spyOn(fsExtra, 'readdir')
    .mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }))
  try {
    const result = await operate({ type: 'delete', path: dir, uuid: 'unreadable' })
    expect(result).toMatchObject({ success: false })
  } finally {
    read.mockRestore()
  }
  expect(await fs.readFile(src, 'utf8')).toBe('test audio')
  expect(loadLibraryNodes()?.some((node) => node.uuid === 'unreadable')).toBe(true)
})

it.each(['empty', 'delete', 'permanentlyDelete', 'rename'] as const)(
  'protects hidden formats referenced by a SET during playlist %s',
  async (action) => {
    await createSet('listening-set')
    const source = await writeSong('CuratedLibrary/Weekend/..intro.FLAC')
    const unreferenced = await writeSong('CuratedLibrary/Weekend/bonus.opus')
    await syncLibraryTreeFromDisk(root)
    const playlist = loadLibraryNodes()?.find((node) => node.dirName === 'Weekend')
    if (!playlist) throw new Error('source playlist missing')
    appendSetItems('listening-set', [{ filePath: source }])
    const dir = 'library/CuratedLibrary/Weekend'
    if (action === 'empty') {
      expect(await ipcHandlers.get('emptyDir')!({}, dir)).toMatchObject({ total: 2, success: 2 })
    } else {
      expect(
        await operate({
          type: action,
          path: dir,
          uuid: playlist.uuid,
          nodeType: 'songList',
          newName: 'Renamed'
        })
      ).toMatchObject({ success: true })
    }
    const [item] = listSetItemsByPlaylist('listening-set')
    expect(item.filePath).not.toBe(source)
    expect(await fs.readFile(item.filePath, 'utf8')).toBe('test audio')
    if (action === 'empty' || action === 'delete') {
      expect(
        await fs.readFile(
          path.join(root, 'library/RecycleBin', path.basename(unreferenced)),
          'utf8'
        )
      ).toBe('test audio')
    }
  }
)

it.each(['file', 'playlist'])(
  'retains the restore location after a transient %s read failure',
  async (step) => {
    const key = 'RecycleBin/restore.mp3'
    const source = await writeSong(key)
    const playlist = await createSet('restore-target')
    expect(
      upsertRecycleBinRecord({
        filePath: key,
        deletedAtMs: 100,
        originalPlaylistPath: playlist.slice('library/'.length)
      })
    ).toBe(true)
    const probe = step === 'file' ? vi.spyOn(fs, 'lstat') : vi.spyOn(fs, 'stat')
    try {
      probe.mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'EBUSY' }))
      expect(await restoreRecycleBinFile(source)).toMatchObject({ status: 'failed', error: 'busy' })
    } finally {
      probe.mockRestore()
    }
    expect(getRecycleBinRecord(key)?.originalPlaylistPath).toBe('SetLibrary/restore-target')
    expect(await restoreRecycleBinFile(source)).toMatchObject({ status: 'restored' })
    expect(await fs.readFile(path.join(root, playlist, 'restore.mp3'), 'utf8')).toBe('test audio')
  }
)

it('removes a restore record when the source is confirmed missing', async () => {
  const key = 'RecycleBin/gone.mp3'
  expect(upsertRecycleBinRecord({ filePath: key, deletedAtMs: 100 })).toBe(true)
  expect(await restoreRecycleBinFile(path.join(root, 'library', key))).toMatchObject({
    status: 'missing_file'
  })
  expect(getRecycleBinRecord(key)).toBeNull()
})

it('restores two tracks with colliding names and appends them to the original playlist order', async () => {
  const relativeDir = 'FilterLibrary/Restore Order'
  const existing = await writeSong(relativeDir + '/mix.mp3')
  const rootDir = path.dirname(existing)
  await fs.writeFile(existing, 'original track')
  await syncLibraryTreeFromDisk(root)
  const keys = ['RecycleBin/first.mp3', 'RecycleBin/second.mp3']
  const sources = await Promise.all(keys.map(writeSong))
  for (const [index, file] of sources.entries()) {
    await fs.writeFile(file, 'restore track ' + index)
    upsertRecycleBinRecord({
      filePath: keys[index],
      deletedAtMs: 100,
      originalPlaylistPath: relativeDir,
      originalFileName: 'mix.mp3'
    })
  }
  const { registerLibraryMaintenanceHandlers } =
    await import('../../ipc/libraryMaintenanceHandlers')
  registerLibraryMaintenanceHandlers()
  const summary = await ipcHandlers.get('recycleBin:restore')!({}, { filePaths: sources })
  expect(summary).toMatchObject({ restored: 2, failed: 0, removedPaths: sources })
  expect(summary).not.toHaveProperty('libraryUpdateFailed')
  expect(await fs.readFile(existing, 'utf8')).toBe('original track')
  const restored = [path.join(rootDir, 'mix(1).mp3'), path.join(rootDir, 'mix(2).mp3')]
  const contents = await Promise.all(restored.map((file) => fs.readFile(file, 'utf8')))
  expect(await loadSongCacheEntry(rootDir, existing)).toMatchObject({
    info: { playlistTrackNumber: 1 }
  })
  for (const [index, file] of restored.entries()) {
    const originalIndex = contents[index].endsWith('0') ? 0 : 1
    expect(await loadSongCacheEntry(rootDir, file)).toMatchObject({
      info: { playlistTrackNumber: originalIndex + 2 }
    })
  }
  expect(contents.sort()).toEqual(['restore track 0', 'restore track 1'])
  expect(keys.map(getRecycleBinRecord)).toEqual([null, null])
})

it('reports a restored file even when the playlist order could not be saved', async () => {
  const key = 'RecycleBin/track.mp3'
  const source = await writeSong(key)
  const original = 'FilterLibrary/Restore Target'
  await fs.mkdir(path.join(root, 'library', original), { recursive: true })
  upsertRecycleBinRecord({ filePath: key, deletedAtMs: 100, originalPlaylistPath: original })
  const { registerLibraryMaintenanceHandlers } =
    await import('../../ipc/libraryMaintenanceHandlers')
  registerLibraryMaintenanceHandlers()
  const rewrite = vi
    .spyOn(playlistTrackNumbers, 'appendSongListTrackNumbers')
    .mockRejectedValueOnce(new Error('playlist order busy'))
  try {
    expect(await ipcHandlers.get('recycleBin:restore')!({}, [source])).toMatchObject({
      restored: 1,
      failed: 0,
      removedPaths: [source],
      libraryUpdateFailed: true
    })
  } finally {
    rewrite.mockRestore()
  }
  expect(getRecycleBinRecord(key)).toBeNull()
  expect(await fs.readFile(path.join(root, 'library', original, 'track.mp3'), 'utf8')).toBe(
    'test audio'
  )
})

it('keeps a restore record when its original playlist is absent or redirected outside the library', async () => {
  const key = 'RecycleBin/restore.mp3'
  const source = await writeSong(key)
  const outside = path.join(root, 'outside')
  await fs.mkdir(outside)
  await fs.symlink(
    outside,
    path.join(root, 'library', 'Linked'),
    process.platform === 'win32' ? 'junction' : 'dir'
  )
  for (const originalPlaylistPath of ['FilterLibrary/Gone', 'Linked']) {
    upsertRecycleBinRecord({ filePath: key, deletedAtMs: 100, originalPlaylistPath })
    expect(await restoreRecycleBinFile(source)).toMatchObject({ status: 'missing_playlist' })
    expect(getRecycleBinRecord(key)?.originalPlaylistPath).toBe(originalPlaylistPath)
    expect(await fs.readFile(source, 'utf8')).toBe('test audio')
  }
  expect(await fs.readdir(outside)).toEqual([])
})

it('permanently deletes only real entries in the recycle bin', async () => {
  const saved = await writeSong('FilterLibrary/Live/song.mp3')
  const removed = await writeSong('RecycleBin/removed.mp3')
  const alias = path.join(root, 'library', 'RecycleBin', 'link')
  await fs.symlink(path.dirname(saved), alias, process.platform === 'win32' ? 'junction' : 'dir')
  const { registerLibraryMaintenanceHandlers } =
    await import('../../ipc/libraryMaintenanceHandlers')
  registerLibraryMaintenanceHandlers()
  const summary = await ipcHandlers.get('permanentlyDelSongs')!({}, [
    saved,
    path.join(alias, 'song.mp3'),
    removed
  ])
  expect(summary).toMatchObject({ total: 3, success: 1, failed: 2, removedPaths: [removed] })
  expect(await fs.readFile(saved, 'utf8')).toBe('test audio')
  await expect(fs.stat(removed)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('keeps restore records when listing an unreadable recycle bin', async () => {
  const { registerLibraryMaintenanceHandlers } =
    await import('../../ipc/libraryMaintenanceHandlers')
  registerLibraryMaintenanceHandlers()
  const key = 'RecycleBin/read-error.mp3'
  await writeSong(key)
  expect(
    upsertRecycleBinRecord({
      filePath: key,
      deletedAtMs: 100,
      originalPlaylistPath: 'CuratedLibrary/A'
    })
  ).toBe(true)
  const read = vi
    .spyOn(fsExtra, 'readdir')
    .mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }))
  try {
    await expect(ipcHandlers.get('recycleBin:list')!({})).rejects.toMatchObject({ code: 'EACCES' })
  } finally {
    read.mockRestore()
  }
  expect(getRecycleBinRecord(key)?.originalPlaylistPath).toBe('CuratedLibrary/A')
})

it.each(['scan', 'late file'] as const)(
  'retries legacy recycle migration after a %s interruption',
  async (step) => {
    const { migrateLegacyRecycleBin } = await import('../../libraryMigration')
    const db = initLibraryDb(root)!
    const album = 'RecycleBin/2025-12-01_09-30'
    const first = await writeSong(album + '/hidden.FLAC')
    const folder = path.dirname(first)
    const late = path.join(folder, 'late.opus')
    const migrate = () => migrateLegacyRecycleBin(root, db)
    const done = () =>
      db.prepare("SELECT value FROM meta WHERE key='recycle_bin_migrated_v1'").get()
    if (step === 'scan') {
      const read = vi.spyOn(fsExtra, 'readdir').mockRejectedValueOnce(new Error('busy'))
      try {
        await expect(migrate()).rejects.toThrow('busy')
      } finally {
        read.mockRestore()
      }
      expect(await fs.readFile(first, 'utf8')).toBe('test audio')
    } else {
      const remove = vi.spyOn(fsExtra, 'rmdir').mockImplementationOnce(async () => {
        await fs.writeFile(late, 'late track')
        await fs.rmdir(folder)
      })
      try {
        await expect(migrate()).rejects.toThrow()
      } finally {
        remove.mockRestore()
      }
      expect(await fs.readFile(late, 'utf8')).toBe('late track')
    }
    expect(done()).toBeUndefined()
    await migrate()
    expect(done()).toEqual({ value: '1' })
    expect(await fs.readFile(path.join(root, 'library/RecycleBin/hidden.FLAC'), 'utf8')).toBe(
      'test audio'
    )
    expect(getRecycleBinRecord('RecycleBin/hidden.FLAC')?.deletedAtMs).toBe(
      new Date(2025, 11, 1, 9, 30).getTime()
    )
    if (step === 'late file')
      expect(await fs.readFile(path.join(root, 'library/RecycleBin/late.opus'), 'utf8')).toBe(
        'late track'
      )
  }
)

it.each(['cancel', 'confirm'] as const)(
  'preserves library ownership during a legacy switch (%s)',
  async (decision) => {
    const { app, dialog } = await import('electron')
    const { initDatabaseStructure } = await import('../../initDatabase')
    const { ensureLegacyMigration } = await import('../../libraryMigration')
    const target = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-legacy-target-'))
    try {
      const fingerprint = path.join(target, 'songFingerprint/songFingerprint.json')
      await fs.mkdir(path.dirname(fingerprint), { recursive: true })
      await fs.writeFile(fingerprint, '["target-only"]')
      await initDatabaseStructure(target)
      expect(await fs.readFile(fingerprint, 'utf8')).toBe('["target-only"]')
      const folder = path.join(target, 'library/RecycleBin/2020-12-01_09-00')
      await fs.mkdir(folder, { recursive: true })
      await fs.writeFile(path.join(folder, 'only-target.wav'), 'target audio')
      vi.mocked(dialog.showMessageBox).mockImplementationOnce(async () => {
        expect(store.databaseDir).toBe(root)
        initLibraryDb(root)
        return { response: decision === 'confirm' ? 0 : 1, checkboxChecked: false }
      })
      expect(await ensureLegacyMigration(target)).toBe(decision === 'confirm')
      if (decision === 'cancel') {
        expect(app.quit).toHaveBeenCalled()
        expect(store.databaseDir).toBe(root)
        expect(await fs.readFile(fingerprint, 'utf8')).toBe('["target-only"]')
      } else {
        expect(store.databaseDir).toBe(target)
        expect(
          await fs.readFile(path.join(target, 'library/RecycleBin/only-target.wav'), 'utf8')
        ).toBe('target audio')
        expect(
          initLibraryDb(target)!.prepare("SELECT hash FROM fingerprints WHERE mode='pcm'").all()
        ).toEqual([{ hash: 'target-only' }])
      }
      expect(await fsExtra.pathExists(path.join(root, 'library/RecycleBin/only-target.wav'))).toBe(
        false
      )
      expect(initLibraryDb(root)!.prepare('SELECT hash FROM fingerprints').all()).toEqual([])
    } finally {
      closeLibraryDb()
      store.databaseDir = root
      await fs.rm(target, { recursive: true, force: true })
    }
  }
)
