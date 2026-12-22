// Run: pnpm exec vitest run src/main/curatedLibrarySync/hiddenEntries.spec.ts
import { randomUUID } from 'node:crypto'
import fs from 'fs-extra'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  CURATED_LIBRARY_SYNC_ROOT_PARENT_UUID as rootId,
  type CuratedLibrarySyncCloudFile,
  type CuratedLibrarySyncCloudNode,
  type CuratedLibrarySyncSnapshot
} from '../../shared/curatedLibrarySync'
import store from '../store'
import { closeLibraryDb } from '../libraryDb'
import { insertLibraryNode, syncLibraryTreeFromDisk } from '../libraryTreeDb'
import { writeCuratedLibrarySyncDeferredOps } from '../librarySettingsDb'
import { deleteLocalFile } from './applyRemoteFileDeletion'
import { runCuratedLibrarySync } from './engine'
import { listCuratedSyncFiles, upsertCuratedSyncFile } from './identityDb'
import { curatedRelativeToAbs, findCuratedLibraryNode } from './paths'
import { countCuratedLibraryAudioFiles, scanCuratedLibraryForSync } from './scan'
import { loadAppliedSnapshot, persistAppliedSnapshot } from './snapshotState'

const api = vi.hoisted(() => ({
  fetchCuratedLibraryStatus: vi.fn(),
  beginFirstCuratedSnapshot: vi.fn(),
  commitFirstCuratedSnapshot: vi.fn(),
  pullCuratedSnapshot: vi.fn(),
  pushCuratedOps: vi.fn(),
  downloadBlobFile: vi.fn()
}))
const upload = vi.hoisted(() => vi.fn())
vi.mock('./apiClient', () => api)
vi.mock('./blobTransfer', () => ({ uploadBlobWithResume: upload }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getVersion: () => '0.0.0' },
  powerMonitor: { on: vi.fn() }
}))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: false } }))
vi.mock('../window/mainWindow', () => ({ default: { instance: null } }))
vi.mock('../services/libraryMerge', () => ({ isLibraryMergeActive: () => false }))
vi.mock('../services/libraryRelocate/activity', () => ({
  isLibraryRelocatePendingOrActive: () => false
}))
vi.mock('../libraryTreeWatcher', () => ({ beginLibraryTreeWatcherBulkOperation: () => () => {} }))
vi.mock('./applyUiNotify', () => ({
  resetApplyUiFlush: vi.fn(),
  finishApplyUi: vi.fn(),
  notifyTree: vi.fn(),
  queueImportedApplyUi: vi.fn()
}))
vi.mock('./busyPaths', () => ({ isPathBusyForRemoteMutation: () => false }))
vi.mock('./applyRemoteFileDeletion', () => ({ deleteLocalFile: vi.fn() }))
vi.mock('../recycleBinService', () => ({}))
vi.mock('./localMutations', () => ({
  rememberImportedCuratedTracks: vi.fn(),
  relocateLibraryAudioFile: async ({
    sourceAbs,
    destAbs
  }: {
    sourceAbs: string
    destAbs: string
  }) => {
    await fs.move(sourceAbs, destAbs)
    return destAbs
  }
}))

const original = { databaseDir: store.databaseDir, settingConfig: store.settingConfig }
let root: string
let curated: string
beforeEach(async () => {
  vi.resetAllMocks()
  root = await fs.mkdtemp(path.join(os.tmpdir(), '.frkb-curated-'))
  curated = path.join(root, 'library', 'CuratedLibrary')
  await fs.ensureDir(curated)
  store.databaseDir = root
  store.settingConfig = {
    ...original.settingConfig,
    databaseUrl: root,
    cloudSyncUserKey: 'test',
    curatedLibrarySyncEnabled: true
  }
  await syncLibraryTreeFromDisk(root)
  api.fetchCuratedLibraryStatus.mockResolvedValue({
    snapshotReady: true,
    fileCount: 1,
    revision: 1
  })
})
afterEach(async () => {
  vi.restoreAllMocks()
  closeLibraryDb()
  Object.assign(store, original)
  await fs.remove(root)
})

