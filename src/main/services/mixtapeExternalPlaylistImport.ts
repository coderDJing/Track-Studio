import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { DOMParser } from '@xmldom/xmldom'
import { parseFile } from 'music-metadata'
import type { ISongHotCue, ISongMemoryCue } from '../../types/globals'
import { normalizeCamelotKey } from '../../shared/keyDisplay'
import { sanitizeSetExportNamePart } from '../../shared/setFolderExportName'
import {
  createSongBeatGridMapV2FromFixedGrid,
  createSongBeatGridMapV2FromRekordboxEntries,
  type RekordboxBeatGridEntry,
  type SongBeatGridV2Source
} from '../../shared/songBeatGridMapV2'
import { readStudioSourceGrid, type StudioSourceGrid } from '../../shared/mixtapeStudioSourceGrid'
import { getCoreFsDirName } from '../coreLibraries'
import { getNodeAbsPath } from '../curatedLibrarySync/paths'
import { mainFilePathKey } from '../filePathComparison'
import { getLibraryDb } from '../libraryDb'
import { findLibraryNodeByPath, insertLibraryNode, loadLibraryNodes } from '../libraryTreeDb'
import { NODE_UUID_MARKER_FILE, readUuidMarker, writeUuidMarker } from '../libraryTreeDbHelpers'
import { beginLibraryTreeWatcherBulkOperation } from '../libraryTreeWatcher'
import store from '../store'
import { assertLibraryMergeMutationAllowed } from './libraryMerge/runtime'
import { loadSharedSongGridDefinitions } from './sharedSongGrid'

export type ExternalPlaylistFormat = 'm3u' | 'rekordbox-xml' | 'traktor-nml'

export type ParsedExternalPlaylistTrack = {
  filePath: string
  title?: string
  artist?: string
  genre?: string
  bpm?: number
  key?: string
  durationSec?: number
  firstBeatMs?: number
  beatGridSource?: Extract<SongBeatGridV2Source, 'rekordbox' | 'traktor'>
  rekordboxGridEntries?: RekordboxBeatGridEntry[]
  hotCues?: ISongHotCue[]
  memoryCues?: ISongMemoryCue[]
}

export type ParsedExternalPlaylist = {
  playlistName: string
  folderPath?: string
  format: ExternalPlaylistFormat
  tracks: ParsedExternalPlaylistTrack[]
  skippedEntries?: number
}

export type ExternalPlaylistSummary = {
  index: number
  name: string
  folderPath: string
  trackCount: number
  sampleTitles: string[]
}

type XmlElement = Element & { getAttribute(name: string): string | null }

const AUDIO_EXT_RE = /\.(mp3|wav|flac|aiff?|m4a|aac|ogg|opus|wma|alac)$/i

const TRAKTOR_NUMERIC_KEY_TO_CAMELOT: readonly string[] = [
  '8B', // 0: C
  '3B', // 1: Db
  '10B', // 2: D
  '5B', // 3: Eb
  '12B', // 4: E
  '7B', // 5: F
  '2B', // 6: F#
  '9B', // 7: G
  '4B', // 8: Ab
  '11B', // 9: A
  '6B', // 10: Bb
  '1B', // 11: B
  '5A', // 12: Cm
  '12A', // 13: C#m
  '7A', // 14: Dm
  '2A', // 15: Ebm
  '9A', // 16: Em
  '4A', // 17: Fm
  '11A', // 18: F#m
  '6A', // 19: Gm
  '1A', // 20: G#m
  '8A', // 21: Am
  '3A', // 22: Bbm
  '10A' // 23: Bm
]

export function decodePlaylistBuffer(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer
      .subarray(2)
      .toString('utf16le')
      .replace(/^\uFEFF/, '')
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const body = buffer.subarray(2)
    const swapped = Buffer.allocUnsafe(body.length - (body.length % 2))
    for (let i = 0; i + 1 < body.length; i += 2) {
      swapped[i] = body[i + 1]
      swapped[i + 1] = body[i]
    }
    return swapped.toString('utf16le').replace(/^\uFEFF/, '')
  }
  return buffer.toString('utf8').replace(/^\uFEFF/, '')
}

