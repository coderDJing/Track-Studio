import { isQqPendingPath } from '@shared/qqMusic'
import { t } from '@renderer/utils/translate'
import confirm from '@renderer/components/confirmDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import {
  NETEASE_DOWNLOADED_UUID,
  applyNeteaseAnalysisToSong,
  isNeteasePendingPath,
  isNeteasePlaylistUuid,
  isNeteasePreviewUrl,
  parseNeteasePendingSongId,
  parseNeteaseSongId
} from './neteaseSongs'
import {
  queueMainPlayerPlayingAnalysis,
  resolveBrowserMainPlayerAnalysisIntent
} from './playlistAnalysisGate'
import { invoke } from './neteaseIpc'
import type { NeteaseDeleteLocalResult } from '../../../shared/netease'
import type { ISongInfo } from '../../../types/globals'

/**
 * 网易云曲目的本地文件侧动作：下载进 .store、路径解析、分析缓存补齐、已下载摘要。
 * 需要改歌单树、登录态或云端歌单的流程留在 neteaseActions。
 */

export const buildRowFromDownloaded = (item: {
  songId: string
  filePath: string
  title: string
  artist: string
}): ISongInfo => {
  const baseName = item.filePath.split(/[/\\]/).pop() || item.title || item.songId
  const ext = baseName.split('.').pop() || ''
  return {
    filePath: item.filePath,
    fileName: baseName,
    fileFormat: ext ? ext.toUpperCase() : '',
    cover: null,
    title: item.title || baseName,
    artist: item.artist || undefined,
    album: undefined,
    duration: '',
    genre: undefined,
    label: undefined,
    bitrate: undefined,
    container: ext ? ext.toUpperCase() : undefined,
    neteaseSongId: item.songId,
    neteaseDownloaded: true
  }
}

/**
 * 下载状态变了，两个视图都可能要刷新：
 *   - 「查看已下载」的内容变了；
 *   - 正在看的网易云歌单里，那一行的「已下载」标记变了。
 * 只对有意义的 uuid 发事件，别的视图不该因为一次下载被重载。
 */
export const refreshNeteaseViews = (playlistUuid?: string): void => {
  const runtime = useRuntimeStore()
  emitter.emit('netease/downloadedChanged')
  const targets = new Set<string>([NETEASE_DOWNLOADED_UUID])
  if (playlistUuid) targets.add(playlistUuid)
  const current = runtime.songsArea.songListUUID
  if (isNeteasePlaylistUuid(current)) targets.add(current)
  for (const uuid of targets) {
    emitter.emit('songsArea/reload-if-current', { uuid })
  }
}

/**
 * 删除本地缓存（文件进回收站；SET 引用的会先被收进 SET 托管）。
 *
 * 返回 true 表示确实删了——用户取消确认时返回 false，调用方
 * （播放器菜单的「已下载」标记）据此决定要不要改状态。
 */
export const deleteNeteaseLocalFiles = async (
  songIds: string[],
  options?: { confirm?: boolean }
): Promise<boolean> => {
  const ids = songIds.map((id) => String(id)).filter(Boolean)
  if (ids.length === 0) return false
  if (options?.confirm !== false) {
    const answer = await confirm({
      confirmText: t('netease.removeLocalFile'),
      title: t('netease.removeLocalFile'),
      content: [t('netease.deleteLocalConfirm', { count: ids.length })],
      confirmShow: true
    })
    if (answer !== 'confirm') return false
  }
  try {
    const result = await invoke<NeteaseDeleteLocalResult>('netease:delete-local', { songIds: ids })
    if (result.removed > 0) refreshNeteaseViews()
    if (result.setProtectionFailed > 0) {
      await confirm({
        title: t('netease.removeLocalFile'),
        content: [
          t('netease.deleteLocalSetProtectionFailed', { count: result.setProtectionFailed })
        ],
        confirmShow: false
      })
    }
    return result.removed > 0
  } catch (error) {
    const message = error instanceof Error ? error.message : t('common.unknownError')
    await confirm({
      title: t('netease.removeLocalFile'),
      content: [message],
      confirmShow: false
    })
    return false
  }
}

type NeteaseDownloadOutcome = {
  items?: Array<{ songId: string }>
  failed?: Array<{ songId: string; error: string }>
}

