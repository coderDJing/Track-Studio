import path = require('path')
import fs = require('fs-extra')
import { v4 as uuidV4 } from 'uuid'
import store from '../store'
import { loadLibraryNodes } from '../libraryTreeDb'
import { appendSetItems } from '../setListDb'
import { removeSongCacheEntry, upsertSongCacheEntry } from '../libraryCacheDb'
import { scanSongList } from './scanSongs'
import { buildSetAnalysisSnapshot } from './setAnalysisSnapshot'
import { getSetCustodyDirAbs } from './setCustody'
import { getQqDownloadRoot } from '../qqMusic/downloadPath'
import { isUnderPath } from '../libraryCacheDb/pathResolvers'
import { transferCopiedTrackAnalysisCaches } from '../netease/importAnalysisTransfer'
import { mainFilePathKey } from '../filePathComparison'
import { getNodeAbsPath } from '../curatedLibrarySync/paths'
import type { SetCustodyAppendPayload } from '../../shared/setCustody'

export type SetCustodyProgress =
  { phase: 'copying'; done: number; total: number } | { phase: 'saving' }

export class SetCustodyDestinationUnavailableError extends Error {
  constructor() {
    super('目标 SET 歌单不存在')
  }
}

export async function assertSetCustodyDestination(playlistUuid: string) {
  const node = (loadLibraryNodes() || []).find((row) => row.uuid === playlistUuid)
  if (node?.nodeType !== 'setList') throw new SetCustodyDestinationUnavailableError()
  const directory = getNodeAbsPath(playlistUuid)
  if (!directory || !(await fs.stat(directory).catch(() => null))?.isDirectory()) {
    throw new SetCustodyDestinationUnavailableError()
  }
}

/** 复制外部音频到现有 SET 托管区，全部就绪后一次性加入歌单。 */
export async function appendSetCustodyItems(
  payload: SetCustodyAppendPayload,
  onProgress?: (progress: SetCustodyProgress) => void,
  verifyCopiedSource?: () => Promise<void>
) {
  if (!store.databaseDir) throw new Error('音乐库尚未就绪')
  await assertSetCustodyDestination(payload?.playlistUuid)
  if (!Array.isArray(payload.items) || !payload.items.length) return []

  const custodyRoot = getSetCustodyDirAbs()
  const qqDownloadRoot = getQqDownloadRoot(store.databaseDir)
  const qqCopies: Array<{ sourcePath: string; destPath: string }> = []
  const batchDir = path.join(custodyRoot, `external_${uuidV4()}`)
  const sources = new Map<
    string,
    { filePath: string; song: SetCustodyAppendPayload['items'][number]['song'] }
  >()
  for (const { song } of payload.items) {
    const filePath = String(song?.filePath || '').trim()
    if (!filePath || !path.isAbsolute(filePath)) throw new Error('音频路径无效')
    const key = mainFilePathKey(filePath)
    if (!sources.has(key)) sources.set(key, { filePath, song })
  }
  const copies = new Map<string, { filePath: string; size: number; mtimeMs: number }>()
  let inserted: ReturnType<typeof appendSetItems>
  try {
    onProgress?.({ phase: 'copying', done: 0, total: sources.size })
    // 独立子目录保留文件名；同一文件的重复歌单行共用一份托管音频。
    for (const [key, { filePath: sourcePath }] of sources) {
      const before = await fs.stat(sourcePath)
      if (!before.isFile()) throw new Error(`音频文件不存在：${sourcePath}`)
      const targetPath = path.join(batchDir, String(copies.size + 1), path.basename(sourcePath))
      await fs.ensureDir(path.dirname(targetPath))
      await fs.copyFile(sourcePath, targetPath, fs.constants.COPYFILE_EXCL)
      const [after, copied] = await Promise.all([fs.stat(sourcePath), fs.stat(targetPath)])
      if (
        before.size !== after.size ||
        before.mtimeMs !== after.mtimeMs ||
        copied.size !== before.size
      )
        throw new Error(`复制期间音频文件发生变化：${sourcePath}`)
      copies.set(key, { filePath: targetPath, size: copied.size, mtimeMs: copied.mtimeMs })
      if (isUnderPath(qqDownloadRoot, sourcePath)) {
        qqCopies.push({ sourcePath, destPath: targetPath })
      }
      onProgress?.({ phase: 'copying', done: copies.size, total: sources.size })
    }
    if (verifyCopiedSource) await verifyCopiedSource()

    // 从实际复制文件读取标签，不将 U 盘运行时身份或路径写进本地歌曲缓存。
    onProgress?.({ phase: 'saving' })
    const scanned = await scanSongList(
      [...copies.values()].map((entry) => entry.filePath),
      store.settingConfig?.audioExt || [],
      payload.playlistUuid,
      { enablePostScanTasks: false }
    )
    const scannedByPath = new Map(
      scanned.scanData.map((song) => [mainFilePathKey(song.filePath), song])
    )
    for (const [sourceKey, { song: source }] of sources) {
      const copied = copies.get(sourceKey)!
      const scannedSong = scannedByPath.get(mainFilePathKey(copied.filePath))
      if (!scannedSong) throw new Error(`读取托管音频失败：${copied.filePath}`)
      const info = {
        ...scannedSong,
        ...buildSetAnalysisSnapshot(source),
        bpm: source.bpm,
        beatGridMap: source.beatGridMap,
        beatGridSource: source.beatGridSource,
        beatGridStatus: source.beatGridStatus,
        beatGridAlgorithmVersion: source.beatGridAlgorithmVersion,
        rekordboxGridEntries: source.rekordboxGridEntries,
        timeBasisOffsetMs: source.timeBasisOffsetMs,
        timeBasisOffsetAlgorithmVersion: source.timeBasisOffsetAlgorithmVersion,
        hotCues: source.hotCues || [],
        memoryCues: source.memoryCues || []
      }
      const saved = await upsertSongCacheEntry(custodyRoot, copied.filePath, {
        size: copied.size,
        mtimeMs: copied.mtimeMs,
        info
      })
      if (!saved) throw new Error('写入托管歌曲缓存失败')
    }
    await assertSetCustodyDestination(payload.playlistUuid)
    inserted = appendSetItems(
      payload.playlistUuid,
      payload.items.map(({ song, originPathSnapshot }) => ({
        filePath: copies.get(mainFilePathKey(song.filePath))!.filePath,
        originPathSnapshot,
        analysis: buildSetAnalysisSnapshot(song)
      }))
    )
    if (inserted.length !== payload.items.length) throw new Error('加入 SET 歌单失败')
  } catch (error) {
    for (const copied of copies.values()) {
      await removeSongCacheEntry(custodyRoot, copied.filePath).catch(() => false)
    }
    await fs.remove(batchDir)
    throw error
  }
  if (qqCopies.length) await transferCopiedTrackAnalysisCaches(qqCopies)
  return inserted
}
