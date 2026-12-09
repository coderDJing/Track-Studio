import type { ISongInfo } from '../types/globals'
import { normalizeFilePathForComparison } from './filePathComparison'

/** 主进程在文件被移动 / 移入回收站后推给 renderer，购物车据此跟踪条目的新位置。 */
export const SONG_CART_PATHS_MOVED_EVENT = 'song-cart:paths-moved'
/** 从购物车往外拖时写入 dataTransfer 的类型，不与普通歌曲拖拽的 x-song-drag 混用。 */
export const SONG_CART_DRAG_MIME = 'application/x-frkb-song-cart'

/**
 * 条目的「出身」。拖出时按出身决定落放语义，购物车本身不改变出身。
 * - library：筛选库 / 精选库里的实体文件
 * - file：不属于任何歌单的散文件（例如 Set 条目被移除后降级）
 */
export type SongCartOriginKind =
  | 'library'
  | 'set'
  | 'mixtape'
  | 'recording'
  | 'external'
  | 'recycle'
  | 'neteaseOnline'
  | 'neteaseDownloaded'
  | 'qq'
  | 'icloud'
  | 'dj'
  | 'file'

export const SONG_CART_ORIGIN_KINDS: readonly SongCartOriginKind[] = [
  'library',
  'set',
  'mixtape',
  'recording',
  'external',
  'recycle',
  'neteaseOnline',
  'neteaseDownloaded',
  'qq',
  'icloud',
  'dj',
  'file'
]

export interface SongCartItem {
  id: string
  addedAtMs: number
  originKind: SongCartOriginKind
  sourceListUuid: string
  sourceLibraryName: string
  originLabel: string
  /** QQ 音乐歌单 id（导入接口按歌单 + mid 定位曲目） */
  qqPlaylistId?: string
  song: ISongInfo
}

export interface SongCartState {
  version: 1
  items: SongCartItem[]
  autoRemoveOnDragOut: boolean
}

export interface SongCartPathsMovedPayload {
  entries: Array<{ from: string; to: string }>
  /** 移动目标歌单目录（renderer 侧的库相对路径），移入回收站时为空 */
  targetDirPath?: string
  recycled?: boolean
}

export const createEmptySongCartState = (): SongCartState => ({
  version: 1,
  items: [],
  autoRemoveOnDragOut: false
})

/** 本地可读文件路径：网易云已下载的行，filePath 是试听地址，真实文件在 neteaseLocalPath。 */
export const resolveSongCartLocalPath = (
  item: Pick<SongCartItem, 'originKind' | 'song'>
): string => {
  const song = item.song
  if (item.originKind === 'neteaseDownloaded') {
    return String(song.neteaseLocalPath || song.filePath || '').trim()
  }
  return String(song.filePath || '').trim()
}

/**
 * 去重键：同一个文件（在线曲目按曲目 ID）只保留一条。
 * 再次拖入同一首歌时只更新它的出身，不新增条目。
 */
export const songCartIdentityKey = (
  item: Pick<SongCartItem, 'originKind' | 'song'>,
  caseInsensitive: boolean
): string => {
  const song = item.song
  if (item.originKind === 'qq') {
    const mid = String(song.qqMusicOrigin?.mid || '').trim()
    if (mid) return `qq:${mid}`
  }
  if (item.originKind === 'icloud' && song.icloudOrigin) {
    return `icloud:${song.icloudOrigin.rootToken}:${song.icloudOrigin.relativePath}`
  }
  if (item.originKind === 'neteaseOnline') {
    const songId = String(song.neteaseSongId || '').trim()
    if (songId) return `netease:${songId}`
  }
  return `file:${normalizeFilePathForComparison(resolveSongCartLocalPath(item), caseInsensitive)}`
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const isOriginKind = (value: unknown): value is SongCartOriginKind =>
  typeof value === 'string' && (SONG_CART_ORIGIN_KINDS as readonly string[]).includes(value)

const normalizeItem = (value: unknown): SongCartItem | null => {
  if (!isRecord(value)) return null
  const song = value.song
  if (!isRecord(song) || typeof song.filePath !== 'string' || !song.filePath.trim()) return null
  if (typeof value.id !== 'string' || !value.id) return null
  if (!isOriginKind(value.originKind)) return null
  const item: SongCartItem = {
    id: value.id,
    addedAtMs: Number.isFinite(Number(value.addedAtMs)) ? Number(value.addedAtMs) : 0,
    originKind: value.originKind,
    sourceListUuid: typeof value.sourceListUuid === 'string' ? value.sourceListUuid : '',
    sourceLibraryName: typeof value.sourceLibraryName === 'string' ? value.sourceLibraryName : '',
    originLabel: typeof value.originLabel === 'string' ? value.originLabel : '',
    song: song as unknown as ISongInfo
  }
  if (typeof value.qqPlaylistId === 'string' && value.qqPlaylistId) {
    item.qqPlaylistId = value.qqPlaylistId
  }
  return item
}

/** 读盘 / 跨进程时的结构校验：坏条目直接丢弃，不让一条脏数据拖垮整个购物车。 */
export const normalizeSongCartState = (value: unknown): SongCartState => {
  if (!isRecord(value)) return createEmptySongCartState()
  const items = Array.isArray(value.items)
    ? value.items.map(normalizeItem).filter((item): item is SongCartItem => item !== null)
    : []
  const seenIds = new Set<string>()
  return {
    version: 1,
    items: items.filter((item) => {
      if (seenIds.has(item.id)) return false
      seenIds.add(item.id)
      return true
    }),
    autoRemoveOnDragOut: value.autoRemoveOnDragOut === true
  }
}

/** 把一批选中的条目挪到 targetIndex（以当前列表下标计），其余条目保持相对顺序。 */
export const reorderSongCartIds = (
  currentIds: readonly string[],
  movingIds: readonly string[],
  targetIndex: number
): string[] => {
  const movingSet = new Set(movingIds)
  const moving = currentIds.filter((id) => movingSet.has(id))
  if (!moving.length) return [...currentIds]
  const remaining = currentIds.filter((id) => !movingSet.has(id))
  const clamped = Math.max(0, Math.min(currentIds.length, Math.round(targetIndex)))
  const movingBefore = currentIds.slice(0, clamped).filter((id) => movingSet.has(id)).length
  const insertIndex = Math.max(0, Math.min(remaining.length, clamped - movingBefore))
  return [...remaining.slice(0, insertIndex), ...moving, ...remaining.slice(insertIndex)]
}