export function normalizeExternalMusicalKey(
  rawKey?: string,
  traktorMusicalKeyValue?: number
): string | undefined {
  const trimmed = String(rawKey || '').trim()
  if (trimmed) {
    const openKeyMatch = /^0?([1-9]|1[0-2])\s*([dm])$/i.exec(trimmed)
    if (openKeyMatch) {
      const openNum = Number(openKeyMatch[1])
      const camelotNum = ((openNum + 6) % 12) + 1
      const letter = openKeyMatch[2].toLowerCase() === 'd' ? 'B' : 'A'
      return `${camelotNum}${letter}`
    }
    const camelot = normalizeCamelotKey(trimmed)
    return camelot || trimmed
  }
  if (
    typeof traktorMusicalKeyValue === 'number' &&
    Number.isInteger(traktorMusicalKeyValue) &&
    traktorMusicalKeyValue >= 0 &&
    traktorMusicalKeyValue < TRAKTOR_NUMERIC_KEY_TO_CAMELOT.length
  ) {
    return TRAKTOR_NUMERIC_KEY_TO_CAMELOT[traktorMusicalKeyValue]
  }
  return undefined
}

const asElement = (node: Node | null): XmlElement | null =>
  node && node.nodeType === 1 ? (node as XmlElement) : null

const directChildren = (node: XmlElement | null | undefined, tagName?: string): XmlElement[] => {
  const result: XmlElement[] = []
  if (!node) return result
  for (let child = node.firstChild; child; child = child.nextSibling) {
    const el = asElement(child)
    if (el && (!tagName || el.tagName === tagName)) result.push(el)
  }
  return result
}

const attr = (node: XmlElement | null | undefined, name: string): string =>
  String(node?.getAttribute(name) || '').trim()

const numAttr = (node: XmlElement | null | undefined, name: string): number | undefined => {
  const raw = attr(node, name)
  if (!raw) return undefined
  const num = Number(raw)
  return Number.isFinite(num) ? num : undefined
}

