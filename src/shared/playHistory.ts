import { isWindowsPathPlatform, normalizeFilePathForComparison } from './filePathComparison'

/** 与 Pioneer 演出历史 ID 段错开，且落在 Number 安全整数范围内。 */
export const PLAY_HISTORY_ROOT_ID = 0x18_0000_0000_0000
export const PLAY_HISTORY_NOTICE_OFFSET = 0xffffffff

export type PlayHistorySourceKind = 'rekordbox' | 'serato' | 'traktor' | 'pioneerUsb'

export type PlayHistoryTrack = {
  position: number
  title: string
  artist: string
  album: string
  genre: string
  filePath: string
  fileName: string
  durationSec: number
  bpm?: number
  key?: string
}

/** 解析器产出的一场演出，尚未绑定曲库身份。 */
export type ParsedHistorySession = {
  sessionId: string
  name: string
  playedOn: string | null
  tracks: PlayHistoryTrack[]
}

export type PlayHistorySessionDraft = ParsedHistorySession & {
  sourceKind: PlayHistorySourceKind
  sourceId: string
}

export type PlayHistoryStoredSession = PlayHistorySessionDraft & {
  key: string
  importedAt: string
}

export type PlayHistoryLibraryMatch = {
  title?: string
  artist?: string
} | null

export type PresentedPlayHistoryTrack = {
  position: number
  title: string
  artist: string
  album: string
  genre: string
  filePath: string
  fileName: string
  durationSec: number
  bpm?: number
  key?: string
  matched: boolean
}

const text = (value: unknown) => String(value ?? '').trim()

const pad = (value: number) => String(value).padStart(2, '0')

const validDate = (year: number, month: number, day: number) => {
  if (year < 1980 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

/** 只接受源数据里明确的日历日期，不把纯数字或模糊文本当成时间。 */
export const reliableCalendarDate = (value: unknown): string | null => {
  const raw = text(value)
  const separated = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?$/)
  if (separated) {
    const year = Number(separated[1])
    const month = Number(separated[2])
    const day = Number(separated[3])
    if (validDate(year, month, day)) return `${separated[1]}-${separated[2]}-${separated[3]}`
  }
  const compact = raw.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (compact) {
    const year = Number(compact[1])
    const month = Number(compact[2])
    const day = Number(compact[3])
    if (validDate(year, month, day)) return `${compact[1]}-${compact[2]}-${compact[3]}`
  }
  return null
}

/** 源记录里的 Unix 秒。只取 UTC 日历日，不生成钟点。 */
export const dateFromUnixSeconds = (value: unknown): string | null => {
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds < 315532800 || seconds > 4102444800) return null
  const date = new Date(seconds * 1000)
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth() + 1
  const day = date.getUTCDate()
  if (!validDate(year, month, day)) return null
  return `${year}-${pad(month)}-${pad(day)}`
}

/** Traktor HistoryData 的 STARTDATE：(year << 16) | (month << 8) | day。 */
export const decodeTraktorStartDate = (value: unknown): string | null => {
  const packed = Number(value)
  if (!Number.isInteger(packed) || packed <= 0) return null
  const year = packed >> 16
  const month = (packed >> 8) & 0xff
  const day = packed & 0xff
  if (!validDate(year, month, day)) return null
  return `${year}-${pad(month)}-${pad(day)}`
}

export const fileNameFromPath = (filePath: string) => {
  const name = filePath.replaceAll('\\', '/').split('/').filter(Boolean).pop() || ''
  return name.trim()
}

export const normalizeHistoryBpm = (value: unknown): number | undefined => {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return undefined
  const bpm = num > 1000 ? num / 100 : num
  if (bpm < 1 || bpm > 999) return undefined
  return Math.round(bpm * 100) / 100
}

