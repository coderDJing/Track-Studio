import { mapUsbFiles } from './usbProgress'
import { usbRecovery } from './usbLocalRecovery'
import fs from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { planUsbGridFamily, readUsbGridFamily, bindGridRevision } from './usbGridWrite'
import type { PioneerUsbSongSource } from '../../../shared/pioneerUsbEditing'
import { createHash, randomUUID } from 'node:crypto'
import type {
  PioneerUsbLibraryType,
  PioneerUsbWritePreview,
  PioneerUsbWriteRequest,
  PioneerUsbWriteResponse,
  PioneerUsbWriteSummary
} from '../../../shared/pioneerUsbWrite'
import { requiresPioneerUsbDeleteConfirmation } from '../../../shared/pioneerUsbWrite'
import { isPioneerUsbWriteRoot } from './deviceDetection'
import { isWindowsProcessRunning, probeWindowsUsbWriteRoot } from './windowsUsbWriteProbe'
import { UsbPdbEditor, pruneUsbPdbExtTracks } from './usbPdbEditor'
import { UsbPdbContainer } from './usbPdbContainer'
import { planUsbArtworkRemoval } from './usbArtworkPaths'
import {
  readUsbOneLibraryArtworkPaths,
  readUsbOneLibraryKeys,
  readUsbOneLibrarySnapshot,
  mutateUsbOneLibraryCopy
} from './usbOneLibrary'
import { resolvePioneerUsbKeyAssignment } from './usbKeyResolution'
import { isValidFrkbEnergyCommentTag } from '../../../shared/djFrkbAnalysis'
import { isValidTrackColorId, isValidTrackRating } from '../../../shared/trackAttributes'
import { resolveCanonicalClassicKey } from '../../../shared/keyDisplay'
import { prepareUsbCatalog } from './usbCatalogWrite'
import { validateUsbCues, writeUsbAnlzCues, validateUsbAnlzMpegCueFamily } from './usbAnlzWrite'
import { isKnownUsbThreeEx } from './usbThreeEx'
import { createUsbFlacCueLocator, type UsbFlacCueLocator } from './usbFlacCueLocator'
import {
  createUsbMpegCueLocator,
  readUsbMpegCueIndex,
  type UsbMpegCueLocator
} from './usbMpegCueLocator'
import {
  planCleanupUnassigned,
  planUsbWrite,
  usbPathKey,
  type UsbSnapshotMap
} from './usbWritePlan'
import {
  assertUsbFileContainment,
  commitUsbFiles,
  journalFolder,
  optionalUsbFileHash,
  usbAnalysisFamily,
  recoverUsbWrite,
  resolveUsbFile,
  usbFileHash,
  type UsbReplacement
} from './usbWriteFiles'
import type { UsbLibrarySnapshot, UsbTrackRecord } from './usbWriteModel'
import { engineDatabasePath, readLibrary } from '../engineDj/database'
import { resolveAudio } from '../engineDj/library'
import { stageEngineWrite, type EngineSongChange } from '../engineDj/write'
import { log } from '../../log'

type PreparedWrite = {
  owner: number
  root: string
  expiresAt: number
  stage: string
  expected: Map<string, string | null>
  replacements: UsbReplacement[]
  deletions: string[]
  summary: PioneerUsbWriteSummary
  deviceIdentity?: string
  undoable?: boolean
  dependencies?: Set<string>
}
class SharedAnalysisConfirmation extends Error {
  constructor(readonly revision: string) {
    super('两套曲库共享此分析文件，修改会同时影响两个曲库')
  }
}
const pending = new Map<string, PreparedWrite>()
export type UsbWriteOperationResolver = (
  root: string,
  snapshots: UsbSnapshotMap,
  remember: (file: string) => Promise<string | null>,
  stage: string
) => Promise<PioneerUsbWriteRequest['operation']>
const activeRoots = new Set<string>()
const rootRevisions = new Map<string, number>()
const execFileAsync = promisify(execFile)
const keyOfRoot = (root: string) => realpathSync(root).toLowerCase()

export const cleanupUsbStage = async (stage: string): Promise<void> => {
  const resolved = path.resolve(stage)
  if (
    path.dirname(resolved) !== path.resolve(os.tmpdir()) ||
    !path.basename(resolved).startsWith('frkb-usb-write-')
  ) {
    throw new Error('无效 U 盘暂存清理路径')
  }
  try {
    await fs.rm(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch (error) {
    log.error('[pioneer-usb-write] temporary copy cleanup failed', { stage, error })
  }
}

export const assertEditorClosed = async (engine: boolean) => {
  const editor = engine ? 'Engine DJ' : 'rekordbox'
  const message = `请先关闭 ${editor}，再写入 U 盘`
  if (process.platform === 'win32') {
    if (await isWindowsProcessRunning(editor + '.exe')) throw new Error(message)
  } else if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('/usr/bin/pgrep', ['-ix', editor], {
        timeout: 10000
      })
      if (stdout.trim()) throw new Error(message)
    } catch (error) {
      if ((error as { code?: unknown }).code !== 1) throw error
    }
  } else throw new Error('U 盘写入仅支持 Windows 和 macOS')
}

