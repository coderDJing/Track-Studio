import { NeteaseApiError } from './errors'

/**
 * 专辑曲目的在线播放权限。
 *
 * `/weapi/v1/album/{id}`（以及公开的 `/api/v1/album/{id}`）里，`album` 对象经常在，
 * 但 `album.songs` 是空数组；曲目和 `privilege` 在顶层 `songs[]`。
 * 也有响应把权限放在与 songs 平行的 `privileges[]`。曲目自身的 `fee` / `st`
 * 不是播放权限：382082218 的曲目 `fee=8`、`st=1`，真正不可播的是
 * `privilege.st=-100`、`privilege.pl=0`。
 *
 * 整张专辑只用官方「努力争取版权中」文案的条件：拉到的每一首都能读到 privilege，
 * 且每一首都不可在线播放。有的能播、有的不能，或有的缺少 privilege 时，
 * 不把整张专辑说成暂时无法播放（分类为 mixed / privilege-unknown），曲目仍照常写入。
 */

export type AlbumPlaybackKind = 'copyright' | 'mixed' | 'playable' | 'unknown'

export type NeteaseAlbumTracks = {
  ids: string[]
  playback: AlbumPlaybackKind
  /** 诊断短句，不含响应体 */
  reason: string
}

type Json = Record<string, unknown>

const asObj = (value: unknown): Json | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null

const asArr = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const finiteNumber = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

const songIdOf = (row: Json): string => {
  const id = finiteNumber(row.id)
  if (id === null || id === 0) return ''
  return String(id)
}

/**
 * 这一首是不是「版权导致网易云在线不可播放」。
 *
 * - `st === -100`：官方「努力争取版权中」的状态，直接算不可播。
 * - 其它 `st < 0` 必须同时没有可播放码率（`pl === 0`）。
 * - `st >= 0` 不算，哪怕 `fee === 8` 或 `pl === 0`（会员 / 数字专辑未购买，不是这句文案）。
 */
export function isCopyrightUnplayablePrivilege(privilege: unknown): boolean {
  const row = asObj(privilege)
  if (!row) return false
  const st = finiteNumber(row.st)
  if (st === null || st >= 0) return false
  if (st === -100) return true
  return finiteNumber(row.pl) === 0
}

export function albumPlaybackLabel(kind: AlbumPlaybackKind): string {
  if (kind === 'copyright') return 'copyright-unplayable'
  if (kind === 'mixed') return 'mixed'
  if (kind === 'playable') return 'playable'
  return 'privilege-unknown'
}

type PrivilegeSlot = { privilege: Json | null }

function classifySlots(slots: PrivilegeSlot[]): { playback: AlbumPlaybackKind; reason: string } {
  if (slots.length === 0) {
    return { playback: 'unknown', reason: '没有曲目，无法判断在线播放权限' }
  }
  let unplayable = 0
  let playable = 0
  let missing = 0
  const decided: Json[] = []
  for (const slot of slots) {
    const row = slot.privilege
    if (!row || finiteNumber(row.st) === null) {
      missing += 1
      continue
    }
    if (isCopyrightUnplayablePrivilege(row)) {
      unplayable += 1
      decided.push(row)
    } else {
      playable += 1
    }
  }
  if (unplayable === slots.length) {
    return { playback: 'copyright', reason: copyrightReason(decided) }
  }
  if (unplayable > 0) {
    return {
      playback: 'mixed',
      reason: `不可播=${unplayable} 可播=${playable} 缺权限=${missing}，不把整张专辑标成暂时无法播放`
    }
  }
  if (playable === 0) {
    return { playback: 'unknown', reason: `缺权限=${missing}，接口没有可用的 privilege` }
  }
  return { playback: 'playable', reason: `可播=${playable} 缺权限=${missing}` }
}

function copyrightReason(privileges: Json[]): string {
  const sts = privileges.map((row) => finiteNumber(row.st))
  const pls = privileges.map((row) => finiteNumber(row.pl))
  const sameSt = sts.every((value) => value === sts[0])
  const samePl = pls.every((value) => value === pls[0])
  const count = privileges.length
  if (sameSt && samePl && sts[0] !== null) {
    const plText = pls[0] === null ? 'pl=缺失' : `pl=${pls[0]}`
    return `全部 ${count} 首 privilege.st=${sts[0]} ${plText}`
  }
  return `全部 ${count} 首 privilege.st<0 且无播放码率`
}

function usefulSongs(list: unknown[]): Json[] {
  const rows: Json[] = []
  for (const item of list) {
    const row = asObj(item)
    if (row && songIdOf(row)) rows.push(row)
  }
  return rows
}

function hasNestedPrivilege(list: Json[]): boolean {
  return list.some((row) => {
    const privilege = asObj(row.privilege)
    return privilege !== null && finiteNumber(privilege.st) !== null
  })
}

/** 顶层 songs 带 privilege；album.songs 在这条接口上经常是空的。两边都有时用带权限的那份。 */
function chooseSongs(albumSongs: unknown[], topSongs: unknown[]): Json[] {
  const nested = usefulSongs(albumSongs)
  const top = usefulSongs(topSongs)
  if (top.length === 0) return nested
  if (nested.length === 0) return top
  const topHasPrivilege = hasNestedPrivilege(top)
  const nestedHasPrivilege = hasNestedPrivilege(nested)
  if (topHasPrivilege && !nestedHasPrivilege) return top
  if (nestedHasPrivilege && !topHasPrivilege) return nested
  return top.length >= nested.length ? top : nested
}

function privilegeById(privileges: unknown[]): Map<string, Json> {
  const map = new Map<string, Json>()
  for (const item of privileges) {
    const row = asObj(item)
    if (!row) continue
    const id = songIdOf(row)
    if (id) map.set(id, row)
  }
  return map
}

function privilegeForSong(
  song: Json,
  index: number,
  privileges: unknown[],
  byId: Map<string, Json>
): Json | null {
  const nested = asObj(song.privilege)
  if (nested && finiteNumber(nested.st) !== null) return nested
  const id = songIdOf(song)
  const matched = id ? byId.get(id) : undefined
  if (matched && finiteNumber(matched.st) !== null) return matched
  const aligned = asObj(privileges[index])
  if (!aligned || finiteNumber(aligned.st) === null) return nested
  const alignedId = songIdOf(aligned)
  if (!alignedId || alignedId === id) return aligned
  return nested
}

/**
 * 从专辑详情里取出曲目 id 和整张专辑的播放分类。
 * 没有专辑对象、也没有 songs 数组时必须抛，不能当成空专辑。
 */
export function parseAlbumDetailTracks(detail: unknown, albumId: string): NeteaseAlbumTracks {
  const root = asObj(detail)
  if (!root) {
    throw new NeteaseApiError(`专辑 ${albumId} 没有返回详情`, 0, 0)
  }
  const album = asObj(root.album)
  const topIsArray = Array.isArray(root.songs)
  if (!album && !topIsArray) {
    throw new NeteaseApiError(`专辑 ${albumId} 没有返回详情`, 0, finiteNumber(root.code) ?? 0)
  }
  const songs = chooseSongs(asArr(album?.songs), asArr(root.songs))
  const privileges = asArr(root.privileges)
  const byId = privilegeById(privileges)
  const ids: string[] = []
  const slots: PrivilegeSlot[] = []
  songs.forEach((song, index) => {
    const id = songIdOf(song)
    if (!id) return
    ids.push(id)
    slots.push({ privilege: privilegeForSong(song, index, privileges, byId) })
  })
  const classified = classifySlots(slots)
  return { ids, playback: classified.playback, reason: classified.reason }
}