const file = (fileName: string, parentUuid = rootId): CuratedLibrarySyncCloudFile => ({
  fileId: randomUUID(),
  fileName,
  parentUuid,
  sha256: 'a'.repeat(64),
  size: 5,
  trackNumber: 1,
  addedAtMs: 1,
  updatedAtMs: 1
})
const node = (name: string, parentUuid = rootId): CuratedLibrarySyncCloudNode => ({
  uuid: randomUUID(),
  name,
  parentUuid,
  nodeType: 'dir',
  sortOrder: null,
  updatedAtMs: 1
})
const snapshot = (
  files: CuratedLibrarySyncCloudFile[],
  nodes: CuratedLibrarySyncCloudNode[] = []
): CuratedLibrarySyncSnapshot => ({
  protocolVersion: 1,
  revision: 1,
  snapshotReady: true,
  full: true,
  nodes,
  files,
  tombstones: []
})

it('首次计数、扫描、身份记录和上传只包含可见音频，不进入隐藏目录', async () => {
  const playlist = path.join(curated, 'House.v2')
  const visible = path.join(playlist, '01.Mix.MP3')
  await fs.outputFile(visible, 'audio')
  const hidden = ['._01.Mix.MP3', '.private.flac', '.song.wav.tmp.mp3', '.cache/nested/music.wav']
  for (const name of hidden) await fs.outputFile(path.join(playlist, name), name)
  await syncLibraryTreeFromDisk(root)
  const hiddenParent = randomUUID()
  insertLibraryNode({
    uuid: hiddenParent,
    dirName: '.old',
    parentUuid: findCuratedLibraryNode()!.uuid,
    nodeType: 'dir'
  })
  insertLibraryNode({
    uuid: randomUUID(),
    dirName: 'child',
    parentUuid: hiddenParent,
    nodeType: 'songList'
  })
  const read = vi.spyOn(fs, 'readdir')
  const progress = vi.fn()
  expect(await countCuratedLibraryAudioFiles()).toBe(1)
  const local = await scanCuratedLibraryForSync({ onFileProgress: progress })
  expect(read.mock.calls.some(([dir]) => dir === path.join(playlist, '.cache'))).toBe(false)
  read.mockRestore()
  expect(local.nodes.map((item) => item.name)).toEqual(['House.v2'])
  expect(local.files.map((item) => item.absPath)).toEqual([visible])
  expect(progress.mock.calls).toEqual([
    [0, 1],
    [1, 1]
  ])
  expect(listCuratedSyncFiles().map((item) => item.fileName)).toEqual(['01.Mix.MP3'])

  api.fetchCuratedLibraryStatus.mockResolvedValue({ snapshotReady: false, revision: 0 })
  api.beginFirstCuratedSnapshot.mockResolvedValue({ sessionId: 'first' })
  api.commitFirstCuratedSnapshot.mockImplementation(({ files, nodes }) => snapshot(files, nodes))
  expect(await runCuratedLibrarySync()).toMatchObject({ status: 'success' })
  expect(upload).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ filePath: visible }))
  expect(api.commitFirstCuratedSnapshot.mock.calls[0][0].files).toMatchObject([
    { fileName: '01.Mix.MP3' }
  ])
  for (const name of hidden) expect(await fs.readFile(path.join(playlist, name), 'utf8')).toBe(name)
})

it('按云端对齐时跳过旧版上传的点文件和乱序隐藏子树，正常下载可见曲目', async () => {
  const parent = node('.cache')
  const child = node('nested', parent.uuid)
  const visible = file('01.Mix.mp3')
  const cloud = snapshot(
    [file('._01.Mix.mp3'), file('.private.wav'), file('copy.mp3', child.uuid), visible],
    [child, parent]
  )
  api.pullCuratedSnapshot.mockResolvedValue(cloud)
  api.downloadBlobFile.mockImplementation(({ destPath }) => fs.writeFile(destPath, 'audio'))
  expect(await runCuratedLibrarySync({ joinMode: 'cloud-wins' })).toMatchObject({
    status: 'success'
  })
  expect(api.downloadBlobFile).toHaveBeenCalledTimes(1)
  expect(await fs.readFile(path.join(curated, visible.fileName), 'utf8')).toBe('audio')
  expect(await fs.pathExists(path.join(curated, '.cache'))).toBe(false)
  expect(listCuratedSyncFiles().map((item) => item.fileName)).toEqual([visible.fileName])
  expect(loadAppliedSnapshot()).toEqual(cloud)
})