export const readUsbRootIdentity = async (
  rootPath: string
): Promise<{ root: string; deviceIdentity: string }> => {
  if (!path.isAbsolute(rootPath)) throw new Error('U 盘根目录必须为绝对路径')
  const root = await fs.realpath(rootPath)
  const device =
    process.platform === 'win32'
      ? await probeWindowsUsbWriteRoot(root)
      : {
          eligible: await isPioneerUsbWriteRoot(root),
          identity: String((await fs.stat(root)).dev)
        }
  if (!device.eligible || !device.identity) throw new Error('写入目标必须是已检测到的 USB 设备')
  return { root, deviceIdentity: device.identity }
}

export const assertUsbRoot = async (rootPath: string, engine: boolean) => {
  const drive = await readUsbRootIdentity(rootPath)
  await assertEditorClosed(engine)
  return drive
}

const validateRequest = (request: PioneerUsbWriteRequest) => {
  if (
    !request ||
    typeof request.rootPath !== 'string' ||
    !['deviceLibrary', 'oneLibrary', 'engineLibrary'].includes(request.libraryType)
  )
    throw new Error('无效 U 盘写入请求')
  const operation = request.operation
  if (
    !operation ||
    ![
      'edit-tree',
      'manage-library',
      'reorder',
      'add-to-playlist',
      'remove-from-playlist',
      'delete-tracks',
      'delete-playlist',
      'delete-history',
      'set-cues',
      'shift-grid',
      'set-key',
      'set-energy-comment',
      'set-track-attributes'
    ].includes(operation.kind)
  )
    throw new Error('未知 U 盘写入操作')
  const validId = (value: unknown) =>
    Number.isSafeInteger(value) && Number(value) > 0 && Number(value) <= 0xffffffff
  if (
    operation.kind === 'shift-grid' &&
    operation.plan &&
    (operation.offsetMs !== 0 || request.libraryType === 'engineLibrary')
  )
    throw new Error('不支持此网格操作')
  if (operation.kind === 'edit-tree') {
    const { edit } = operation
    if (
      !edit ||
      !['create', 'rename', 'move'].includes(edit.type) ||
      (edit.type !== 'create' && (!validId(edit.id) || typeof edit.expectedName !== 'string')) ||
      (edit.type !== 'rename' && edit.parentId !== 0 && !validId(edit.parentId)) ||
      (edit.type !== 'move' && typeof edit.name !== 'string') ||
      (edit.type === 'create' && typeof edit.isFolder !== 'boolean') ||
      (edit.type === 'move' && edit.beforeId !== undefined && !validId(edit.beforeId))
    )
      throw new Error('无效的歌单编辑操作')
  }
  if (
    operation.kind === 'manage-library' &&
    (!['merge', 'complete', 'sync', 'repair'].includes(operation.action) ||
      !operation.choices ||
      typeof operation.choices !== 'object' ||
      typeof operation.revision !== 'string')
  )
    throw new Error('无效的曲库操作')
  if ('playlistId' in operation && !validId(operation.playlistId)) throw new Error('无效歌单 ID')
  if ('trackId' in operation && !validId(operation.trackId)) throw new Error('无效曲目 ID')
  if (
    operation.kind === 'delete-history' &&
    (!validId(operation.historyId) ||
      typeof operation.expectedName !== 'string' ||
      (operation.expectedEntriesHash !== undefined &&
        (typeof operation.expectedEntriesHash !== 'string' ||
          !/^[a-f0-9]{64}$/.test(operation.expectedEntriesHash))))
  )
    throw new Error('无效演出历史')
  if (
    'trackIds' in operation &&
    (!Array.isArray(operation.trackIds) ||
      operation.trackIds.length > 50000 ||
      !operation.trackIds.every(validId))
  )
    throw new Error('无效曲目 ID 列表')
  if (operation.kind === 'reorder' || operation.kind === 'remove-from-playlist') {
    const expected = operation.expectedTrackIds
    if (
      expected !== undefined &&
      (!Array.isArray(expected) || expected.length > 50000 || !expected.every(validId))
    )
      throw new Error('无效歌单原始顺序')
    if (
      operation.kind === 'remove-from-playlist' &&
      operation.memberPositions !== undefined &&
      (!Array.isArray(operation.memberPositions) ||
        operation.memberPositions.length !== operation.trackIds.length ||
        !operation.memberPositions.every((index) => Number.isSafeInteger(index) && index >= 0))
    )
      throw new Error('无效歌单成员位置')
  }
  if (operation.kind === 'delete-playlist' && typeof operation.deleteExclusiveTracks !== 'boolean')
    throw new Error('必须指定独占曲目清理策略')
  if (operation.kind === 'set-cues')
    validateUsbCues(operation.hotCues, operation.memoryCues, request.libraryType)
  if (
    operation.kind === 'shift-grid' &&
    (!Number.isSafeInteger(operation.offsetMs) || Math.abs(operation.offsetMs) > 60000)
  )
    throw new Error('网格平移必须为整数毫秒且不超过 60 秒')
  if (
    operation.kind === 'set-key' &&
    (typeof operation.key !== 'string' || !resolveCanonicalClassicKey(operation.key))
  )
    throw new Error('不支持写入该调性')
  if (operation.kind === 'set-energy-comment' && !isValidFrkbEnergyCommentTag(operation.commentTag))
    throw new Error('无效的能量备注标签')
  if (operation.kind === 'set-track-attributes') {
    if (request.libraryType === 'engineLibrary') {
      throw new Error('当前曲库不支持直接修改评分或颜色标签')
    }
    if (
      !Array.isArray(operation.updates) ||
      !operation.updates.length ||
      operation.updates.length > 50000
    ) {
      throw new Error('无效的曲目评分或颜色更新列表')
    }
    const seen = new Set<number>()
    for (const item of operation.updates) {
      if (!item || !validId(item.trackId) || seen.has(item.trackId)) {
        throw new Error('曲目评分或颜色更新包含无效或重复曲目 ID')
      }
      seen.add(item.trackId)
      if (item.rating === undefined && item.colorId === undefined) {
        throw new Error('必须提供评分或颜色标签变更')
      }
      if (item.rating !== undefined && !isValidTrackRating(item.rating)) {
        throw new Error('评分超出有效范围（0-5）')
      }
      if (item.colorId !== undefined && !isValidTrackColorId(item.colorId)) {
        throw new Error('颜色标签编号超出有效范围（0-8）')
      }
    }
  }
}

