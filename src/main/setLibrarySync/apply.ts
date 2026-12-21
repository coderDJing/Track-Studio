import path from 'node:path'
import fs from 'fs-extra'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import store from '../store'
import mainWindow from '../window/mainWindow'
import { log } from '../log'
import { getLibraryDb } from '../libraryDb'
import { getSetCustodyDirAbs } from '../services/setCustody'
import { mainFilePathKey } from '../filePathComparison'
import {
  analysisLockEvents,
  hasPendingAnalysisWrite,
  isAnalysisLocked,
  setStoredAnalysisLock
} from '../services/analysisLocks'
import { planSetItemPaths } from './itemPaths'
import { findSongListRoot } from '../services/cacheMaintenance'
import {
  loadSetSongCacheCandidates,
  setSongCacheLookupKey
} from '../services/setListCachedSongScan'
import {
  isPathBusyForRemoteMutation,
  releaseBusyPathsForRemoteMutation
} from '../curatedLibrarySync/busyPaths'
import { notifyTree } from '../curatedLibrarySync/applyUiNotify'
import {
  beginLibraryTreeWatcherBulkOperation,
  waitForLibraryTreeWatcherIdle
} from '../libraryTreeWatcher'
import { acquireLibraryMergeLockAfterMaintenanceIdle } from '../services/libraryMerge/mutationGate'
import { markGlobalSongSearchDirty } from '../services/globalSongSearch'
import { stripMachineLocalSongFields } from '../services/setPackage/manifest'
import { decodeSetPackageWaveforms } from '../services/setPackage/waveformCodec'
import {
  prepareUnifiedDisplayWaveformWrite,
  writePreparedUnifiedDisplayWaveform
} from '../libraryCacheDb/unifiedDisplayWaveformCache'
import { writePreparedWaveformSurface } from '../libraryCacheDb/waveformSurfaceCache'
import { buildWaveformSurfaceCacheDataFromUnifiedDisplay } from '../../shared/waveformSurfaceCache'
import { resolveFilePathInput, resolveListRootInput } from '../libraryCacheDb/pathResolvers'
import { normalizeSongCacheInfoForStorage } from '../libraryCacheDb/songCache'
import { markPlaylistViewSnapshotContentStale } from '../libraryCacheDb/playlistViewSnapshot'
import type { ISongInfo } from '../../types/globals'
import {
  SET_SYNC_ROOT,
  normalizeSetSnapshotBlocks,
  sameSetValue,
  type SetSyncAsset,
  type SetSyncItem,
  type SetSyncSnapshot
} from '../../shared/setLibrarySync'
import { hashFileSha256 } from '../curatedLibrarySync/hashFile'
import { downloadBlobFile } from '../curatedLibrarySync/apiClient'
import { commitSetTree } from './treeTransaction'
import { assertSetDiskUnchanged, setDiskSignature, setLocalGuard, type SetLocalScan } from './scan'
import { readSetCues, withSetCues, type SetItemCues } from '../services/setItemCues'
import { analysisBaseline, readAnalysis, type AnalysisBaseline } from './analysisMerge'
import { readSetAnalysisBases, writeSetSyncBase } from './state'
import { queueSetSyncCleanup, cleanupSetSyncCustody } from './cleanup'
import { findSetItemsByFilePath, listSetItemsByIds } from '../setListDb'

export async function getSetAsset(
  asset: SetSyncAsset,
  directory: string,
  local: Map<string, string>,
  userKey: string,
  signal: AbortSignal,
  assertContext?: () => void
): Promise<string> {
  signal.throwIfAborted()
  const available = local.get(asset.sha256)
  if (available) return available
  const target = path.join(directory, asset.sha256)
  if (await fs.pathExists(target)) {
    const stat = await fs.stat(target)
    if (stat.size === asset.size && (await hashFileSha256(target, signal)) === asset.sha256)
      return target
    // The downloader writes partial bytes at this cache path. Preserve short files for Range
    // continuation; complete/corrupt cache entries must be fetched and verified again.
    signal.throwIfAborted()
    if (stat.size >= asset.size) await fs.remove(target)
  }
  await downloadBlobFile({
    ...asset,
    scope: 'set',
    userKey,
    assertContext,
    expectedSize: asset.size,
    destPath: target,
    signal
  })
  return target
}