export function decodeExternalPlaylistLocation(rawLocation: string, baseDir: string): string {
  const trimmed = String(rawLocation || '').trim()
  if (!trimmed) return ''
  if (/^(https?|rtmps?|mms|spotify|soundcloud):/i.test(trimmed)) return ''

  if (/^file:\/\//i.test(trimmed)) {
    let rest = trimmed.replace(/^file:\/\/(?:localhost)?/i, '')
    try {
      rest = decodeURIComponent(rest)
    } catch {
      // Keep raw path if percent-encoding is malformed
    }
    if (/^\/[A-Za-z]:[\\/]/.test(rest)) {
      rest = rest.slice(1)
    }
    if (/^[A-Za-z]:[\\/]/.test(rest)) {
      return process.platform === 'win32'
        ? path.win32.normalize(rest.replace(/\//g, '\\'))
        : rest.replace(/\\/g, '/')
    }
    return path.normalize(rest)
  }

  if (/^[A-Za-z]:[\\/]/.test(trimmed)) {
    return process.platform === 'win32'
      ? path.win32.normalize(trimmed.replace(/\//g, '\\'))
      : trimmed.replace(/\\/g, '/')
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('\\\\')) {
    return path.normalize(trimmed)
  }
  return path.resolve(baseDir, trimmed)
}

export function parseM3uPlaylistText(
  content: string,
  sourceFilePath: string
): ParsedExternalPlaylist {
  const baseDir = path.dirname(sourceFilePath)
  let playlistName = path.basename(sourceFilePath, path.extname(sourceFilePath)) || 'Imported Set'
  const lines = String(content || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)

  const tracks: ParsedExternalPlaylistTrack[] = []
  let skippedEntries = 0
  let pendingMeta: { durationSec?: number; title?: string; artist?: string } | null = null

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    if (line.startsWith('#PLAYLIST:')) {
      const customName = line.slice('#PLAYLIST:'.length).trim()
      if (customName) playlistName = customName
      continue
    }
    if (line.startsWith('#EXTINF:')) {
      const body = line.slice('#EXTINF:'.length)
      const commaIdx = body.indexOf(',')
      const durNum = Number((commaIdx >= 0 ? body.slice(0, commaIdx) : body).trim())
      const durationSec = Number.isFinite(durNum) && durNum > 0 ? durNum : undefined
      const label = commaIdx >= 0 ? body.slice(commaIdx + 1).trim() : ''
      const sepIdx = label.indexOf(' - ')
      if (sepIdx > 0) {
        pendingMeta = {
          durationSec,
          artist: label.slice(0, sepIdx).trim() || undefined,
          title: label.slice(sepIdx + 3).trim() || undefined
        }
      } else {
        pendingMeta = {
          durationSec,
          title: label || undefined
        }
      }
      continue
    }
    if (line.startsWith('#')) continue

    const resolvedPath = decodeExternalPlaylistLocation(line, baseDir)
    if (resolvedPath) {
      tracks.push({
        filePath: resolvedPath,
        ...(pendingMeta?.title ? { title: pendingMeta.title } : {}),
        ...(pendingMeta?.artist ? { artist: pendingMeta.artist } : {}),
        ...(pendingMeta?.durationSec ? { durationSec: pendingMeta.durationSec } : {})
      })
    } else {
      skippedEntries += 1
    }
    pendingMeta = null
  }

  return {
    playlistName,
    format: 'm3u',
    tracks,
    ...(skippedEntries > 0 ? { skippedEntries } : {})
  }
}

function formatRgbHex(r?: number, g?: number, b?: number): string | undefined {
  if (
    typeof r !== 'number' ||
    typeof g !== 'number' ||
    typeof b !== 'number' ||
    r < 0 ||
    r > 255 ||
    g < 0 ||
    g > 255 ||
    b < 0 ||
    b > 255
  ) {
    return undefined
  }
  const hex = (v: number) => Math.round(v).toString(16).padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

export function parseRekordboxXmlPlaylistsText(
  content: string,
  sourceFilePath: string
): ParsedExternalPlaylist[] {
  const baseDir = path.dirname(sourceFilePath)
  const fallbackName =
    path.basename(sourceFilePath, path.extname(sourceFilePath)) || 'Rekordbox Set'
  const doc = new DOMParser({ errorHandler: {} }).parseFromString(content, 'text/xml')
  const root = asElement(doc.documentElement)
  const collection = directChildren(root, 'COLLECTION')[0]

  const tracksById = new Map<string, ParsedExternalPlaylistTrack>()
  const tracksByLocation = new Map<string, ParsedExternalPlaylistTrack>()
  const collectionOrder: ParsedExternalPlaylistTrack[] = []

  for (const trackEl of directChildren(collection, 'TRACK')) {
    const rawLoc = attr(trackEl, 'Location')
    const filePath = decodeExternalPlaylistLocation(rawLoc, baseDir)
    if (!filePath) continue

    const tempos = directChildren(trackEl, 'TEMPO')
    const firstTempo = tempos[0]
    const avgBpm = numAttr(trackEl, 'AverageBpm')
    const tempoBpm = numAttr(firstTempo, 'Bpm')
    const bpm = avgBpm && avgBpm > 0 ? avgBpm : tempoBpm && tempoBpm > 0 ? tempoBpm : undefined
    const inizioSec = numAttr(firstTempo, 'Inizio')
    const firstBeatMs =
      inizioSec !== undefined && inizioSec >= 0
        ? Math.round(inizioSec * 1000 * 1000) / 1000
        : undefined

    const rekordboxGridEntries: RekordboxBeatGridEntry[] = tempos.flatMap((tempoEl) => {
      const tSec = numAttr(tempoEl, 'Inizio')
      const tBpm = numAttr(tempoEl, 'Bpm')
      if (tSec === undefined || tSec < 0 || !tBpm || tBpm <= 0) return []
      const rawBeat = numAttr(tempoEl, 'Battito') ?? 1
      const beatNumber = rawBeat >= 1 && rawBeat <= 4 ? Math.round(rawBeat) : 1
      return [{ timeMs: tSec * 1000, bpm: tBpm, beatNumber }]
    })

    const hotCues: ISongHotCue[] = []
    const memoryCues: ISongMemoryCue[] = []
    for (const mark of directChildren(trackEl, 'POSITION_MARK')) {
      const startSec = numAttr(mark, 'Start')
      if (startSec === undefined || startSec < 0) continue
      const endSec = numAttr(mark, 'End')
      const markType = attr(mark, 'Type')
      const isLoop = markType === '4' && endSec !== undefined && endSec > startSec
      const slot = numAttr(mark, 'Num')
      const name = attr(mark, 'Name') || undefined
      const color = formatRgbHex(
        numAttr(mark, 'Red'),
        numAttr(mark, 'Green'),
        numAttr(mark, 'Blue')
      )
      if (slot !== undefined && slot >= 0 && slot <= 7) {
        hotCues.push({
          slot,
          sec: startSec,
          ...(name ? { label: name } : {}),
          ...(color ? { color } : {}),
          ...(isLoop ? { isLoop: true, loopEndSec: endSec } : {}),
          source: 'rekordbox'
        })
      } else if (slot === -1) {
        memoryCues.push({
          sec: startSec,
          order: memoryCues.length,
          ...(name ? { comment: name } : {}),
          ...(isLoop ? { isLoop: true, loopEndSec: endSec } : {}),
          source: 'rekordbox'
        })
      }
    }

    const totalTime = numAttr(trackEl, 'TotalTime')
    const key = normalizeExternalMusicalKey(attr(trackEl, 'Tonality'))
    const parsedTrack: ParsedExternalPlaylistTrack = {
      filePath,
      ...(attr(trackEl, 'Name') ? { title: attr(trackEl, 'Name') } : {}),
      ...(attr(trackEl, 'Artist') ? { artist: attr(trackEl, 'Artist') } : {}),
      ...(attr(trackEl, 'Genre') ? { genre: attr(trackEl, 'Genre') } : {}),
      ...(bpm ? { bpm } : {}),
      ...(key ? { key } : {}),
      ...(totalTime && totalTime > 0 ? { durationSec: totalTime } : {}),
      ...(firstBeatMs !== undefined ? { firstBeatMs, beatGridSource: 'rekordbox' } : {}),
      ...(rekordboxGridEntries.length >= 2 ? { rekordboxGridEntries } : {}),
      ...(hotCues.length ? { hotCues: hotCues.sort((a, b) => a.slot - b.slot) } : {}),
      ...(memoryCues.length ? { memoryCues: memoryCues.sort((a, b) => a.sec - b.sec) } : {})
    }

    const trackId = attr(trackEl, 'TrackID')
    if (trackId) tracksById.set(trackId, parsedTrack)
    if (rawLoc) tracksByLocation.set(rawLoc, parsedTrack)
    collectionOrder.push(parsedTrack)
  }

  const playlistsEl = directChildren(root, 'PLAYLISTS')[0]
  const found: ParsedExternalPlaylist[] = []

  const visitNode = (node: XmlElement, folderChain: string[]) => {
    const nodeName = attr(node, 'Name')
    if (attr(node, 'Type') === '1') {
      const refs = directChildren(node, 'TRACK')
        .map((refEl) => {
          const key = attr(refEl, 'Key')
          return tracksById.get(key) ?? tracksByLocation.get(key)
        })
        .filter((item): item is ParsedExternalPlaylistTrack => Boolean(item))
      if (refs.length > 0) {
        found.push({
          playlistName: nodeName || fallbackName,
          ...(folderChain.length ? { folderPath: folderChain.join(' / ') } : {}),
          format: 'rekordbox-xml',
          tracks: refs
        })
      }
      return
    }
    const nextChain =
      nodeName && nodeName.toUpperCase() !== 'ROOT' ? [...folderChain, nodeName] : folderChain
    for (const child of directChildren(node, 'NODE')) {
      visitNode(child, nextChain)
    }
  }

  for (const topNode of directChildren(playlistsEl, 'NODE')) {
    visitNode(topNode, [])
  }

  if (found.length > 0) return found
  return [
    {
      playlistName: fallbackName,
      format: 'rekordbox-xml',
      tracks: collectionOrder
    }
  ]
}

export function parseRekordboxXmlPlaylistText(
  content: string,
  sourceFilePath: string,
  playlistIndex = 0
): ParsedExternalPlaylist {
  const list = parseRekordboxXmlPlaylistsText(content, sourceFilePath)
  return list[playlistIndex] ?? list[0]
}

function normalizeTraktorKey(value: string): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/\/:/g, '/')
    .replace(/^\/+/, '')
    .toLowerCase()
}

function decodeTraktorLocation(
  location: XmlElement,
  baseDir: string
): {
  filePath: string
  primaryKey: string
} {
  const volume = attr(location, 'VOLUME')
  const rawDir = attr(location, 'DIR')
  const file = attr(location, 'FILE')
  const primaryKey = normalizeTraktorKey(`${volume}${rawDir}${file}`)
  const cleanDir = rawDir.replace(/\/:/g, '/').replace(/^\/+|\/+$/g, '')
  const rel = [cleanDir, file].filter(Boolean).join('/')
  if (!rel) return { filePath: '', primaryKey }
  if (/^[A-Za-z]:$/.test(volume)) {
    const joined = `${volume}/${rel}`
    return {
      filePath:
        process.platform === 'win32' ? path.win32.normalize(joined.replace(/\//g, '\\')) : joined,
      primaryKey
    }
  }
  if (!volume && rawDir.startsWith('/:')) {
    return { filePath: path.normalize(`/${rel}`), primaryKey }
  }
  if (volume.startsWith('/')) {
    return { filePath: path.normalize(path.join(volume, rel)), primaryKey }
  }
  return { filePath: path.resolve(baseDir, volume, rel), primaryKey }
}

export function parseTraktorNmlPlaylistsText(
  content: string,
  sourceFilePath: string
): ParsedExternalPlaylist[] {
  const baseDir = path.dirname(sourceFilePath)
  const fallbackName = path.basename(sourceFilePath, path.extname(sourceFilePath)) || 'Traktor Set'
  const doc = new DOMParser({ errorHandler: {} }).parseFromString(content, 'text/xml')
  const root = asElement(doc.documentElement)
  const collection = directChildren(root, 'COLLECTION')[0]

  const tracksByKey = new Map<string, ParsedExternalPlaylistTrack>()
  const collectionOrder: ParsedExternalPlaylistTrack[] = []

  for (const entry of directChildren(collection, 'ENTRY')) {
    const loc = directChildren(entry, 'LOCATION')[0]
    if (!loc) continue
    const { filePath, primaryKey } = decodeTraktorLocation(loc, baseDir)
    if (!filePath) continue

    const info = directChildren(entry, 'INFO')[0]
    const tempo = directChildren(entry, 'TEMPO')[0]
    const musicalKeyEl = directChildren(entry, 'MUSICAL_KEY')[0]
    let bpm = numAttr(tempo, 'BPM')
    let firstBeatMs: number | undefined
    const hotCues: ISongHotCue[] = []
    const memoryCues: ISongMemoryCue[] = []

    for (const cue of directChildren(entry, 'CUE_V2')) {
      const startMs = numAttr(cue, 'START')
      if (startMs === undefined || startMs < 0) continue
      const cueType = numAttr(cue, 'TYPE')
      const hotcue = numAttr(cue, 'HOTCUE')
      const lenMs = numAttr(cue, 'LEN') ?? 0
      const rawName = attr(cue, 'NAME')
      const name = rawName && rawName !== 'n.n.' ? rawName : undefined

      if (cueType === 4) {
        if (firstBeatMs === undefined) firstBeatMs = startMs
        const gridBpm = numAttr(directChildren(cue, 'GRID')[0], 'BPM') ?? numAttr(cue, 'BPM')
        if ((!bpm || bpm <= 0) && gridBpm && gridBpm > 0) bpm = gridBpm
        continue
      }

      const sec = startMs / 1000
      const isLoop = cueType === 5 && lenMs > 0
      const loopEndSec = isLoop ? (startMs + lenMs) / 1000 : undefined

      if (hotcue !== undefined && hotcue >= 0 && hotcue <= 7) {
        hotCues.push({
          slot: hotcue,
          sec,
          ...(name ? { label: name } : {}),
          ...(isLoop && loopEndSec !== undefined ? { isLoop: true, loopEndSec } : {}),
          source: 'traktor'
        })
      } else {
        memoryCues.push({
          sec,
          order: memoryCues.length,
          ...(name ? { comment: name } : {}),
          ...(isLoop && loopEndSec !== undefined ? { isLoop: true, loopEndSec } : {}),
          source: 'traktor'
        })
      }
    }

    const durationSec = numAttr(info, 'PLAYTIME_FLOAT') ?? numAttr(info, 'PLAYTIME')
    const key = normalizeExternalMusicalKey(attr(info, 'KEY'), numAttr(musicalKeyEl, 'VALUE'))
    const parsedTrack: ParsedExternalPlaylistTrack = {
      filePath,
      ...(attr(entry, 'TITLE') ? { title: attr(entry, 'TITLE') } : {}),
      ...(attr(entry, 'ARTIST') ? { artist: attr(entry, 'ARTIST') } : {}),
      ...(attr(info, 'GENRE') ? { genre: attr(info, 'GENRE') } : {}),
      ...(bpm && bpm > 0 ? { bpm } : {}),
      ...(key ? { key } : {}),
      ...(durationSec && durationSec > 0 ? { durationSec } : {}),
      ...(firstBeatMs !== undefined ? { firstBeatMs, beatGridSource: 'traktor' } : {}),
      ...(hotCues.length ? { hotCues: hotCues.sort((a, b) => a.slot - b.slot) } : {}),
      ...(memoryCues.length ? { memoryCues: memoryCues.sort((a, b) => a.sec - b.sec) } : {})
    }

    if (primaryKey) tracksByKey.set(primaryKey, parsedTrack)
    tracksByKey.set(normalizeTraktorKey(filePath), parsedTrack)
    collectionOrder.push(parsedTrack)
  }

  const playlistsEl = directChildren(root, 'PLAYLISTS')[0]
  const found: ParsedExternalPlaylist[] = []

  const visitNode = (node: XmlElement, folderChain: string[]) => {
    const nodeName = attr(node, 'NAME')
    if (attr(node, 'TYPE') === 'PLAYLIST') {
      const playlistEl = directChildren(node, 'PLAYLIST')[0]
      const refs = directChildren(playlistEl, 'ENTRY')
        .map((entryEl) => {
          const pk = directChildren(entryEl, 'PRIMARYKEY')[0]
          return tracksByKey.get(normalizeTraktorKey(attr(pk, 'KEY')))
        })
        .filter((item): item is ParsedExternalPlaylistTrack => Boolean(item))
      if (refs.length > 0) {
        found.push({
          playlistName: nodeName && nodeName !== '$ROOT' ? nodeName : fallbackName,
          ...(folderChain.length ? { folderPath: folderChain.join(' / ') } : {}),
          format: 'traktor-nml',
          tracks: refs
        })
      }
      return
    }
    const nextChain = nodeName && nodeName !== '$ROOT' ? [...folderChain, nodeName] : folderChain
    const subnodes = directChildren(node, 'SUBNODES')[0]
    for (const child of directChildren(subnodes ?? node, 'NODE')) {
      visitNode(child, nextChain)
    }
  }

  for (const topNode of directChildren(playlistsEl, 'NODE')) {
    visitNode(topNode, [])
  }

  if (found.length > 0) return found
  return [
    {
      playlistName: fallbackName,
      format: 'traktor-nml',
      tracks: collectionOrder
    }
  ]
}

export function parseTraktorNmlPlaylistText(
  content: string,
  sourceFilePath: string,
  playlistIndex = 0
): ParsedExternalPlaylist {
  const list = parseTraktorNmlPlaylistsText(content, sourceFilePath)
  return list[playlistIndex] ?? list[0]
}

export function parseAllExternalPlaylistsText(
  content: string,
  sourceFilePath: string
): ParsedExternalPlaylist[] {
  const ext = path.extname(sourceFilePath).toLowerCase()
  const head = String(content || '')
    .replace(/^\uFEFF/, '')
    .trimStart()
    .slice(0, 512)

  if (ext === '.nml' || /<NML[\s>]/i.test(head)) {
    return parseTraktorNmlPlaylistsText(content, sourceFilePath)
  }
  if (ext === '.xml' || /<DJ_PLAYLISTS[\s>]/i.test(head)) {
    return parseRekordboxXmlPlaylistsText(content, sourceFilePath)
  }
  return [parseM3uPlaylistText(content, sourceFilePath)]
}

export function parseExternalPlaylistText(
  content: string,
  sourceFilePath: string,
  playlistIndex = 0
): ParsedExternalPlaylist {
  const list = parseAllExternalPlaylistsText(content, sourceFilePath)
  return list[playlistIndex] ?? list[0]
}

export async function inspectExternalPlaylistFile(playlistFilePath: string): Promise<{
  filePath: string
  format: ExternalPlaylistFormat
  playlists: ExternalPlaylistSummary[]
}> {
  const rawBuffer = await fs.readFile(playlistFilePath)
  const rawText = decodePlaylistBuffer(rawBuffer)
  const parsedList = parseAllExternalPlaylistsText(rawText, playlistFilePath)
  const format = parsedList[0]?.format ?? 'm3u'
  const playlists: ExternalPlaylistSummary[] = parsedList
    .map((entry, index) => ({
      index,
      name: entry.playlistName,
      folderPath: entry.folderPath ?? '',
      trackCount: entry.tracks.length,
      sampleTitles: entry.tracks
        .slice(0, 3)
        .map((t) => t.title || path.basename(t.filePath, path.extname(t.filePath)) || 'Track')
    }))
    .filter((entry) => entry.trackCount > 0)

  return {
    filePath: playlistFilePath,
    format,
    playlists
  }
}

function formatDurationClock(durationSec?: number): string | undefined {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
    return undefined
  }
  const rounded = Math.max(1, Math.round(durationSec))
  const mins = Math.floor(rounded / 60)
  const secs = rounded % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export async function importExternalPlaylistAsMixtapeProject(params: {
  playlistFilePath: string
  referencePlaylistId?: string
  playlistIndex?: number
}): Promise<{
  playlistId: string
  playlistName: string
  playlistPath: string
  format: ExternalPlaylistFormat
  trackCount: number
  skippedCount: number
}> {
  assertLibraryMergeMutationAllowed()
  const db = getLibraryDb()
  if (!db || !store.databaseDir) {
    throw new Error('MIXTAPE_EXTERNAL_PLAYLIST_LIBRARY_NOT_READY')
  }
  const rawBuffer = await fs.readFile(params.playlistFilePath)
  const rawText = decodePlaylistBuffer(rawBuffer)
  const parsed = parseExternalPlaylistText(
    rawText,
    params.playlistFilePath,
    params.playlistIndex ?? 0
  )

  const validTracks: ParsedExternalPlaylistTrack[] = []
  let skippedCount = parsed.skippedEntries ?? 0
  for (const track of parsed.tracks) {
    if (!track.filePath || !AUDIO_EXT_RE.test(track.filePath)) {
      skippedCount += 1
      continue
    }
    const stat = await fs.stat(track.filePath).catch(() => null)
    if (!stat?.isFile()) {
      skippedCount += 1
      continue
    }
    validTracks.push(track)
  }

  if (validTracks.length === 0) {
    throw new Error('MIXTAPE_EXTERNAL_PLAYLIST_NO_VALID_TRACKS')
  }

  const nodes = loadLibraryNodes() ?? []
  const refNode = params.referencePlaylistId
    ? nodes.find((n) => n.uuid === params.referencePlaylistId && n.nodeType === 'mixtapeList')
    : undefined
  const mixtapeRootName = getCoreFsDirName('MixtapeLibrary')
  const parentNode = refNode?.parentUuid
    ? nodes.find((n) => n.uuid === refNode.parentUuid)
    : nodes.find(
        (n) =>
          n.nodeType === 'library' &&
          (n.dirName === mixtapeRootName ||
            n.dirName === 'MixtapeLibrary' ||
            n.dirName === '混音库')
      )
  const parentAbsDir = parentNode ? getNodeAbsPath(parentNode.uuid) : null
  if (!parentNode || !parentAbsDir) {
    throw new Error('MIXTAPE_EXTERNAL_PLAYLIST_LIBRARY_NOT_READY')
  }

  const uniquePaths = [...new Set(validTracks.map((t) => t.filePath))]
  const sharedGrids = await loadSharedSongGridDefinitions(uniquePaths).catch(() => new Map())
  const sharedGridByKey = new Map<string, StudioSourceGrid>()
  for (const [gridPath, gridVal] of sharedGrids.entries()) {
    const parsedGrid = readStudioSourceGrid(gridVal)
    if (parsedGrid) sharedGridByKey.set(mainFilePathKey(gridPath), parsedGrid)
  }

  const tagMetaByKey = new Map<
    string,
    {
      durationSec?: number
      title?: string
      artist?: string
      genre?: string
      bpm?: number
      key?: string
    }
  >()
  for (const filePath of uniquePaths) {
    const key = mainFilePathKey(filePath)
    const needsProbe = validTracks.some(
      (t) =>
        mainFilePathKey(t.filePath) === key &&
        (!t.durationSec || !t.title || (!t.bpm && !sharedGridByKey.has(key)))
    )
    if (!needsProbe) continue
    const meta = await parseFile(filePath, { duration: true, skipCovers: true }).catch(() => null)
    if (meta) {
      tagMetaByKey.set(key, {
        durationSec:
          typeof meta.format.duration === 'number' && meta.format.duration > 0
            ? meta.format.duration
            : undefined,
        title: meta.common.title?.trim() || undefined,
        artist: meta.common.artist?.trim() || undefined,
        genre: meta.common.genre?.[0]?.trim() || undefined,
        bpm:
          typeof meta.common.bpm === 'number' && meta.common.bpm > 0 ? meta.common.bpm : undefined,
        key: normalizeExternalMusicalKey(meta.common.key?.trim())
      })
    }
  }

  const preparedInfos = validTracks.map((track) => {
    const pathKey = mainFilePathKey(track.filePath)
    const tag = tagMetaByKey.get(pathKey)
    const sharedGrid = sharedGridByKey.get(pathKey)
    const title =
      track.title ||
      tag?.title ||
      path.basename(track.filePath, path.extname(track.filePath)) ||
      'Untitled'
    const artist = track.artist ?? tag?.artist ?? ''
    const genre = track.genre ?? tag?.genre
    const durationSec = track.durationSec ?? tag?.durationSec
    const durationClock = formatDurationClock(durationSec)
    const bpm = track.bpm ?? sharedGrid?.beatGridMap.clips[0]?.bpm ?? tag?.bpm
    const firstBeatMs = track.firstBeatMs ?? (bpm ? 0 : undefined)
    const dynamicGridMap =
      !sharedGrid && track.rekordboxGridEntries && track.rekordboxGridEntries.length >= 2
        ? createSongBeatGridMapV2FromRekordboxEntries(track.rekordboxGridEntries)
        : null
    const fallbackGridMap =
      !sharedGrid && !dynamicGridMap && bpm
        ? createSongBeatGridMapV2FromFixedGrid({
            bpm,
            firstBeatMs: firstBeatMs ?? 0,
            downbeatBeatOffset: 0,
            source: track.beatGridSource ?? 'analysis'
          })
        : null
    const resolvedGridMap = dynamicGridMap ?? fallbackGridMap
    const studioGrid: StudioSourceGrid | undefined =
      sharedGrid ?? (resolvedGridMap ? { beatGridMap: resolvedGridMap } : undefined)
    const musicalKey = track.key ?? tag?.key

    const info: Record<string, unknown> = {
      title,
      artist,
      ...(genre ? { genre } : {}),
      ...(durationClock ? { duration: durationClock } : {}),
      ...(durationSec && durationSec > 0 ? { durationSec } : {}),
      ...(bpm && bpm > 0 ? { bpm, originalBpm: bpm } : {}),
      ...(firstBeatMs !== undefined ? { firstBeatMs } : {}),
      ...(musicalKey ? { key: musicalKey } : {}),
      ...(studioGrid
        ? {
            beatGridMap: studioGrid.beatGridMap,
            studioSourceGrid: studioGrid,
            studioOriginalSourceGrid: studioGrid
          }
        : {}),
      ...(track.hotCues?.length ? { hotCues: track.hotCues } : {}),
      ...(track.memoryCues?.length ? { memoryCues: track.memoryCues } : {})
    }
    return { filePath: track.filePath, info }
  })

  await fs.mkdir(parentAbsDir, { recursive: true })
  const newProjectId = randomUUID()
  const baseName =
    sanitizeSetExportNamePart(
      [...String(parsed.playlistName || 'Imported Set')].slice(0, 52).join('')
    ) || 'Imported Set'

  const unlockWatcher = beginLibraryTreeWatcherBulkOperation()
  let ownedDir: string | undefined
  try {
    for (let n = 1; ; n += 1) {
      const candidateDir = path.join(parentAbsDir, n === 1 ? baseName : `${baseName} (${n})`)
      if (findLibraryNodeByPath(path.relative(store.databaseDir, candidateDir))) continue
      try {
        await fs.mkdir(candidateDir)
        ownedDir = candidateDir
        break
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      }
    }
    const projectDir = ownedDir!
    await writeUuidMarker(projectDir, newProjectId)
    if ((await readUuidMarker(projectDir)) !== newProjectId) {
      throw new Error('MIXTAPE_EXTERNAL_PLAYLIST_MARKER_FAILED')
    }

    const now = Date.now()
    db.transaction(() => {
      const insertedNode = insertLibraryNode({
        uuid: newProjectId,
        parentUuid: parentNode.uuid,
        dirName: path.basename(projectDir),
        nodeType: 'mixtapeList'
      })
      if (!insertedNode) {
        throw new Error('MIXTAPE_EXTERNAL_PLAYLIST_NODE_CONFLICT')
      }
      db.prepare(
        `INSERT OR REPLACE INTO mixtape_projects (
          playlist_uuid, mix_mode, stem_mode, stem_profile, created_at_ms, updated_at_ms, info_json
        ) VALUES (?, 'stem', '4stems', 'quality', ?, ?, ?)`
      ).run(newProjectId, now, now, JSON.stringify({ editor: 'studio' }))

      const insertItemStmt = db.prepare(
        `INSERT INTO mixtape_items (
          id, playlist_uuid, file_path, mix_order, origin_playlist_uuid, origin_path_snapshot, info_json, created_at_ms
        ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`
      )
      preparedInfos.forEach((entry, idx) => {
        insertItemStmt.run(
          randomUUID(),
          newProjectId,
          entry.filePath,
          idx + 1,
          entry.filePath,
          JSON.stringify(entry.info),
          now + idx
        )
      })
    })()

    ownedDir = undefined
    return {
      playlistId: newProjectId,
      playlistName: path.basename(projectDir),
      playlistPath: path.relative(store.databaseDir, projectDir).split(path.sep).join('/'),
      format: parsed.format,
      trackCount: preparedInfos.length,
      skippedCount
    }
  } catch (error) {
    if (ownedDir) {
      if ((await readUuidMarker(ownedDir).catch(() => '')) === newProjectId) {
        await fs.unlink(path.join(ownedDir, NODE_UUID_MARKER_FILE)).catch(() => {})
      }
      await fs.rmdir(ownedDir).catch(() => {})
    }
    throw error
  } finally {
    unlockWatcher()
  }
}
