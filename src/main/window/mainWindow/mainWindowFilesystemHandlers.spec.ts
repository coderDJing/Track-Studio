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
  dialog: {},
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

import { closeLibraryDb, initLibraryDb } from '../../libraryDb'
import { writeProbe } from '../../services/collectionHealth/store'
import { cleanOrphanDataOnStartup } from '../../services/orphanDataCleanup'
import { appendMixtapeItems } from '../../mixtapeDb'
import store from '../../store'
import { insertLibraryNode, loadLibraryNodes, syncLibraryTreeFromDisk } from '../../libraryTreeDb'
import { appendSetItems, listSetItemsByPlaylist } from '../../setListDb'
import { listRecycleBinRecords } from '../../recycleBinDb'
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
  const parent = loadLibraryNodes()?.find((node) => node.dirName === 'MixtapeLibrary')!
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
