import { DOMParser } from '@xmldom/xmldom'
import {
  decodeTraktorStartDate,
  fileNameFromPath,
  normalizeHistoryBpm,
  reliableCalendarDate,
  type ParsedHistorySession,
  type PlayHistoryTrack
} from '../../../shared/playHistory'

type XmlElement = Element & { getAttribute(name: string): string | null }

const asElement = (node: Node | null): XmlElement | null =>
  node && node.nodeType === 1 ? (node as XmlElement) : null

const children = (node: XmlElement | null | undefined, tagName?: string): XmlElement[] => {
  const result: XmlElement[] = []
  if (!node) return result
  for (let child = node.firstChild; child; child = child.nextSibling) {
    const element = asElement(child)
    if (element && (!tagName || element.tagName === tagName)) result.push(element)
  }
  return result
}

const attr = (node: XmlElement | null | undefined, name: string) =>
  String(node?.getAttribute(name) || '').trim()

const traktorKey = (value: string) =>
  value.replaceAll('\\', '/').replaceAll('/:', '/').replace(/^\/+/, '').toLowerCase()

const fileFromKey = (key: string) => {
  const parts = key.split('/:').filter(Boolean)
  return fileNameFromPath(parts[parts.length - 1] || key)
}

export const dateFromHistoryFileLabel = (fileLabel: string): string | null => {
  const stem = fileLabel.replace(/\.nml$/i, '')
  const separated = stem.match(/((?:19|20)\d{2})[-_](\d{2})[-_](\d{2})/)
  if (separated) return reliableCalendarDate(`${separated[1]}-${separated[2]}-${separated[3]}`)
  const compact = stem.match(/((?:19|20)\d{2})(\d{2})(\d{2})/)
  if (compact) return reliableCalendarDate(`${compact[1]}${compact[2]}${compact[3]}`)
  return null
}

type CollectedEntry = {
  title: string
  artist: string
  album: string
  genre: string
  filePath: string
  fileName: string
  durationSec: number
  bpm?: number
  key?: string
  playedOn: string | null
  startTime: number | null
  order: number
}

const collectionTrack = (entry: XmlElement) => {
  const location = children(entry, 'LOCATION')[0]
  const info = children(entry, 'INFO')[0]
  const tempo = children(entry, 'TEMPO')[0]
  const musicalKey = children(entry, 'MUSICAL_KEY')[0]
  const album = children(entry, 'ALBUM')[0]
  const volume = attr(location, 'VOLUME')
  const dir = attr(location, 'DIR')
    .replaceAll('/:', '/')
    .replace(/^\/+|\/+$/g, '')
  const file = attr(location, 'FILE')
  const relative = [dir, file].filter(Boolean).join('/')
  const filePath = /^[A-Za-z]:$/.test(volume)
    ? `${volume}/${relative}`
    : volume.startsWith('/')
      ? `${volume.replace(/\/+$/, '')}/${relative}`
      : relative
  const key = traktorKey(filePath)
  const playtime = Number(attr(info, 'PLAYTIME_FLOAT') || attr(info, 'PLAYTIME'))
  const bpm = normalizeHistoryBpm(attr(tempo, 'BPM'))
  const musical = attr(musicalKey, 'VALUE')
  return {
    key,
    title: attr(entry, 'TITLE'),
    artist: attr(entry, 'ARTIST'),
    album: attr(album, 'TITLE'),
    genre: attr(info, 'GENRE'),
    fileName: file || fileNameFromPath(key),
    filePath,
    durationSec: Number.isFinite(playtime) && playtime > 0 ? playtime : 0,
    ...(bpm !== undefined ? { bpm } : {}),
    ...(musical ? { keyText: musical } : {})
  }
}

const playlistEntries = (root: XmlElement) => {
  const result: XmlElement[] = []
  const visit = (node: XmlElement) => {
    const playlist = children(node, 'PLAYLIST')[0]
    for (const entry of playlist ? children(playlist, 'ENTRY') : []) result.push(entry)
    for (const child of children(children(node, 'SUBNODES')[0], 'NODE')) visit(child)
  }
  for (const node of children(children(root, 'PLAYLISTS')[0], 'NODE')) visit(node)
  return result
}

/**
 * 解析 Traktor History 目录里的单场 NML。
 * 曲目文字来自这个历史文件自己的 COLLECTION，不读取正在使用的曲库标签。
 */
export const parseTraktorHistoryXml = (
  xml: string,
  fileLabel: string
): ParsedHistorySession | null => {
  const document = new DOMParser().parseFromString(xml, 'text/xml')
  const root = asElement(document.documentElement)
  if (!root || root.tagName !== 'NML') return null
  const byKey = new Map<string, ReturnType<typeof collectionTrack>>()
  for (const entry of children(children(root, 'COLLECTION')[0], 'ENTRY')) {
    const track = collectionTrack(entry)
    if (track.key) byKey.set(track.key, track)
  }
  const entries = playlistEntries(root)
  if (!entries.length) return null

  const collected: CollectedEntry[] = entries.map((entry, order) => {
    const primary = children(entry, 'PRIMARYKEY')[0]
    const extended = children(entry, 'EXTENDEDDATA')[0]
    const key = traktorKey(attr(primary, 'KEY'))
    const known = key ? byKey.get(key) : undefined
    const fileName = known?.fileName || fileFromKey(attr(primary, 'KEY'))
    const startTime = Number(attr(extended, 'STARTTIME'))
    const bpm = known?.bpm
    return {
      title: known?.title || '',
      artist: known?.artist || '',
      album: known?.album || '',
      genre: known?.genre || '',
      filePath: known?.filePath || '',
      fileName,
      durationSec: known?.durationSec || 0,
      ...(bpm !== undefined ? { bpm } : {}),
      ...(known?.keyText ? { key: known.keyText } : {}),
      playedOn: decodeTraktorStartDate(attr(extended, 'STARTDATE')),
      startTime: Number.isFinite(startTime) && startTime >= 0 ? startTime : null,
      order
    }
  })

  const canSort = collected.every((entry) => entry.playedOn && entry.startTime !== null)
  const ordered = canSort
    ? [...collected].sort((left, right) => {
        const date = String(left.playedOn).localeCompare(String(right.playedOn))
        if (date) return date
        return Number(left.startTime) - Number(right.startTime) || left.order - right.order
      })
    : collected

  const playedOn =
    ordered.map((entry) => entry.playedOn).find((date): date is string => Boolean(date)) ||
    dateFromHistoryFileLabel(fileLabel)

  const tracks: PlayHistoryTrack[] = ordered.map((entry, index) => ({
    position: index + 1,
    title: entry.title || entry.fileName,
    artist: entry.artist,
    album: entry.album,
    genre: entry.genre,
    filePath: entry.filePath,
    fileName: entry.fileName,
    durationSec: entry.durationSec,
    ...(entry.bpm !== undefined ? { bpm: entry.bpm } : {}),
    ...(entry.key ? { key: entry.key } : {})
  }))

  return {
    sessionId: `nml:${fileLabel}`,
    name: '',
    playedOn,
    tracks
  }
}