export async function applySetSnapshot(
  local: SetLocalScan,
  target: SetSyncSnapshot,
  userKey: string,
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
  assertSyncContext: () => void = () => {},
  options: { releaseBusyTracks?: boolean; baseSnapshot?: SetSyncSnapshot } = {}
): Promise<void> {
  const databaseDir = store.databaseDir
  const db = getLibraryDb()
  const created = new Map<string, string>()
  const assertContext = () => {
    signal.throwIfAborted()
    assertSyncContext()
    if (getLibraryDb() !== db || store.databaseDir !== databaseDir)
      throw new Error('SET_SYNC_CONTEXT_CHANGED')
  }
  try {
    await applyPreparedSnapshot(
      local,
      target,
      userKey,
      signal,
      progress,
      created,
      assertContext,
      options.releaseBusyTracks === true,
      options.baseSnapshot ?? target
    )
  } catch (error) {
    if (db && getLibraryDb() === db && store.databaseDir === databaseDir) {
      for (const [filePath, signature] of created) {
        try {
          if (
            fs.existsSync(filePath) &&
            fs.lstatSync(filePath).isFile() &&
            setDiskSignature(filePath) === signature &&
            ![filePath, path.relative(path.join(databaseDir, 'library'), filePath)].some(
              (itemPath) => findSetItemsByFilePath(itemPath, { requireComplete: true }).length > 0
            )
          )
            fs.unlinkSync(filePath)
        } catch (cleanupError) {
          log.error('[setLibrarySync] failed to remove an unpublished custody file', cleanupError)
        }
      }
    }
    throw error
  }
}