const withUsbLock = async <T>(root: string, task: () => Promise<T>): Promise<T> => {
  const key = keyOfRoot(root)
  if (activeRoots.has(key)) throw new Error('此 U 盘正在写入，请等待完成')
  activeRoots.add(key)
  rootRevisions.set(key, (rootRevisions.get(key) || 0) + 1)
  try {
    return await task()
  } finally {
    activeRoots.delete(key)
  }
}

/** Ejection changes device state and must serialize with write preflight/commit. */
export const withPioneerUsbExclusive = withUsbLock

/** Discard reads overlapping a multi-file commit, including an interrupted write. */
export const withPioneerUsbRead = async <T>(root: string, read: () => Promise<T>): Promise<T> => {
  const key = keyOfRoot(root)
  const revision = rootRevisions.get(key)
  const assertReadable = async () => {
    if (activeRoots.has(key)) throw new Error('此 U 盘正在写入，请等待完成后刷新')
    if (await usbRecovery()?.hasPending(root))
      throw new Error('此盘有未完成的保存，请在 U 盘菜单核对后继续')
    await Promise.all(
      [false, true].map(async (engine) => {
        const journal = journalFolder(root, engine)
        try {
          await fs.access(journal)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
          throw error
        }
        const state: unknown = JSON.parse(
          await fs.readFile(path.join(journal, 'journal.json'), 'utf8')
        )
        if (
          state &&
          typeof state === 'object' &&
          'version' in state &&
          state.version === 1 &&
          'status' in state &&
          state.status === 'committed'
        )
          return
        throw new Error('此 U 盘存在未完成的写入，请重新进行写入预览，恢复后再读取')
      })
    )
  }
  await assertReadable()
  const result = await read()
  await assertReadable()
  if (rootRevisions.get(key) !== revision) throw new Error('读取期间 U 盘已更新，请刷新后重试')
  return result
}

const analysisFiles = async (
  root: string,
  track: UsbTrackRecord,
  remember: (file: string) => Promise<string | null>
): Promise<string[]> => {
  if (!track.analyzePath) throw new Error('曲目缺少分析文件路径')
  const base = resolveUsbFile(root, track.analyzePath)
  const candidates = usbAnalysisFamily(base)
  const result: string[] = []
  for (const file of candidates) {
    await assertUsbFileContainment(root, file)
    if ((await remember(file)) !== null) result.push(file)
  }
  return result
}

const sameAnalyzeFamily = (left: string, right: string) => {
  const stem = (value: string) => usbPathKey(value).replace(/\.[^.\/]+$/, '')
  return Boolean(left && right) && stem(left) === stem(right)
}