/** 一首都没失败才算成功——调用方拿它决定「已下载」标记要不要翻 */
const isFullyDownloaded = (result: NeteaseDownloadOutcome | undefined): boolean =>
  (result?.failed?.length ?? 0) === 0 && (result?.items?.length ?? 0) > 0

/** 单首下载（曲目行菜单）：只落 `.store`，不进任何库 */
export const downloadNeteaseTracks = async (songIds: string[]): Promise<boolean> => {
  const ids = songIds.map((id) => String(id)).filter(Boolean)
  if (ids.length === 0) return false
  const runtime = useRuntimeStore()
  runtime.isProgressing = true
  try {
    const result = await invoke<NeteaseDownloadOutcome>('netease:ensure-downloaded', {
      songIds: ids
    })
    if ((result?.items?.length ?? 0) > 0) refreshNeteaseViews()
    const failed = Array.isArray(result?.failed) ? result.failed : []
    if (failed.length > 0) {
      const reasons = failed
        .map((entry) => String(entry?.error || '').trim())
        .filter(Boolean)
        .slice(0, 3)
      await confirm({
        title: t('netease.downloadFailedTitle'),
        content: reasons.length > 0 ? reasons : [t('common.unknownError')],
        confirmShow: false
      })
      return false
    }
    return isFullyDownloaded(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : t('common.unknownError')
    await confirm({
      title: t('netease.downloadFailedTitle'),
      content: [message],
      confirmShow: false
    })
    return false
  } finally {
    runtime.isProgressing = false
  }
}

/**
 * 导出 / 移动到别的库之前，把网易云曲目落成本地文件，返回真实路径。
 *
 * 歌单视图里的行只有流地址。让用户"先去『查看已下载』再操作"是把内部模型
 * 摊到用户面前；正确的做法是这里补一步下载，然后按普通本地文件继续。
 */
export const resolveNeteaseLocalPath = async (songId: string): Promise<string | null> => {
  const id = String(songId || '').trim()
  if (!id) return null
  const runtime = useRuntimeStore()
  runtime.isProgressing = true
  try {
    const result = await invoke<NeteaseDownloadOutcome & { items?: Array<{ filePath?: string }> }>(
      'netease:ensure-downloaded',
      { songIds: [id] }
    )
    const filePath = String(result?.items?.[0]?.filePath || '')
    if (filePath) {
      refreshNeteaseViews()
      return filePath
    }
    const reason = String(result?.failed?.[0]?.error || t('common.unknownError'))
    await confirm({
      title: t('netease.downloadFailedTitle'),
      content: [reason],
      confirmShow: false
    })
    return null
  } catch (error) {
    const message = error instanceof Error ? error.message : t('common.unknownError')
    await confirm({
      title: t('netease.downloadFailedTitle'),
      content: [message],
      confirmShow: false
    })
    return null
  } finally {
    runtime.isProgressing = false
  }
}

function durationStringToMs(duration?: string): number | undefined {
  const parts = String(duration || '')
    .split(':')
    .map((part) => Number(part))
  if (!parts.length || parts.some((part) => !Number.isFinite(part) || part < 0)) return undefined
  const seconds = parts.reduce((total, part) => total * 60 + part, 0)
  if (seconds <= 0) return undefined
  return Math.round(seconds * 1000)
}

export const appendNeteaseSongsToSet = async (options: {
  playlistUuid: string
  songs: ISongInfo[]
  originPlaylistUuid?: string | null
  originPathSnapshot?: string | null
}): Promise<void> => {
  const playlistUuid = String(options.playlistUuid || '').trim()
  const songs = Array.isArray(options.songs) ? options.songs : []
  if (!playlistUuid || songs.length === 0) return
  await invoke('netease:append-to-set', {
    playlistUuid,
    items: songs.map((song) => ({
      songId: String(
        song.neteaseSongId ||
          parseNeteaseSongId(song.filePath) ||
          parseNeteasePendingSongId(song.filePath) ||
          ''
      ),
      title: song.title,
      artist: song.artist,
      album: song.album,
      duration: song.duration,
      durationMs: durationStringToMs(song.duration),
      analysis: {
        key: song.key,
        keyAnalysisAlgorithmVersion: song.keyAnalysisAlgorithmVersion,
        energyScore: song.energyScore,
        energyAlgorithmVersion: song.energyAlgorithmVersion,
        energyAnalysis: song.energyAnalysis,
        hotCues: Array.isArray(song.hotCues) ? song.hotCues.map((cue) => ({ ...cue })) : [],
        memoryCues: Array.isArray(song.memoryCues) ? song.memoryCues.map((cue) => ({ ...cue })) : []
      },
      originPlaylistUuid: options.originPlaylistUuid,
      originPathSnapshot: options.originPathSnapshot
    }))
  })
  try {
    emitter.emit('playlistContentChanged', { uuids: [playlistUuid] })
    emitter.emit('setList/itemsChanged', { uuids: [playlistUuid] })
    emitter.emit('songsArea/clipboardHint', { message: t('library.addToSet') })
  } catch {}
}

let pendingSetLoads = 0
let ownsSetLoadProgress = false

export const fulfillNeteasePendingSetSong = async (
  song: ISongInfo,
  isCurrent = () => true
): Promise<ISongInfo | null> => {
  const songId = String(
    song.neteaseSongId ||
      parseNeteasePendingSongId(song.filePath) ||
      parseNeteaseSongId(song.filePath) ||
      ''
  )
  const qqPending = isQqPendingPath(song.filePath)
  if (!songId && !qqPending) return null
  const runtime = useRuntimeStore()
  const sourceListUuid = runtime.songsArea.songListUUID
  if (pendingSetLoads === 0) {
    ownsSetLoadProgress = !runtime.isProgressing
    runtime.isProgressing = true
  }
  pendingSetLoads++
  try {
    const result = await invoke<{ filePath?: string; error?: string }>(
      qqPending ? 'qqmusic:fulfill-set' : 'netease:fulfill-pending-set',
      qqPending
        ? song.setItemId
          ? { filePath: song.filePath, setItemId: song.setItemId }
          : song.filePath
        : { songId }
    )
    if (!isCurrent()) return null
    if (!result?.filePath) {
      await confirm({
        title: t(qqPending ? 'qqMusic.downloadState.failed' : 'netease.downloadFailedTitle'),
        content: [String(result?.error || t('common.unknownError'))],
        confirmShow: false
      })
      return null
    }
    if (!qqPending) {
      refreshNeteaseViews()
      if (song.setItemId && sourceListUuid) {
        emitter.emit('setList/itemsChanged', { uuids: [sourceListUuid] })
        emitter.emit('playlistContentChanged', { uuids: [sourceListUuid] })
      }
    }
    const fileName = result.filePath.split(/[/\\]/).pop() || song.fileName
    const ext = fileName.split('.').pop() || ''
    return {
      ...song,
      filePath: result.filePath,
      fileName,
      fileFormat: ext ? ext.toUpperCase() : song.fileFormat,
      neteaseDownloaded: qqPending ? undefined : true,
      neteasePendingDownload: false,
      neteasePendingStatus: undefined,
      neteasePendingError: undefined,
      qqMusicDownloadIssue: undefined,
      qqMusicDownloadActive: undefined
    }
  } catch (error) {
    if (!isCurrent()) return null
    const message = error instanceof Error ? error.message : t('common.unknownError')
    await confirm({
      title: t(qqPending ? 'qqMusic.downloadState.failed' : 'netease.downloadFailedTitle'),
      content: [message],
      confirmShow: false
    })
    return null
  } finally {
    pendingSetLoads--
    if (pendingSetLoads === 0 && ownsSetLoadProgress) runtime.isProgressing = false
  }
}

export const isNeteasePendingSetSong = (song: ISongInfo | null | undefined): boolean =>
  Boolean(song?.neteasePendingDownload) ||
  isNeteasePendingPath(song?.filePath) ||
  isQqPendingPath(song?.filePath)

type DownloadedItem = { songId?: string; filePath?: string }

/** 把需要落地的 songId 下到 `.store/`，返回 songId -> 本地路径；失败的不进表，并提示 */
const downloadNeteaseLocalPathBySongId = async (
  songIds: string[],
  pendingSongIds: Iterable<string> = []
): Promise<Map<string, string>> => {
  const uniqueIds = [...new Set(songIds.filter((id) => id))]
  const pending = new Set(pendingSongIds)
  const byId = new Map<string, string>()
  if (uniqueIds.length === 0) return byId

  const runtime = useRuntimeStore()
  runtime.isProgressing = true
  try {
    const result = await invoke<{
      items?: DownloadedItem[]
      failed?: Array<{ songId?: string; error?: string }>
    }>('netease:ensure-downloaded', { songIds: uniqueIds })
    for (const item of result?.items || []) {
      if (item?.songId && item?.filePath) byId.set(item.songId, item.filePath)
    }
    for (const songId of uniqueIds) {
      if (pending.has(songId) && byId.get(songId)) {
        await invoke('netease:fulfill-pending-set', { songId })
      }
    }
    refreshNeteaseViews()
    const failed = (result?.failed || []).filter((item) => item?.songId && !byId.has(item.songId))
    if (failed.length > 0) {
      await confirm({
        title: t('netease.downloadFailedTitle'),
        content: failed.slice(0, 5).map((item) => String(item.error || item.songId)),
        confirmShow: false
      })
    }
  } finally {
    runtime.isProgressing = false
  }
  return byId
}

export function neteaseSongLookupId(song: Pick<ISongInfo, 'filePath' | 'neteaseSongId'>): string {
  return (
    parseNeteasePendingSongId(String(song.filePath || '')) ||
    parseNeteaseSongId(String(song.filePath || '')) ||
    String(song.neteaseSongId || '')
  )
}

function needsNeteaseLocalFile(
  song: Pick<ISongInfo, 'filePath' | 'neteasePendingDownload'>
): boolean {
  const filePath = String(song.filePath || '')
  return (
    isNeteasePreviewUrl(filePath) ||
    isNeteasePendingPath(filePath) ||
    Boolean(song.neteasePendingDownload)
  )
}

function withLocalNeteasePath(song: ISongInfo, localPath: string): ISongInfo {
  const fileName = localPath.split(/[/\\]/).pop() || song.fileName
  const ext = fileName.split('.').pop() || ''
  return {
    ...song,
    filePath: localPath,
    fileName,
    fileFormat: ext ? ext.toUpperCase() : song.fileFormat,
    neteaseLocalPath: localPath,
    neteaseDownloaded: true,
    neteasePendingDownload: false,
    neteasePendingStatus: undefined,
    neteasePendingError: undefined
  }
}

/** 导出 / 分析开始前：把流地址或待下载占位换成 `.store` 里的真实路径，失败的不往下传 */
export const ensureNeteaseLocalFilePaths = async (filePaths: string[]): Promise<string[]> => {
  const paths = Array.isArray(filePaths)
    ? filePaths.filter((item) => typeof item === 'string' && item.trim())
    : []
  if (paths.length === 0) return []

  const pendingIds: string[] = []
  const uniqueIds: string[] = []
  for (const filePath of paths) {
    const pendingId = parseNeteasePendingSongId(filePath)
    const previewId = parseNeteaseSongId(filePath)
    const songId = pendingId || previewId
    if (!songId) continue
    uniqueIds.push(songId)
    if (pendingId) pendingIds.push(pendingId)
  }
  const byId =
    uniqueIds.length > 0
      ? await downloadNeteaseLocalPathBySongId(uniqueIds, pendingIds)
      : new Map<string, string>()
  const ready: string[] = []
  for (const filePath of paths) {
    const songId = parseNeteasePendingSongId(filePath) || parseNeteaseSongId(filePath)
    if (!songId) {
      ready.push(filePath)
      continue
    }
    const localPath = byId.get(songId)
    if (localPath) ready.push(localPath)
  }
  return ready
}

/**
 * 切歌自动分析：预览地址或占位路径不能直接进队列。
 * 浏览器模式只提升已在队列里的任务，这里不会为了分析去下载。
 * 非浏览器模式会先下载到 `.store/`，再用真实路径排队。
 */
export const queueNeteaseAwarePlayingAnalysis = (
  runtime: Parameters<typeof queueMainPlayerPlayingAnalysis>[0],
  filePath?: string | null
): void => {
  const path = String(filePath || '').trim()
  if (!path) return
  if (!isNeteasePreviewUrl(path) && !isNeteasePendingPath(path)) {
    queueMainPlayerPlayingAnalysis(runtime, path)
    return
  }
  if (isNeteasePendingPath(path)) return
  if (resolveBrowserMainPlayerAnalysisIntent(runtime) !== 'immediate') return
  void (async () => {
    const ready = await ensureNeteaseLocalFilePaths([path])
    if (ready[0]) queueMainPlayerPlayingAnalysis(runtime, ready[0])
  })()
}

/** 导出等需要完整曲目对象的操作：先下载再返回带真实路径的副本，失败的一首不往下传 */
export const mapNeteaseSongsToLocalFiles = async (songs: ISongInfo[]): Promise<ISongInfo[]> => {
  const list = Array.isArray(songs) ? songs : []
  if (list.length === 0) return []
  const pendingIds: string[] = []
  const uniqueIds: string[] = []
  for (const song of list) {
    if (!needsNeteaseLocalFile(song)) continue
    const songId = neteaseSongLookupId(song)
    if (!songId) continue
    uniqueIds.push(songId)
    if (isNeteasePendingPath(song.filePath) || song.neteasePendingDownload) pendingIds.push(songId)
  }
  const byId =
    uniqueIds.length > 0
      ? await downloadNeteaseLocalPathBySongId(uniqueIds, pendingIds)
      : new Map<string, string>()
  const ready: ISongInfo[] = []
  for (const song of list) {
    if (isQqPendingPath(song.filePath)) {
      const resolved = await fulfillNeteasePendingSetSong(song)
      if (resolved) ready.push(resolved)
      continue
    }
    if (!needsNeteaseLocalFile(song)) {
      ready.push(song)
      continue
    }
    const localPath = byId.get(neteaseSongLookupId(song)) || ''
    if (!localPath) continue
    ready.push(withLocalNeteasePath(song, localPath))
  }
  return ready
}

/**
 * 只查询已经落在 `.store` 里的文件，不触发下载。
 * 分析、在文件夹中显示这类动作不能为了打开菜单或试听去占下载额度。
 */
export const resolveExistingNeteaseLocalPaths = async (
  songIds: string[]
): Promise<Map<string, string>> => {
  const uniqueIds = [
    ...new Set(
      (Array.isArray(songIds) ? songIds : []).map((id) => String(id || '').trim()).filter(Boolean)
    )
  ]
  const byId = new Map<string, string>()
  if (uniqueIds.length === 0) return byId
  const result = await invoke<{ items?: DownloadedItem[] }>('netease:resolve-local', {
    songIds: uniqueIds
  })
  for (const item of result?.items || []) {
    if (item?.songId && item?.filePath) byId.set(item.songId, item.filePath)
  }
  return byId
}

/** 用 NeteaseLibrary / `.store` 缓存给已下载曲目补上分析字段，不改 display filePath。 */
export const hydrateNeteaseSongAnalysis = async (songs: ISongInfo[]): Promise<ISongInfo[]> => {
  const list = Array.isArray(songs) ? songs : []
  if (list.length === 0) return []
  const requests: Array<{ songId?: string; filePath?: string }> = []
  for (const song of list) {
    const localPath = String(
      song.neteaseLocalPath || (!needsNeteaseLocalFile(song) ? song.filePath : '') || ''
    ).trim()
    const songId = neteaseSongLookupId(song)
    if (!songId && !localPath) continue
    requests.push({
      songId: songId || undefined,
      filePath: localPath || undefined
    })
  }
  if (requests.length === 0) return list
  const result = await invoke<{
    items?: Array<{
      songId?: string
      localPath?: string
      listRoot?: string
      analysis?: Partial<ISongInfo> | null
    }>
  }>('netease:analysis-cache', { items: requests })
  const bySongId = new Map<
    string,
    { songId?: string; localPath?: string; listRoot?: string; analysis?: Partial<ISongInfo> | null }
  >()
  const byPath = new Map<
    string,
    { songId?: string; localPath?: string; listRoot?: string; analysis?: Partial<ISongInfo> | null }
  >()
  for (const item of result?.items || []) {
    if (item?.songId) bySongId.set(item.songId, item)
    if (item?.localPath) byPath.set(item.localPath, item)
  }
  return list.map((song) => {
    const songId = neteaseSongLookupId(song)
    const item =
      (songId ? bySongId.get(songId) : undefined) ||
      (song.neteaseLocalPath ? byPath.get(song.neteaseLocalPath) : undefined) ||
      (song.filePath ? byPath.get(song.filePath) : undefined)
    if (!item) return song
    return applyNeteaseAnalysisToSong(song, {
      localPath: item.localPath,
      listRoot: item.listRoot,
      analysis: item.analysis
    })
  })
}

/** 把已下载曲目换成 `.store` 真实路径；未下载的一首不往下传，也不会开始下载 */
export const mapExistingNeteaseSongsToLocalFiles = async (
  songs: ISongInfo[]
): Promise<ISongInfo[]> => {
  const list = Array.isArray(songs) ? songs : []
  if (list.length === 0) return []
  const uniqueIds: string[] = []
  for (const song of list) {
    if (!needsNeteaseLocalFile(song)) continue
    const songId = neteaseSongLookupId(song)
    if (songId) uniqueIds.push(songId)
  }
  const byId =
    uniqueIds.length > 0
      ? await resolveExistingNeteaseLocalPaths(uniqueIds)
      : new Map<string, string>()
  const ready: ISongInfo[] = []
  for (const song of list) {
    if (!needsNeteaseLocalFile(song)) {
      ready.push(song)
      continue
    }
    const localPath = byId.get(neteaseSongLookupId(song)) || ''
    if (!localPath) continue
    ready.push(withLocalNeteasePath(song, localPath))
  }
  return ready
}

export type NeteaseImportEstimate = {
  trackCount: number
  estimatedBytes: number
  level: 'jymaster' | 'lossless' | 'exhigh' | 'standard'
}

export const loadNeteaseImportEstimate = async (
  playlistId: string
): Promise<NeteaseImportEstimate> => {
  const result = await invoke<NeteaseImportEstimate>('netease:import-estimate', { playlistId })
  return {
    trackCount: Number(result?.trackCount) || 0,
    estimatedBytes: Number(result?.estimatedBytes) || 0,
    level:
      result?.level === 'jymaster' || result?.level === 'exhigh' || result?.level === 'standard'
        ? result.level
        : 'lossless'
  }
}

export type NeteaseDownloadedSummary = {
  count: number
  totalBytes: number
  orphanCount: number
  orphanSongIds: string[]
}

const EMPTY_SUMMARY: NeteaseDownloadedSummary = {
  count: 0,
  totalBytes: 0,
  orphanCount: 0,
  orphanSongIds: []
}

export const loadNeteaseDownloadedSummary = async (): Promise<NeteaseDownloadedSummary> => {
  try {
    const result = await invoke<NeteaseDownloadedSummary>('netease:downloaded-summary')
    return {
      count: Number(result?.count) || 0,
      totalBytes: Number(result?.totalBytes) || 0,
      orphanCount: Number(result?.orphanCount) || 0,
      orphanSongIds: Array.isArray(result?.orphanSongIds) ? result.orphanSongIds : []
    }
  } catch {
    return EMPTY_SUMMARY
  }
}

/** 一次性清掉"已不在任何歌单"的缓存文件（用户点了才做，绝不自动） */
export const cleanupNeteaseOrphans = async (summary: NeteaseDownloadedSummary): Promise<void> => {
  if (summary.orphanSongIds.length === 0) return
  await deleteNeteaseLocalFiles(summary.orphanSongIds)
}

/** 「共 N 首 · 12.3GB · 其中 M 首已不在歌单」这种摘要文案 */
export const formatNeteaseDownloadedSummary = (
  summary: NeteaseDownloadedSummary
): { total: string; orphan: string } => {
  const size = formatBytes(summary.totalBytes)
  return {
    total: size
      ? `${t('netease.totalTracks', { count: summary.count })} · ${t('netease.totalSize', { size })}`
      : t('netease.totalTracks', { count: summary.count }),
    orphan: summary.orphanCount > 0 ? String(summary.orphanCount) : ''
  }
}

export const formatBytes = (bytes: number): string => {
  const value = Number(bytes) || 0
  if (value <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let size = value
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit += 1
  }
  return `${size >= 10 || unit === 0 ? Math.round(size) : size.toFixed(1)}${units[unit]}`
}

export const formatNeteaseImportEstimate = (estimate: NeteaseImportEstimate): string => {
  const size = formatBytes(estimate.estimatedBytes) || '0B'
  const levelLabel =
    estimate.level === 'jymaster'
      ? t('netease.settings.qualityJymaster')
      : estimate.level === 'exhigh'
        ? t('netease.settings.qualityExhigh')
        : estimate.level === 'standard'
          ? t('netease.settings.qualityStandard')
          : t('netease.settings.qualityLossless')
  return t('netease.importEstimate', {
    count: estimate.trackCount,
    size,
    level: levelLabel
  })
}