async function applyPreparedSnapshot(
  local: SetLocalScan,
  target: SetSyncSnapshot,
  userKey: string,
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
  created: Map<string, string>,
  assertContext: () => void,
  releaseBusyTracks: boolean,
  baseSnapshot: SetSyncSnapshot
): Promise<void> {
  assertContext()
  const db = getLibraryDb()
  if (!db) throw new Error('SET_SYNC_LIBRARY_NOT_READY')
  const content = (item: SetSyncItem | undefined) =>
    item ? { ...item, blockId: null, analysisLocked: false } : undefined
  const before = new Map(local.snapshot.items.map((i) => [i.id, i]))
  const custody = getSetCustodyDirAbs()
  const getAsset = async (asset: SetSyncAsset) => {
    assertContext()
    const file = await getSetAsset(
      asset,
      local.directory,
      local.files,
      userKey,
      signal,
      assertContext
    )
    assertContext()
    return file
  }
  const previousBases = readSetAnalysisBases(userKey)
  const bases = new Map<string, AnalysisBaseline>()
  const fileAnalysis = new Map<string, string>()
  for (const { analysis } of [...target.items, ...baseSnapshot.items]) {
    if (bases.has(analysis.sha256)) continue
    const value =
      previousBases[analysis.sha256] ??
      analysisBaseline(readAnalysis(await readFile(await getAsset(analysis), { signal }), analysis))
    bases.set(analysis.sha256, value)
    fileAnalysis.set(analysis.sha256, value.otherHash)
  }
  // Preserve the serialized Cue fields exactly. Adding default labels or loop flags
  // here would change the analysis hash immediately after a successful sync.
  const itemCues = (item: SetSyncItem): SetItemCues => {
    const base = bases.get(item.analysis.sha256)!
    return {
      hotCues: base.hotCues ?? [],
      memoryCues: base.memoryCues ?? [],
      setSyncHotCueEdit: base.setSyncHotCueEdit
    }
  }
  const paths = planSetItemPaths(local, target.items, custody, fileAnalysis)
  const changed = target.items.filter(
    (i) => !paths.get(i.id)!.keepLocal || !sameSetValue(content(before.get(i.id)), content(i))
  )
  const lockTargets = new Map<string, { filePath: string; locked: boolean }>()
  for (const item of target.items) {
    const { filePath, keepLocal } = paths.get(item.id)!
    const locked = item.analysisLocked === true
    if (!keepLocal || locked !== (before.get(item.id)?.analysisLocked === true))
      lockTargets.set(mainFilePathKey(filePath), { filePath, locked })
  }
  const blockChanged = target.items.filter(
    (i) => (before.get(i.id)?.blockId ?? null) !== (i.blockId ?? null)
  )
  const targetIds = new Set(target.items.map((i) => i.id))
  const removed = local.snapshot.items.filter((i) => !targetIds.has(i.id))
  const cleanupItems = listSetItemsByIds([...removed, ...changed].map((i) => i.id))
  const prepared: Array<{
    item: SetSyncItem
    filePath: string
    stat: { size: number; mtimeMs: number }
    signature: string
    root: string
    info: ISongInfo
    wave: Awaited<ReturnType<typeof decodeSetPackageWaveforms>> | null
    detail: Buffer | null
  }> = []
  assertSetDiskUnchanged(local)
  for (const [index, item] of changed.entries()) {
    const audio = await getAsset(item.audio)
    const { filePath, keepLocal } = paths.get(item.id)!
    const needsVerification = !keepLocal
    if (!keepLocal) {
      if (!(await fs.pathExists(filePath))) {
        await fs.ensureDir(path.dirname(filePath))
        // Publish a complete verified file; partial downloads never become playable SET entries.
        const temporary = `${filePath}.${randomUUID()}.part`
        try {
          await fs.copyFile(audio, temporary, fs.constants.COPYFILE_EXCL)
          if (
            (await fs.stat(temporary)).size !== item.audio.size ||
            (await hashFileSha256(temporary, signal)) !== item.audio.sha256
          )
            throw new Error('SET_SYNC_HASH_MISMATCH')
          assertContext()
          if (!fs.existsSync(filePath)) {
            fs.renameSync(temporary, filePath)
            created.set(filePath, setDiskSignature(filePath))
          }
        } finally {
          await fs.remove(temporary)
        }
      }
    }
    const signature = setDiskSignature(filePath)
    const stat = await fs.stat(filePath)
    if (
      needsVerification &&
      (stat.size !== item.audio.size ||
        (created.get(filePath) !== signature &&
          (await hashFileSha256(filePath, signal)) !== item.audio.sha256))
    )
      throw new Error('SET_SYNC_HASH_MISMATCH')
    if (isPathBusyForRemoteMutation(filePath)) {
      if (releaseBusyTracks) {
        await releaseBusyPathsForRemoteMutation([filePath])
      }
      if (isPathBusyForRemoteMutation(filePath)) throw new Error('SET_SYNC_BUSY_TRACK')
    }
    const payload = await readFile(await getAsset(item.analysis), { signal })
    if (
      payload.byteLength !== item.analysis.size ||
      createHash('sha256').update(payload).digest('hex') !== item.analysis.sha256
    )
      throw new Error('SET_SYNC_HASH_MISMATCH')
    const raw: unknown = JSON.parse(payload.toString('utf8'))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new Error('SET_SYNC_INVALID_ANALYSIS')
    const { setSyncHotCueEdit: _edit, ...metadata } = raw as Record<string, unknown>
    const info = {
      ...stripMachineLocalSongFields(metadata as Partial<ISongInfo>),
      fileName: item.fileName,
      filePath,
      cover: null
    } as ISongInfo
    let root = filePath.startsWith(custody + path.sep)
      ? custody
      : await findSongListRoot(path.dirname(filePath))
    if (!root) {
      const candidates = await loadSetSongCacheCandidates([filePath])
      root =
        (candidates.get(setSongCacheLookupKey(filePath)) || []).find(
          (c) => c.size === stat.size && Math.abs(c.mtimeMs - stat.mtimeMs) <= 1
        )?.listRoot || null
    }
    if (!root) throw new Error('SET_SYNC_CACHE_ROOT_MISSING')
    let wave: Awaited<ReturnType<typeof decodeSetPackageWaveforms>> | null = null
    if (item.waveform) {
      const bytes = await readFile(await getAsset(item.waveform), { signal })
      if (
        bytes.byteLength !== item.waveform.size ||
        createHash('sha256').update(bytes).digest('hex') !== item.waveform.sha256
      )
        throw new Error('SET_SYNC_HASH_MISMATCH')
      wave = await decodeSetPackageWaveforms(bytes, item.audio.sha256)
    }
    const detail = wave?.detail ? await prepareUnifiedDisplayWaveformWrite(wave.detail) : null
    prepared.push({ item, filePath, stat, signature, root, info, wave, detail })
    progress(index + 1, changed.length)
  }
  const analysisBases = Object.fromEntries(
    baseSnapshot.items.map(({ analysis }) => [analysis.sha256, bases.get(analysis.sha256)!])
  )
  if (!changed.length) progress(0, 0)
  assertContext()
  if (releaseBusyTracks) {
    const removedPaths = removed
      .map((item) => local.records.get(item.id)?.filePath || '')
      .filter(Boolean)
      .map((recordPath) =>
        path.isAbsolute(recordPath)
          ? recordPath
          : path.join(store.databaseDir, 'library', recordPath)
      )
    await releaseBusyPathsForRemoteMutation([
      ...prepared.map((entry) => entry.filePath),
      ...removedPaths
    ])
  }
  if (!(await waitForLibraryTreeWatcherIdle(undefined, signal)))
    throw new Error('SET_SYNC_BUSY_LIBRARY')
  assertContext()
  const release = await acquireLibraryMergeLockAfterMaintenanceIdle(signal)
  const releaseWatcher = beginLibraryTreeWatcherBulkOperation()
  try {
    assertContext()
    assertSetDiskUnchanged(local)
    if (
      store.databaseDir !== path.dirname(path.dirname(local.directory)) ||
      setLocalGuard() !== local.guard
    )
      throw new Error('SET_SYNC_LOCAL_CHANGED')
    for (const entry of prepared) {
      if (setDiskSignature(entry.filePath) !== entry.signature)
        throw new Error('SET_SYNC_LOCAL_CHANGED')
      if (isPathBusyForRemoteMutation(entry.filePath)) throw new Error('SET_SYNC_BUSY_TRACK')
    }
    const oldNodes = new Map(local.snapshot.nodes.map((n) => [n.id, n]))
    const existing = new Set(
      db
        .prepare<{ uuid: string }>('SELECT uuid FROM library_nodes')
        .all()
        .map((r) => r.uuid)
    )
    for (const n of target.nodes) {
      if (existing.has(n.id) && !oldNodes.has(n.id)) throw new Error('SET_SYNC_ID_COLLISION')
    }
    const upsertNode =
      db.prepare(`INSERT INTO library_nodes (uuid, parent_uuid, dir_name, node_type, sort_order)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(uuid) DO UPDATE SET parent_uuid=excluded.parent_uuid,
      dir_name=excluded.dir_name, node_type=excluded.node_type, sort_order=excluded.sort_order`)
    const upsertItem = db.prepare(`INSERT INTO set_items
      (id, playlist_uuid, file_path, sort_order, origin_playlist_uuid, origin_path_snapshot, analysis_json, created_at_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET playlist_uuid=excluded.playlist_uuid,
      file_path=excluded.file_path, sort_order=excluded.sort_order, analysis_json=excluded.analysis_json,
      origin_playlist_uuid=excluded.origin_playlist_uuid, origin_path_snapshot=excluded.origin_path_snapshot,
      created_at_ms=excluded.created_at_ms`)
    const existingCache = db.prepare<{ info_json: string }>(
      'SELECT info_json FROM song_cache WHERE list_root = ? AND file_path = ? AND size = ? AND abs(mtime_ms - ?) <= 1'
    )
    const upsertCache =
      db.prepare(`INSERT INTO song_cache (list_root, file_path, size, mtime_ms, info_json)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(list_root, file_path) DO UPDATE SET
      size=excluded.size, mtime_ms=excluded.mtime_ms, info_json=excluded.info_json`)
    const lockChanges = [...lockTargets.values()].filter(({ filePath, locked }) => {
      if (hasPendingAnalysisWrite(filePath)) throw new Error('SET_SYNC_BUSY_TRACK')
      return isAnalysisLocked(filePath) !== locked
    })
    commitSetTree(local, target, () => {
      for (const { filePath, locked } of lockChanges) setStoredAnalysisLock(db, filePath, locked)
      for (const n of target.nodes) {
        if (!sameSetValue(oldNodes.get(n.id), n))
          upsertNode.run(
            n.id,
            n.parentId === SET_SYNC_ROOT ? local.root.uuid : n.parentId,
            n.name,
            n.type,
            n.order
          )
      }
      for (const old of removed) db.prepare('DELETE FROM set_items WHERE id = ?').run(old.id)
      for (const p of prepared) {
        const previous = local.records.get(p.item.id)
        const keepOrigin = paths.get(p.item.id)!.keepLocal
        upsertItem.run(
          p.item.id,
          p.item.playlistId,
          p.filePath,
          p.item.order,
          keepOrigin ? previous?.originPlaylistUuid || null : null,
          keepOrigin ? previous?.originPathSnapshot || null : null,
          JSON.stringify(withSetCues(stripMachineLocalSongFields(p.info), itemCues(p.item))),
          p.item.createdAtMs
        )
        const rootKey = resolveListRootInput(p.root)
        const fileKey = rootKey ? resolveFilePathInput(rootKey.abs, p.filePath) : null
        if (!rootKey || !fileKey) throw new Error('SET_SYNC_CACHE_ROOT_MISSING')
        // SET edits never replace the source track's Cue definitions.
        const stored = existingCache.get(rootKey.key, fileKey.key, p.stat.size, p.stat.mtimeMs)
        const source = stored ? JSON.parse(stored.info_json) : null
        const cacheInfo = { ...p.info, hotCues: source?.hotCues, memoryCues: source?.memoryCues }
        upsertCache.run(
          rootKey.key,
          fileKey.key,
          p.stat.size,
          p.stat.mtimeMs,
          JSON.stringify(normalizeSongCacheInfoForStorage(cacheInfo, p.filePath))
        )
        markPlaylistViewSnapshotContentStale(rootKey.key)
        if (
          p.wave?.detail &&
          p.detail &&
          !writePreparedUnifiedDisplayWaveform(p.root, p.filePath, p.stat, p.wave.detail, p.detail)
        )
          throw new Error('SET_SYNC_WAVEFORM_WRITE_FAILED')
        const surfaces =
          p.wave?.surfaces ||
          (p.wave?.detail && buildWaveformSurfaceCacheDataFromUnifiedDisplay(p.wave.detail))
        if (surfaces && !writePreparedWaveformSurface(p.root, p.filePath, p.stat, surfaces))
          throw new Error('SET_SYNC_WAVEFORM_WRITE_FAILED')
      }
      const blockSnapshot: SetSyncSnapshot = {
        ...target,
        items: target.items.map((item) => ({ ...item, blockId: item.blockId ?? null }))
      }
      normalizeSetSnapshotBlocks(blockSnapshot)
      const targetBlockRowsByPlaylist = new Map<
        string,
        Array<{ blockId: string; itemId: string }>
      >()
      for (const item of blockSnapshot.items) {
        if (!item.blockId) continue
        const list = targetBlockRowsByPlaylist.get(item.playlistId)
        if (list) list.push({ blockId: item.blockId, itemId: item.id })
        else
          targetBlockRowsByPlaylist.set(item.playlistId, [
            { blockId: item.blockId, itemId: item.id }
          ])
      }
      const existingBlockRows = db
        .prepare<{ playlist_uuid: string; block_id: string; item_id: string }>(
          'SELECT playlist_uuid, block_id, item_id FROM set_order_blocks'
        )
        .all()
      const existingBlockRowsByPlaylist = new Map<string, string[]>()
      for (const row of existingBlockRows) {
        const pair = `${row.block_id}\u0001${row.item_id}`
        const list = existingBlockRowsByPlaylist.get(row.playlist_uuid)
        if (list) list.push(pair)
        else existingBlockRowsByPlaylist.set(row.playlist_uuid, [pair])
      }
      const targetSetListIds = new Set(
        target.nodes.filter((n) => n.type === 'setList').map((n) => n.id)
      )
      const playlistsToUpdate: Array<[string, Array<{ blockId: string; itemId: string }>]> = []
      for (const playlistId of new Set([
        ...targetSetListIds,
        ...existingBlockRowsByPlaylist.keys()
      ])) {
        const desired = targetSetListIds.has(playlistId)
          ? targetBlockRowsByPlaylist.get(playlistId) || []
          : []
        const desiredKey = desired
          .map((entry) => `${entry.blockId}\u0001${entry.itemId}`)
          .sort()
          .join('\u0002')
        const currentKey = (existingBlockRowsByPlaylist.get(playlistId) || []).sort().join('\u0002')
        if (desiredKey !== currentKey) playlistsToUpdate.push([playlistId, desired])
      }
      const deletePlaylistBlocks = db.prepare(
        'DELETE FROM set_order_blocks WHERE playlist_uuid = ?'
      )
      const insertPlaylistBlock = db.prepare(
        'INSERT INTO set_order_blocks (playlist_uuid, block_id, item_id) VALUES (?, ?, ?)'
      )
      for (const [playlistId] of playlistsToUpdate) deletePlaylistBlocks.run(playlistId)
      for (const [playlistId, desired] of playlistsToUpdate) {
        for (const entry of desired)
          insertPlaylistBlock.run(playlistId, entry.blockId, entry.itemId)
      }
      for (const n of local.snapshot.nodes) {
        if (!target.nodes.some((next) => next.id === n.id))
          db.prepare('DELETE FROM library_nodes WHERE uuid = ?').run(n.id)
      }
      // Freeze legacy rows before retiring the old per-file sync records.
      const freeze = db.prepare('UPDATE set_items SET analysis_json = ? WHERE id = ?')
      const applied = new Set(prepared.map(({ item }) => item.id))
      for (const item of target.items) {
        const raw = local.records.get(item.id)?.analysisJson
        if (applied.has(item.id) || readSetCues(raw)) continue
        freeze.run(JSON.stringify(withSetCues(JSON.parse(raw || '{}'), itemCues(item))), item.id)
      }
      writeSetSyncBase(userKey, baseSnapshot, analysisBases)
      queueSetSyncCleanup(cleanupItems)
    })
    if (lockChanges.length) analysisLockEvents.emit('changed')
  } finally {
    releaseWatcher()
    release()
  }
  const affected = new Set([...changed, ...removed, ...blockChanged].map((i) => i.playlistId))
  for (const i of changed) {
    const old = before.get(i.id)
    if (old) affected.add(old.playlistId)
  }
  if (!sameSetValue(local.snapshot.nodes, target.nodes)) await notifyTree()
  if (affected.size) {
    markGlobalSongSearchDirty('setLibrarySync')
    const win = mainWindow.instance
    if (win && !win.isDestroyed())
      win.webContents.send('setLibrarySync/itemsChanged', { uuids: [...affected] })
  }
  await cleanupSetSyncCustody()
}