export const playHistoryDurationLabel = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const remain = total % 60
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(remain)}`
  }
  return `${minutes}:${pad(remain)}`
}

export const playHistorySessionKey = (
  session: Pick<PlayHistorySessionDraft, 'sourceKind' | 'sourceId' | 'sessionId'>
) => `${session.sourceKind}\u0000${session.sourceId}\u0000${session.sessionId}`

export const playHistorySourceId = (
  sourceKind: PlayHistorySourceKind,
  sourcePath: string,
  libraryType = ''
) => {
  const key = normalizeFilePathForComparison(sourcePath, isWindowsPathPlatform(process.platform))
  if (sourceKind === 'rekordbox') return `rekordbox:${key || 'desktop'}`
  if (sourceKind === 'pioneerUsb') return `pioneer:${libraryType || 'deviceLibrary'}:${key}`
  return `${sourceKind}:${key}`
}

export const isPlayHistoryNodeId = (id: number) =>
  Number.isSafeInteger(id) &&
  id > PLAY_HISTORY_ROOT_ID &&
  id <= PLAY_HISTORY_ROOT_ID + PLAY_HISTORY_NOTICE_OFFSET

export const isPlayHistorySessionNodeId = (id: number) =>
  isPlayHistoryNodeId(id) && id !== PLAY_HISTORY_ROOT_ID + PLAY_HISTORY_NOTICE_OFFSET

const hashSessionKey = (key: string) => {
  let hash = 0x811c9dc5
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return ((hash >>> 0) % 0xfffffffe) + 1
}

/** 同一批 key 的编号稳定；reserved 用来避开其他曲库已经占用的编号。 */
export const assignPlayHistoryNodeIds = (
  sessionKeys: string[],
  reserved: Iterable<number> = []
) => {
  const used = new Set<number>([PLAY_HISTORY_NOTICE_OFFSET])
  for (const id of reserved) {
    if (!isPlayHistorySessionNodeId(id)) continue
    used.add(id - PLAY_HISTORY_ROOT_ID)
  }
  const ids = new Map<string, number>()
  for (const key of [...sessionKeys].sort()) {
    let offset = hashSessionKey(key)
    while (used.has(offset)) offset = offset === 0xfffffffe ? 1 : offset + 1
    used.add(offset)
    ids.set(key, PLAY_HISTORY_ROOT_ID + offset)
  }
  return ids
}

const copyTrack = (track: PlayHistoryTrack, index: number): PlayHistoryTrack => ({
  position: Number(track.position) || index + 1,
  title: text(track.title),
  artist: text(track.artist),
  album: text(track.album),
  genre: text(track.genre),
  filePath: text(track.filePath),
  fileName: text(track.fileName) || fileNameFromPath(text(track.filePath)),
  durationSec: Number(track.durationSec) > 0 ? Number(track.durationSec) : 0,
  ...(track.bpm !== undefined ? { bpm: track.bpm } : {}),
  ...(track.key ? { key: track.key } : {})
})

/**
 * 已存在的场次保持第一次导入时的曲目快照。
 * 再次导入只跳过，不新增一场，也不用新读到的标题覆盖旧快照。
 */
export const mergePlayHistorySessions = (
  existing: PlayHistoryStoredSession[],
  incoming: PlayHistorySessionDraft[],
  importedAt: string
) => {
  const sessions = existing.map((session) => ({
    ...session,
    tracks: session.tracks.map((track, index) => copyTrack(track, index))
  }))
  const indexByKey = new Map(sessions.map((session, index) => [session.key, index]))
  let imported = 0
  let skipped = 0
  for (const draft of incoming) {
    const key = playHistorySessionKey(draft)
    if (indexByKey.has(key)) {
      skipped += 1
      continue
    }
    const stored: PlayHistoryStoredSession = {
      sourceKind: draft.sourceKind,
      sourceId: draft.sourceId,
      sessionId: draft.sessionId,
      name: text(draft.name),
      playedOn: draft.playedOn,
      tracks: draft.tracks.map(copyTrack),
      key,
      importedAt
    }
    indexByKey.set(key, sessions.length)
    sessions.push(stored)
    imported += 1
  }
  return { sessions, imported, skipped }
}

/**
 * 展示用历史记录自己的标题和艺人。
 * library 只表示能否在曲库里定位；即使传入了更新后的标签，也不改历史显示。
 */
export const presentPlayHistoryTrack = (
  track: PlayHistoryTrack,
  library?: PlayHistoryLibraryMatch
): PresentedPlayHistoryTrack => ({
  position: track.position,
  title: text(track.title) || text(track.fileName) || fileNameFromPath(track.filePath),
  artist: text(track.artist),
  album: text(track.album),
  genre: text(track.genre),
  filePath: text(track.filePath),
  fileName: text(track.fileName) || fileNameFromPath(track.filePath),
  durationSec: Number(track.durationSec) > 0 ? Number(track.durationSec) : 0,
  ...(track.bpm !== undefined ? { bpm: track.bpm } : {}),
  ...(track.key ? { key: text(track.key) } : {}),
  matched: Boolean(library)
})