it('增量合并沿用隐藏父节点，不重下旧文件，也不把扫描排除误报成删除', async () => {
  const parent = node('.cache')
  const old = file('._old.wav')
  const cloud = snapshot([old], [parent])
  persistAppliedSnapshot(cloud)
  const added = file('new.mp3', parent.uuid)
  api.pullCuratedSnapshot.mockResolvedValue({ ...snapshot([added]), full: false, revision: 2 })
  expect(await runCuratedLibrarySync()).toMatchObject({ status: 'success' })
  expect(api.pullCuratedSnapshot).toHaveBeenCalledWith(1, expect.any(AbortSignal))
  expect(api.downloadBlobFile).not.toHaveBeenCalled()
  expect(api.pushCuratedOps).not.toHaveBeenCalled()
  expect(loadAppliedSnapshot()?.files).toEqual([old, added])
})

it('延迟移动不再把可见文件改成隐藏名，也不反复推送改名', async () => {
  const visible = path.join(curated, 'song.wav')
  await fs.writeFile(visible, 'audio')
  const [local] = (await scanCuratedLibraryForSync()).files
  const remote = { ...file('._song.wav'), fileId: local.fileId, sha256: local.contentSha256 }
  const cloud = snapshot([remote])
  persistAppliedSnapshot(cloud)
  writeCuratedLibrarySyncDeferredOps([{ type: 'moveFile', fileId: local.fileId }])
  api.pullCuratedSnapshot.mockResolvedValue(cloud)
  expect(await runCuratedLibrarySync()).toMatchObject({ status: 'success' })
  expect(api.pushCuratedOps).not.toHaveBeenCalled()
  expect(await fs.readFile(visible, 'utf8')).toBe('audio')
  expect(await fs.pathExists(path.join(curated, remote.fileName))).toBe(false)
})

it('同内容的可见曲目不复用旧隐藏文件的身份', async () => {
  await fs.writeFile(path.join(curated, 'song.wav'), 'audio')
  const [local] = (await scanCuratedLibraryForSync()).files
  upsertCuratedSyncFile({ ...local, fileName: '._song.wav', relativePath: '._song.wav' })
  expect((await scanCuratedLibraryForSync()).files[0].fileId).not.toBe(local.fileId)
  expect(curatedRelativeToAbs('list\\.cache\\old.wav')).toBeNull()
  expect(curatedRelativeToAbs('list/._old.wav')).toBeNull()
  expect(curatedRelativeToAbs('list/01.old.wav')).toBe(path.join(curated, 'list', '01.old.wav'))
})

it('旧版丢失隐藏目录层级时保留原文件，只推送真正删除的正常曲目', async () => {
  const old = file('nested.wav')
  const removed = file('removed.wav')
  const relativePath = '.cache/nested.wav'
  await fs.outputFile(path.join(curated, relativePath), 'audio')
  upsertCuratedSyncFile({
    ...old,
    relativePath,
    locationPath: relativePath,
    location: 'curated',
    contentSize: old.size,
    contentSha256: old.sha256,
    mtimeMs: 1
  })
  const cloud = snapshot([old, removed])
  persistAppliedSnapshot(cloud)
  api.pullCuratedSnapshot.mockResolvedValue(cloud)
  api.pushCuratedOps.mockResolvedValue({ ok: true, snapshot: { ...snapshot([old]), revision: 2 } })
  expect(await runCuratedLibrarySync()).toMatchObject({ status: 'success' })
  expect(api.pushCuratedOps).toHaveBeenCalledTimes(1)
  expect(api.pushCuratedOps.mock.calls[0][0].ops).toMatchObject([
    { type: 'deleteFile', fileId: removed.fileId }
  ])
  expect(api.downloadBlobFile).not.toHaveBeenCalled()
  expect(await fs.readFile(path.join(curated, relativePath), 'utf8')).toBe('audio')
  expect(await fs.pathExists(path.join(curated, old.fileName))).toBe(false)

  api.fetchCuratedLibraryStatus.mockResolvedValue({ snapshotReady: true, revision: 3 })
  api.pullCuratedSnapshot.mockResolvedValue({
    ...snapshot([]),
    revision: 3,
    tombstones: [{ kind: 'file', id: old.fileId, revision: 3, deletedAtMs: 3 }]
  })
  writeCuratedLibrarySyncDeferredOps([{ type: 'deleteFile', fileId: old.fileId }])
  expect(await runCuratedLibrarySync()).toMatchObject({ status: 'success' })
  expect(deleteLocalFile).not.toHaveBeenCalled()
})