const deleteCandidates = async (
  root: string,
  removed: UsbTrackRecord[],
  retained: UsbTrackRecord[],
  protectedArtwork: string[],
  remember: (file: string) => Promise<string | null>
) => {
  const files = new Set<string>()
  const preserved = new Set<string>()
  for (const track of removed) {
    const audio = resolveUsbFile(root, track.filePath)
    if (retained.some((item) => usbPathKey(item.filePath) === usbPathKey(track.filePath)))
      preserved.add(audio)
    else files.add(audio)
    if (track.analyzePath) {
      const analyzed = await analysisFiles(root, track, remember)
      if (retained.some((item) => sameAnalyzeFamily(item.analyzePath, track.analyzePath)))
        analyzed.forEach((file) => preserved.add(file))
      else analyzed.forEach((file) => files.add(file))
    }
  }
  if (removed.some((track) => track.artworkPath)) {
    const artwork = planUsbArtworkRemoval(
      removed.map((track) => track.artworkPath),
      [...protectedArtwork, ...retained.flatMap((t) => [t.artworkPath, t.filePath, t.analyzePath])]
    )
    for (const name of artwork.protectedPaths) preserved.add(resolveUsbFile(root, name))
    for (const name of artwork.deletable) files.add(resolveUsbFile(root, name))
  }
  if (removed.length && (await remember(engineDatabasePath(root)))) {
    for (const name of ['m.db', 'hm.db', 'sm.db', 'stm.db'] as const) {
      const target = engineDatabasePath(root, name)
      if (!(await remember(target))) continue
      for (const suffix of ['-wal', '-journal']) await remember(target + suffix)
      const shared = readLibrary(
        root,
        (db) =>
          new Set(
            db
              .prepare('SELECT path FROM Track')
              .all()
              .map((track) => resolveAudio(root, String(track.path)).filePath.toLowerCase())
          ),
        name
      )
      for (const file of files) if (shared.has(file.toLowerCase())) preserved.add(file)
    }
  }
  for (const file of preserved) files.delete(file)
  const existing: string[] = []
  for (const file of files) {
    await assertUsbFileContainment(root, file)
    if ((await optionalUsbFileHash(file)) !== null) existing.push(file)
  }
  return { files: existing, preserved: preserved.size }
}

export async function inspectPioneerUsbGrid(source: PioneerUsbSongSource, filePath: string) {
  if (
    !source ||
    !['oneLibrary', 'deviceLibrary'].includes(source.libraryType) ||
    !Number.isSafeInteger(source.trackId)
  )
    throw new Error('无效曲目')
  const { root } = await assertUsbRoot(source.rootPath, false)
  return withPioneerUsbRead(root, async () => {
    const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-usb-write-'))
    try {
      const hashes = new Map<string, string | null>()
      const remember = async (file: string) => {
        await assertUsbFileContainment(root, file)
        const hash = await optionalUsbFileHash(file)
        if (hashes.has(file) && hashes.get(file) !== hash) throw new Error('设备内容发生变化')
        hashes.set(file, hash)
        return hash
      }
      const { stagedOneLibrary, pdbBytes } = await prepareUsbCatalog(
        root,
        stage,
        { ...source, operation: { kind: 'shift-grid', trackId: source.trackId, offsetMs: 0 } },
        remember
      )
      const snapshot =
        source.libraryType === 'oneLibrary'
          ? readUsbOneLibrarySnapshot(stagedOneLibrary)
          : pdbBytes
            ? new UsbPdbEditor(pdbBytes).snapshot()
            : undefined
      const track = snapshot?.tracks.find((t) => t.id === source.trackId)
      if (!track || usbPathKey(resolveUsbFile(root, track.filePath)) !== usbPathKey(filePath))
        throw new Error('曲目已变化，请重新加载')
      const { source: grid } = await readUsbGridFamily(await analysisFiles(root, track, remember))
      for (const [file, hash] of hashes)
        if ((await optionalUsbFileHash(file)) !== hash) throw new Error('读取期间设备内容发生变化')
      const audioHash = await remember(resolveUsbFile(root, track.filePath))
      if (!audioHash) throw new Error('音频文件不存在')
      return { ...grid, revision: bindGridRevision(grid.revision, audioHash, track.analyzePath) }
    } finally {
      await cleanupUsbStage(stage)
    }
  })
}

/** Exported for copy-only integration tests; production entry points additionally verify volume. */
export const prepareUsbWriteFiles = async (
  root: string,
  request: PioneerUsbWriteRequest,
  owner = 0,
  resolveOperation?: UsbWriteOperationResolver,
  engineSong?: EngineSongChange,
  cleanupPaths?: ReadonlySet<string>
): Promise<PreparedWrite> => {
  validateRequest(request)
  if (request.libraryType !== 'engineLibrary') await usbRecovery()?.guard(root)
  await recoverUsbWrite(root, request.libraryType === 'engineLibrary')
  const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-usb-write-'))
  const expected = new Map<string, string | null>()
  const dependencies = request.operation.kind === 'manage-library' ? new Set<string>() : undefined
  const remember = async (file: string) => {
    await assertUsbFileContainment(root, file)
    const hash = await optionalUsbFileHash(file)
    if (expected.has(file) && expected.get(file) !== hash)
      throw new Error('读取期间 U 盘内容发生变化')
    expected.set(file, hash)
    return hash
  }
  const finish = async (
    replacements: UsbReplacement[],
    deletions: string[],
    summary: PioneerUsbWriteSummary
  ): Promise<PreparedWrite> => {
    for (const file of deletions) await remember(file)
    // Read-only resources already have full digests. Verify them again when
    // applying the preview, immediately before publication and on readback.
    for (const { target } of replacements) dependencies?.delete(target)
    for (const file of deletions) dependencies?.delete(file)
    await mapUsbFiles(
      [...expected].filter(([file]) => !dependencies?.has(file)),
      'prepare',
      async ([file, hash]) => {
        if ((await optionalUsbFileHash(file)) !== hash) throw new Error('准备期间 U 盘内容发生变化')
      },
      2
    )
    return {
      owner,
      dependencies,
      undoable:
        request.operation.kind === 'manage-library' &&
        ['merge', 'complete'].includes(request.operation.action),
      root,
      stage,
      expected,
      replacements,
      deletions,
      summary,
      expiresAt: Date.now() + 10 * 60 * 1000
    }
  }
  try {
    if (request.libraryType === 'engineLibrary') {
      const write = await stageEngineWrite(root, request, stage, remember, engineSong)
      return await finish(write.replacements, write.deletions, write.summary)
    }
    const {
      ready,
      pdbPath,
      onePath,
      extPath,
      pdbBytes,
      stagedOneLibrary,
      oneSourceHash,
      unified,
      finalize
    } = await prepareUsbCatalog(root, stage, request, remember, dependencies)
    if (ready) return await finish(ready.replacements, ready.deletions, ready.summary)
    const snapshots: UsbSnapshotMap = {}
    const pdb = pdbBytes ? new UsbPdbEditor(pdbBytes) : undefined
    if (pdb) snapshots.deviceLibrary = pdb.snapshot()
    if (expected.get(onePath)) snapshots.oneLibrary = readUsbOneLibrarySnapshot(stagedOneLibrary)
    if (resolveOperation) {
      request = {
        ...request,
        operation: await resolveOperation(root, snapshots, remember, stage)
      }
      validateRequest(request)
    }
    const selected = snapshots[request.libraryType]
    if (!selected) throw new Error('所选曲库不存在')
    const active: UsbSnapshotMap =
      unified || cleanupPaths ? snapshots : { [request.libraryType]: selected }
    const action = request.operation
    if (action.kind === 'shift-grid' || action.kind === 'set-cues') {
      const track = selected.tracks.find((t) => t.id === action.trackId)
      if (!track?.analyzePath) throw new Error('没有找到分析文件')
      for (const type of Object.keys(snapshots) as PioneerUsbLibraryType[]) {
        const catalog = snapshots[type]!
        const refs = catalog.tracks.filter((t) =>
          sameAnalyzeFamily(t.analyzePath, track.analyzePath)
        )
        if (
          refs.length > 1 ||
          refs.some((t) => usbPathKey(t.filePath) !== usbPathKey(track.filePath))
        )
          throw new Error('分析文件关联多个曲目，已停止保存')
        if (!unified && type !== request.libraryType && refs.length) {
          await analysisFiles(root, track, remember)
          if (!(await remember(resolveUsbFile(root, track.filePath))))
            throw new Error('音频文件不存在')
          const revision = createHash('sha256')
            .update(JSON.stringify([request.libraryType, action, [...expected]]))
            .digest('hex')
          if (request.sharedAnalysisRevision !== revision) {
            if (request.sharedAnalysisRevision)
              throw new Error('确认期间设备内容发生变化，请重新编辑')
            throw new SharedAnalysisConfirmation(revision)
          }
          active[type] = catalog
        }
      }
    }
    const mutations = cleanupPaths
      ? planCleanupUnassigned(active, cleanupPaths)
      : planUsbWrite(active, request.libraryType, request.operation, unified)
    if (action.kind === 'set-key') {
      const pdbKeys = pdb && mutations.deviceLibrary ? pdb.readKeys() : undefined
      const oneKeys = mutations.oneLibrary ? readUsbOneLibraryKeys(stagedOneLibrary) : undefined
      const assigned =
        pdbKeys && oneKeys
          ? resolvePioneerUsbKeyAssignment(action.key, pdbKeys, oneKeys)
          : resolvePioneerUsbKeyAssignment(action.key, pdbKeys || oneKeys || [])
      for (const type of Object.keys(active) as PioneerUsbLibraryType[]) {
        for (const update of mutations[type]!.keyUpdates) {
          update.keyId = assigned.keyId
          update.keyName = assigned.keyName
        }
      }
    }
    const advanced = new Map<string, Buffer>()
    if (action.kind === 'shift-grid') {
      for (const type of Object.keys(active) as PioneerUsbLibraryType[]) {
        const update = mutations[type]!.gridUpdates[0]
        const track = active[type]!.tracks.find((t) => t.id === update.trackId)!
        const audioHash = await remember(resolveUsbFile(root, track.filePath))
        if (!audioHash) throw new Error('音频文件不存在')
        const planned = await planUsbGridFamily(
          await analysisFiles(root, track, remember),
          action.plan ?? action.offsetMs,
          { audioHash, path: track.analyzePath }
        )
        update.advanced = !!action.plan
        update.bpm100 = planned.bpm100
        for (const [file, data] of planned.result) advanced.set(file, data)
      }
    }
    const replacements: UsbReplacement[] = []
    const addReplacement = async (target: string, bytes: Buffer) => {
      const before = await remember(target)
      if (!before) throw new Error('目标文件不存在')
      const staged = path.join(stage, String(replacements.length))
      await fs.writeFile(staged, bytes)
      if ((await usbFileHash(staged)) !== before) replacements.push({ target, staged })
    }
    let editedDevice = pdb
    if (pdb && pdbBytes && mutations.deviceLibrary) {
      const mutation = mutations.deviceLibrary
      const edit = (input: Buffer) => {
        const writer = input === pdbBytes ? pdb : new UsbPdbEditor(input)
        writer.apply(mutation)
        editedDevice = writer
        return writer.toBuffer()
      }
      const tracksChanged =
        mutation.deleteTrackIds.length ||
        mutation.attributeUpdates.length ||
        mutation.commentUpdates.length ||
        mutation.cueUpdates.length ||
        mutation.gridUpdates.length ||
        mutation.keyUpdates.length
      const edited = tracksChanged ? UsbPdbContainer.editTracks(pdbBytes, edit) : edit(pdbBytes)
      await addReplacement(pdbPath, UsbPdbContainer.preparePublication(edited, pdbBytes))
      if (mutations.deviceLibrary.deleteTrackIds.length && expected.get(extPath)) {
        const extension = await fs.readFile(extPath)
        const updated = pruneUsbPdbExtTracks(
          extension,
          mutations.deviceLibrary.deleteTrackIds,
          snapshots.deviceLibrary?.tracks.map((track) => track.id)
        )
        await addReplacement(extPath, UsbPdbContainer.preparePublication(updated, extension))
      }
    }
    if (mutations.oneLibrary) {
      await mutateUsbOneLibraryCopy(stagedOneLibrary, mutations.oneLibrary, root)
      if ((await usbFileHash(stagedOneLibrary)) !== oneSourceHash)
        replacements.push({ target: onePath, staged: stagedOneLibrary })
    }
    const removed: UsbTrackRecord[] = []
    const retained: UsbTrackRecord[] = []
    for (const type of Object.keys(snapshots) as PioneerUsbLibraryType[]) {
      const snapshot: UsbLibrarySnapshot = snapshots[type]!
      for (const track of snapshot.tracks)
        (mutations[type]?.deleteTrackIds.includes(track.id) ? removed : retained).push(track)
    }
    if (request.operation.kind === 'set-cues' || request.operation.kind === 'shift-grid') {
      const operation = request.operation
      const targets = new Set<string>()
      const flacLocators = new Map<string, UsbFlacCueLocator>()
      const mpegAudio = new Map<string, Buffer>()
      for (const type of Object.keys(active) as PioneerUsbLibraryType[]) {
        const id =
          operation.kind === 'set-cues'
            ? mutations[type]!.cueUpdates[0].trackId
            : mutations[type]!.gridUpdates[0].trackId
        const track = snapshots[type]!.tracks.find((item) => item.id === id)!
        const audio = resolveUsbFile(root, track.filePath)
        const audioKey = usbPathKey(track.filePath)
        if ((await remember(audio)) === null) throw new Error('曲目音频文件不存在')
        if (
          operation.kind === 'set-cues' &&
          ['.flac', '.fla'].includes(path.extname(audio).toLowerCase()) &&
          !flacLocators.has(audioKey)
        )
          flacLocators.set(audioKey, createUsbFlacCueLocator(await fs.readFile(audio)))
        const files = await analysisFiles(root, track, remember)
        if (!files.some((file) => path.extname(file).toUpperCase() === '.DAT'))
          throw new Error('曲目缺少 DAT 分析文件')
        if (
          operation.kind === 'set-cues' &&
          !files.some((file) => path.extname(file).toUpperCase() === '.EXT')
        )
          throw new Error('曲目缺少 EXT 分析文件，无法完整写入 Cue')
        let mpegLocator: UsbMpegCueLocator | undefined
        if (operation.kind === 'set-cues' && path.extname(audio).toLowerCase() === '.mp3') {
          const dat = files.find((file) => path.extname(file).toUpperCase() === '.DAT')!
          const index = readUsbMpegCueIndex(await fs.readFile(dat))
          if (index) {
            if (!mpegAudio.has(audioKey)) mpegAudio.set(audioKey, await fs.readFile(audio))
            mpegLocator = createUsbMpegCueLocator(mpegAudio.get(audioKey)!, index)
          }
        }
        if (operation.kind === 'set-cues' && !mpegLocator)
          validateUsbAnlzMpegCueFamily(
            await Promise.all(
              files
                .filter((file) =>
                  ['.DAT', '.EXT', '.2EX'].includes(path.extname(file).toUpperCase())
                )
                .map((file) => fs.readFile(file))
            ),
            operation.hotCues,
            operation.memoryCues
          )
        for (const file of files) {
          if (targets.has(file)) continue
          const extension = path.extname(file).toUpperCase()
          if (extension === '.CUE')
            throw new Error(`曲目包含尚未验证的分析格式 ${extension}，为避免覆盖设备数据已停止写入`)
          targets.add(file)
          await remember(file)
          const bytes = await fs.readFile(file)
          if (extension === '.3EX') {
            if (!isKnownUsbThreeEx(bytes))
              throw new Error('曲目包含未知的 .3EX 数据，无法确认其独立于 Cue 和网格，已停止写入')
            // Verified embedding-only payloads have no cue/grid fields. Keep
            // them in the read set, but preserve their complete original bytes.
            continue
          }
          if (operation.kind === 'set-cues')
            await addReplacement(
              file,
              writeUsbAnlzCues(
                bytes,
                extension,
                operation.hotCues,
                operation.memoryCues,
                flacLocators.get(audioKey),
                mpegLocator
              )
            )
          else {
            const data = advanced.get(file)
            if (!data) throw new Error('分析文件组不完整')
            await addReplacement(file, data)
          }
        }
      }
    }
    let artworkPaths: string[] = []
    if (!cleanupPaths && removed.some((track) => track.artworkPath)) {
      // Use both post-edit dictionaries, including an untouched library and
      // rows retained for folders, albums or another size of the same image.
      if (editedDevice) artworkPaths = editedDevice.readArtworkPaths()
      if (snapshots.oneLibrary)
        artworkPaths = artworkPaths.concat(readUsbOneLibraryArtworkPaths(stagedOneLibrary))
    }
    // Space cleanup deletes only explicitly selected files, after publishing
    // both catalogs. Never stage, copy or fingerprint the audio here.
    const deletion = cleanupPaths
      ? { files: [] as string[], preserved: 0 }
      : await deleteCandidates(root, removed, retained, artworkPaths, remember)
    const deletions = [...deletion.files, ...(await finalize(replacements))]
    return await finish(replacements, deletions, {
      libraries: Object.keys(active) as PioneerUsbLibraryType[],
      changedFileCount: replacements.length,
      deletedTrackCount: new Set(removed.map((track) => usbPathKey(track.filePath))).size,
      ...(removed.length
        ? {
            deletedTrackFilePaths: [
              ...new Set(
                removed
                  .map((track) => resolveUsbFile(root, track.filePath))
                  .filter((file) => deletion.files.includes(file))
              )
            ]
          }
        : {}),
      deletedFiles: deletion.files.map((file) => path.relative(root, file)),
      preservedSharedFileCount: deletion.preserved
    })
  } catch (error) {
    await cleanupUsbStage(stage)
    throw error
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const discardUsbPreviews = async (root: string, owner: number) => {
  for (const [token, prepared] of pending)
    if (prepared.expiresAt < Date.now() || (prepared.owner === owner && prepared.root === root)) {
      pending.delete(token)
      await cleanupUsbStage(prepared.stage)
    }
}

const commitPreparedUsbWrite = async (prepared: PreparedWrite) => {
  const recovery = usbRecovery()
  if (!prepared.replacements.length && !prepared.deletions.length) return
  if (recovery && !prepared.summary.libraries.includes('engineLibrary'))
    return recovery.commit(prepared)
  await commitUsbFiles(
    prepared.root,
    prepared.replacements,
    prepared.deletions,
    prepared.expected,
    prepared.summary.libraries.includes('engineLibrary')
  )
}

/** Immediate edits hold one lock through preparation and commit, with no preview wait. */
export const executePioneerUsbWrite = async (
  request: PioneerUsbWriteRequest,
  owner: number,
  resolveOperation?: UsbWriteOperationResolver,
  inspectPrepared?: (replacements: readonly UsbReplacement[]) => Promise<void>,
  engineSong?: EngineSongChange
): Promise<PioneerUsbWriteResponse> => {
  try {
    validateRequest(request)
    if (requiresPioneerUsbDeleteConfirmation(request.operation.kind))
      throw new Error('删除操作必须经过删除确认')
    const { root, deviceIdentity } = await assertUsbRoot(
      request.rootPath,
      request.libraryType === 'engineLibrary'
    )
    return await withUsbLock(root, async () => {
      await discardUsbPreviews(root, owner)
      const prepared = await prepareUsbWriteFiles(
        root,
        request,
        owner,
        resolveOperation,
        engineSong
      )
      try {
        await inspectPrepared?.(prepared.replacements)
        // Preparation can take time; still reject another editor starting before commit.
        const current = await assertUsbRoot(root, request.libraryType === 'engineLibrary')
        if (current.deviceIdentity !== deviceIdentity)
          throw new Error('准备期间 U 盘设备发生变化，请重新操作')
        await commitPreparedUsbWrite(prepared)
        return { ok: true, result: prepared.summary }
      } finally {
        await cleanupUsbStage(prepared.stage)
      }
    })
  } catch (error) {
    return {
      ok: false,
      error: errorText(error),
      ...(error instanceof SharedAnalysisConfirmation
        ? { sharedAnalysisRevision: error.revision }
        : {})
    }
  }
}

export const preparePioneerUsbWrite = async (
  request: PioneerUsbWriteRequest,
  owner: number,
  resolveOperation?: UsbWriteOperationResolver,
  inspectPrepared?: (replacements: readonly UsbReplacement[]) => Promise<void>
): Promise<PioneerUsbWriteResponse<PioneerUsbWritePreview>> => {
  try {
    validateRequest(request)
    const { root, deviceIdentity } = await assertUsbRoot(
      request.rootPath,
      request.libraryType === 'engineLibrary'
    )
    return await withUsbLock(root, async () => {
      await discardUsbPreviews(root, owner)
      if (pending.size >= 16) throw new Error('待确认的 U 盘操作过多')
      const prepared = await prepareUsbWriteFiles(root, request, owner, resolveOperation)
      prepared.deviceIdentity = deviceIdentity
      try {
        await inspectPrepared?.(prepared.replacements)
      } catch (error) {
        await cleanupUsbStage(prepared.stage)
        throw error
      }
      const token = randomUUID()
      pending.set(token, prepared)
      const timer = setTimeout(
        () => {
          if (pending.get(token) !== prepared) return
          pending.delete(token)
          void cleanupUsbStage(prepared.stage)
        },
        Math.max(1, prepared.expiresAt - Date.now())
      )
      timer.unref()
      return { ok: true, result: { token, summary: prepared.summary } }
    })
  } catch (error) {
    return { ok: false, error: errorText(error) }
  }
}

export const applyPioneerUsbWrite = async (
  token: string,
  owner: number
): Promise<PioneerUsbWriteResponse> => {
  const prepared = pending.get(token)
  if (!prepared || prepared.owner !== owner)
    return { ok: false, error: '写入预览不存在，请重新预览' }
  pending.delete(token)
  try {
    if (prepared.expiresAt < Date.now()) throw new Error('写入预览已过期，请重新预览')
    const current = await assertUsbRoot(
      prepared.root,
      prepared.summary.libraries.includes('engineLibrary')
    )
    if (current.deviceIdentity !== prepared.deviceIdentity)
      throw new Error('预览后 U 盘设备发生变化，请重新预览')
    return await withUsbLock(prepared.root, async () => {
      await commitPreparedUsbWrite(prepared)
      return { ok: true, result: prepared.summary }
    })
  } catch (error) {
    return { ok: false, error: errorText(error) }
  } finally {
    await cleanupUsbStage(prepared.stage)
  }
}

export async function resolveUsbRecovery(
  rootPath: string,
  action: 'undo' | 'continue' | 'restore',
  revision: string
) {
  if (!['undo', 'continue', 'restore'].includes(action) || !revision)
    throw new Error('无效的恢复请求')
  const { root } = await assertUsbRoot(rootPath, false)
  return withUsbLock(root, async () => {
    const store = usbRecovery()
    if (!store) throw new Error('未初始化设备恢复目录')
    await store.resolve(root, action, revision)
    return true
  })
}
