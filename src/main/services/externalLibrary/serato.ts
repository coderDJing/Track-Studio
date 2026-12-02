import fs from 'node:fs/promises'
import path from 'node:path'
import type { IAudioMetadata } from 'music-metadata'
import { mainFilePathKey } from '../../filePathComparison'
import {
  getAllCrates,
  getLibraryTracks,
  getTrackMetadata,
  parseBeatgrid,
  parseMarkers2FromGeob
} from 'serato-connect'
import { unpackSeratoMp4Tag } from './seratoMp4Tags'
import { readSeratoCrateOrder } from './seratoCrateOrder'
import { isSeratoV4SourcePath, readSeratoV4Library } from './seratoV4'
import type {
  ExternalLibraryCue,
  ExternalLibraryPlaylist,
  ExternalLibrarySnapshot,
  ExternalLibraryTrack
} from '../../../shared/externalLibrary'

type SeratoChunk = { tag: string; payload: Buffer }

const normalizePathKey = (value: string) =>
  mainFilePathKey(path.normalize(value)).replace(/^\/+/, '')

const decodeUtf16Be = (payload: Buffer): string => {
  const evenLength = payload.length - (payload.length % 2)
  const swapped = Buffer.allocUnsafe(evenLength)
  for (let index = 0; index < evenLength; index += 2) {
    swapped[index] = payload[index + 1]
    swapped[index + 1] = payload[index]
  }
  return swapped.toString('utf16le').replaceAll('\0', '').trim()
}

const parseChunks = (data: Buffer): SeratoChunk[] => {
  const chunks: SeratoChunk[] = []
  let offset = 0
  while (offset + 8 <= data.length) {
    const tag = data.subarray(offset, offset + 4).toString('ascii')
    const length = data.readUInt32BE(offset + 4)
    offset += 8
    if (length > data.length - offset) break
    chunks.push({ tag, payload: data.subarray(offset, offset + length) })
    offset += length
  }
  return chunks
}

const nestedChunks = (payload: Buffer) => parseChunks(payload)

const firstText = (chunks: SeratoChunk[], tags: string[]) => {
  for (const tag of tags) {
    const chunk = chunks.find((item) => item.tag === tag)
    if (chunk) return decodeUtf16Be(chunk.payload)
  }
  return ''
}

const firstNumber = (chunks: SeratoChunk[], tags: string[]) => {
  const value = firstText(chunks, tags)
  const number = Number(value)
  return Number.isFinite(number) ? number : undefined
}

const parseTrackChunks = (chunks: SeratoChunk[]): Partial<ExternalLibraryTrack> => {
  const nested = chunks.flatMap((chunk) =>
    chunk.tag.startsWith('o') ? nestedChunks(chunk.payload) : []
  )
  const fields = [...chunks, ...nested]
  const filePath = firstText(fields, ['pfil', 'ptrk'])
  const track: Partial<ExternalLibraryTrack> = {
    filePath,
    title: firstText(fields, ['tsng']),
    artist: firstText(fields, ['tart']),
    album: firstText(fields, ['talb']),
    genre: firstText(fields, ['tgen']),
    label: firstText(fields, ['tlbl']),
    comment: firstText(fields, ['tcom']),
    key: firstText(fields, ['tkey']),
    bpm: firstNumber(fields, ['tbpm']),
    durationSec: firstNumber(fields, ['tlen']),
    year: firstNumber(fields, ['ttyr'])
  }
  return track
}

const parseTrackRecords = (data: Buffer) => {
  const records: Array<Partial<ExternalLibraryTrack>> = []
  for (const chunk of parseChunks(data)) {
    if (chunk.tag !== 'otrk') continue
    const track = parseTrackChunks(nestedChunks(chunk.payload))
    if (track.filePath) records.push(track)
  }
  return records
}

const resolveSeratoRoot = (inputPath: string) => {
  const normalized = path.normalize(inputPath)
  return path.basename(normalized).toLowerCase() === '_serato_'
    ? normalized
    : path.join(normalized, '_Serato_')
}

const resolveTrackPath = (seratoRoot: string, value: string) => {
  const normalized = value.trim().replaceAll('\\', '/')
  const windowsDrivePath = normalized.match(/^\/?([A-Za-z]:\/.*)$/)?.[1]
  if (windowsDrivePath) return path.win32.normalize(windowsDrivePath)
  if (normalized.startsWith('//')) return path.win32.normalize(normalized)

  if (/^[A-Za-z]:[\\/]/.test(seratoRoot)) {
    const volumeRoot = path.win32.parse(path.win32.normalize(seratoRoot)).root
    return path.win32.normalize(path.win32.join(volumeRoot, normalized.replace(/^\/+/, '')))
  }

  if (normalized.startsWith('/Volumes/')) return path.posix.normalize(normalized)
  const volumeMatch = seratoRoot.replaceAll('\\', '/').match(/^(\/Volumes\/[^/]+)\/_Serato_\/?$/i)
  const volumeRoot = volumeMatch?.[1] || '/'
  return path.posix.normalize(path.posix.join(volumeRoot, normalized.replace(/^\/+/, '')))
}

const readFrkbFolderNames = async (seratoRoot: string): Promise<string[]> => {
  try {
    const value: unknown = JSON.parse(
      await fs.readFile(path.join(seratoRoot, 'FRKB folders.json'), 'utf8')
    )
    return Array.isArray(value)
      ? value.map((item) => String(item || '').trim()).filter(Boolean)
      : []
  } catch {
    return []
  }
}

const createPlaylist = (
  playlists: ExternalLibraryPlaylist[],
  cache: Map<string, ExternalLibraryPlaylist>,
  parts: string[],
  trackIds: string[],
  leafIsFolder = false
) => {
  let parentId: string | null = null
  for (let index = 0; index < parts.length; index += 1) {
    const name = parts[index]
    const id = `serato:${parts.slice(0, index + 1).join('/')}`
    const isLeaf = index === parts.length - 1
    let playlist = cache.get(id)
    if (!playlist) {
      playlist = {
        id,
        name,
        parentId,
        isFolder: !isLeaf || (isLeaf && leafIsFolder),
        trackIds: [],
        order: playlists.length
      }
      cache.set(id, playlist)
      playlists.push(playlist)
    }
    if (isLeaf) {
      playlist.isFolder = playlist.isFolder || leafIsFolder
      playlist.trackIds.push(...trackIds)
    }
    parentId = id
  }
}

const buildTrack = (
  partial: Partial<ExternalLibraryTrack>,
  filePath: string,
  index: number,
  missing = false
): ExternalLibraryTrack => ({
  id: `serato-track:${normalizePathKey(filePath) || index}`,
  filePath,
  title: partial.title,
  artist: partial.artist,
  album: partial.album,
  genre: partial.genre,
  label: partial.label,
  comment: partial.comment,
  key: partial.key,
  bpm: partial.bpm,
  durationSec: partial.durationSec,
  bitrate: partial.bitrate,
  sampleRate: partial.sampleRate,
  fileFormat: partial.fileFormat,
  year: partial.year,
  dateAdded: partial.dateAdded,
  missing,
  cues: []
})

const toCueColor = ({ r, g, b }: { r: number; g: number; b: number }) =>
  '#' + Buffer.from([r, g, b]).toString('hex')

const vorbisPayload = (native: unknown, field: string, name: string) => {
  if (!Array.isArray(native)) return undefined
  const tag = native.find((t) => typeof t?.id === 'string' && t.id.toUpperCase() === field)
  if (typeof tag?.value !== 'string') return undefined
  const data = Buffer.from(tag.value, 'base64')
  const header = Buffer.from('application/octet-stream\0\0' + name + '\0', 'ascii')
  if (data.subarray(0, header.length).equals(header)) return data.subarray(header.length)
  return undefined
}
export const hydrateSeratoTracks = async (
  sourceTracks: ExternalLibraryTrack[]
): Promise<{ tracks: ExternalLibraryTrack[]; warnings: string[] }> => {
  const tracks = sourceTracks.map((track) => ({
    ...track,
    cues: track.cues.map((cue) => ({ ...cue })),
    waveformOverview:
      track.waveformOverview instanceof Uint8Array
        ? new Uint8Array(track.waveformOverview)
        : undefined
  }))
  const warnings: string[] = []
  let failedCount = 0
  let durationFailedCount = 0
  let nextTrackIndex = 0
  const musicMetadata = await import('music-metadata')
  const worker = async (track: ExternalLibraryTrack) => {
    try {
      await fs.access(track.filePath)
    } catch {
      track.missing = true
      return
    }
    let audioMetadata: IAudioMetadata | undefined
    try {
      audioMetadata = await musicMetadata.parseFile(track.filePath, {
        skipCovers: true,
        includeChapters: false,
        duration: true
      })
      const durationSec = Number(audioMetadata.format.duration)
      if (Number.isFinite(durationSec) && durationSec > 0) {
        track.durationSec = durationSec
      } else {
        durationFailedCount += 1
        track.durationSec = undefined
      }
    } catch {
      durationFailedCount += 1
      track.durationSec = undefined
    }
    try {
      const metadata = await getTrackMetadata(track.filePath)
      const native = audioMetadata?.native ?? {}
      const id3 = native['ID3v2.4'] ?? native['ID3v2.3'] ?? []
      const payload = (field: string, name: string) => {
        const tag = id3.find(
          (t) =>
            t.id === 'GEOB' &&
            typeof t.value === 'object' &&
            t.value !== null &&
            'description' in t.value &&
            t.value.description === name
        )
        const value = tag?.value
        if (
          value &&
          typeof value === 'object' &&
          'data' in value &&
          value.data instanceof Uint8Array
        )
          return Buffer.from(value.data)
        const mp4Key = {
          'Serato Markers2': 'markersv2',
          'Serato BeatGrid': 'beatgrid',
          'Serato Overview': 'overview'
        }[name]
        const mp4 = native.iTunes?.find((item) => item.id === '----:com.serato.dj:' + mp4Key)
        if (typeof mp4?.value === 'string') return unpackSeratoMp4Tag(mp4.value, name)
        return vorbisPayload(native.vorbis, field, name)
      }
      const markerBytes = payload('SERATO_MARKERS_V2', 'Serato Markers2')
      const gridBytes = payload('SERATO_BEATGRID', 'Serato BeatGrid')
      const overview = payload('SERATO_OVERVIEW', 'Serato Overview') ?? metadata?.overview
      const parsedMarkers =
        metadata?.markers &&
        (metadata.markers.cuePoints.length > 0 || metadata.markers.loops.length > 0)
          ? metadata.markers
          : markerBytes
            ? parseMarkers2FromGeob(markerBytes)
            : undefined
      if (!metadata && !parsedMarkers && !gridBytes && !overview) return
      const metadataCues: ExternalLibraryCue[] = []
      for (const cue of parsedMarkers?.cuePoints || []) {
        metadataCues.push({
          kind: 'hotCue',
          positionMs: cue.position,
          slot: cue.index,
          name: cue.name,
          color: toCueColor(cue.color)
        })
      }
      for (const loop of parsedMarkers?.loops || []) {
        metadataCues.push({
          kind: 'loop',
          positionMs: loop.startPosition,
          endPositionMs: loop.endPosition,
          slot: parsedMarkers?.cuePoints.some((cue) => cue.index === loop.index)
            ? undefined
            : loop.index,
          name: loop.name,
          color: toCueColor(loop.color)
        })
      }
      const beatgridMarkers =
        (gridBytes ? parseBeatgrid(gridBytes) : metadata?.beatgrid)?.markers || []
      let beatOrdinal = 0
      for (let index = 0; index < beatgridMarkers.length; index += 1) {
        const marker = beatgridMarkers[index]
        const nextMarker = beatgridMarkers[index + 1]
        const beatsToNext = Number(marker.beatsToNext)
        const spanSec = nextMarker ? nextMarker.position - marker.position : 0
        const segmentBpm =
          Number.isFinite(beatsToNext) && beatsToNext > 0 && spanSec > 0
            ? (beatsToNext * 60) / spanSec
            : undefined
        metadataCues.push({
          kind: 'grid',
          positionMs: marker.position * 1000,
          bpm: marker.bpm ?? segmentBpm,
          downbeatBeatOffset: (4 - (beatOrdinal % 4)) % 4
        })
        if (Number.isInteger(beatsToNext) && beatsToNext > 0) beatOrdinal += beatsToNext
      }
      if (metadataCues.length) track.cues = metadataCues
      if (metadata?.autotags?.bpm && Number.isFinite(metadata.autotags.bpm)) {
        track.bpm = metadata.autotags.bpm
      }
      if (overview instanceof Uint8Array && overview.length > 2) {
        track.waveformOverview = new Uint8Array(overview)
      }
    } catch {
      failedCount += 1
    }
  }
  const workers = Array.from({ length: Math.min(8, tracks.length) }, async () => {
    while (nextTrackIndex < tracks.length) {
      const track = tracks[nextTrackIndex]
      nextTrackIndex += 1
      if (!track) return
      await worker(track)
    }
  })
  await Promise.all(workers)
  if (failedCount)
    warnings.push(`${failedCount} 首 Serato 音频元数据读取失败，已保留库内曲目记录。`)
  if (durationFailedCount)
    warnings.push(`${durationFailedCount} 首 Serato 音频时长读取失败，时长将显示为空。`)
  return { tracks, warnings }
}

export const readSeratoLibrary = async (
  inputPath: string,
  options?: { hydrateTracks?: boolean }
): Promise<ExternalLibrarySnapshot> => {
  if (isSeratoV4SourcePath(inputPath)) {
    const snapshot = await readSeratoV4Library(inputPath)
    if (options?.hydrateTracks === false) return snapshot
    const hydrated = await hydrateSeratoTracks(snapshot.tracks)
    return {
      ...snapshot,
      tracks: hydrated.tracks,
      warnings: [...snapshot.warnings, ...hydrated.warnings]
    }
  }
  const seratoRoot = resolveSeratoRoot(inputPath)
  const warnings: string[] = []
  const trackByPath = new Map<string, ExternalLibraryTrack>()

  const [libraryTracks, crates, crateOrder, frkbFolderNames] = await Promise.all([
    getLibraryTracks(seratoRoot),
    getAllCrates(seratoRoot),
    readSeratoCrateOrder(seratoRoot),
    readFrkbFolderNames(seratoRoot)
  ])
  const frkbFolderSet = new Set(frkbFolderNames.map((name) => name.toLowerCase()))
  const crateOrderMap = new Map(crateOrder.map((name, index) => [name.toLowerCase(), index]))
  crates.sort((left, right) => {
    const leftOrder = crateOrderMap.get(left.name.toLowerCase()) ?? Number.MAX_SAFE_INTEGER
    const rightOrder = crateOrderMap.get(right.name.toLowerCase()) ?? Number.MAX_SAFE_INTEGER
    return leftOrder - rightOrder || left.name.localeCompare(right.name)
  })
  for (const [index, sourceTrack] of libraryTracks.entries()) {
    const resolvedPath = resolveTrackPath(seratoRoot, sourceTrack.filePath)
    const partial: Partial<ExternalLibraryTrack> = {
      title: sourceTrack.title,
      artist: sourceTrack.artist,
      album: sourceTrack.album,
      genre: sourceTrack.genre,
      label: sourceTrack.label,
      comment: sourceTrack.comment,
      key: sourceTrack.key,
      bpm: sourceTrack.bpm,
      durationSec: sourceTrack.length,
      bitrate: sourceTrack.bitrate,
      sampleRate: sourceTrack.sampleRate,
      fileFormat: sourceTrack.fileType,
      year: sourceTrack.year,
      dateAdded: sourceTrack.dateAdded?.toISOString()
    }
    trackByPath.set(
      normalizePathKey(resolvedPath),
      buildTrack(partial, resolvedPath, index, sourceTrack.missing === true)
    )
  }
  if (!libraryTracks.length)
    warnings.push('未找到 Serato database V2，将只根据 crate 文件构建曲目。')

  const playlists: ExternalLibraryPlaylist[] = []
  const playlistCache = new Map<string, ExternalLibraryPlaylist>()
  if (!crates.length) warnings.push('未找到 Serato Subcrates/*.crate。')

  for (const folderName of frkbFolderNames) {
    createPlaylist(playlists, playlistCache, folderName.split('%%').filter(Boolean), [], true)
  }

  for (const crate of crates) {
    if (frkbFolderSet.has(String(crate.name || '').toLowerCase())) continue
    const trackIds: string[] = []
    for (const crateTrackPath of crate.trackPaths) {
      const resolvedPath = resolveTrackPath(seratoRoot, crateTrackPath)
      const key = normalizePathKey(resolvedPath)
      let track = trackByPath.get(key)
      if (!track) {
        track = buildTrack({}, resolvedPath, trackByPath.size)
        trackByPath.set(key, track)
      }
      trackIds.push(track.id)
    }
    let leafIsFolder = false
    try {
      const crateData = await fs.readFile(crate.path)
      leafIsFolder = parseChunks(crateData).some(
        (chunk) => chunk.tag === 'frkb' && chunk.payload.toString('utf8') === 'folder'
      )
    } catch {
      // The crate remains readable even if its optional FRKB marker cannot be inspected.
    }
    createPlaylist(
      playlists,
      playlistCache,
      crate.name.split('%%').filter(Boolean),
      trackIds,
      leafIsFolder
    )
  }

  // Folder metadata records empty nodes, while neworder.pref controls their
  // position among playlists. Parents missing from the order file inherit
  // the position of their earliest descendant crate.
  const rank = (playlist: ExternalLibraryPlaylist) => {
    const prefix = playlist.id.slice('serato:'.length).replaceAll('/', '%%').toLowerCase()
    const exact = crateOrderMap.get(prefix)
    if (exact !== undefined) return exact
    let first = Number.MAX_SAFE_INTEGER
    for (const [name, index] of crateOrderMap) {
      if (name.startsWith(`${prefix}%%`)) first = Math.min(first, index)
    }
    return first
  }
  const byParent = new Map<string | null, ExternalLibraryPlaylist[]>()
  for (const playlist of playlists) {
    const siblings = byParent.get(playlist.parentId) || []
    siblings.push(playlist)
    byParent.set(playlist.parentId, siblings)
  }
  const orderedPlaylists: ExternalLibraryPlaylist[] = []
  const appendChildren = (parentId: string | null) => {
    const siblings = byParent.get(parentId) || []
    siblings.sort((left, right) => rank(left) - rank(right) || left.order - right.order)
    for (const playlist of siblings) {
      playlist.order = orderedPlaylists.length
      orderedPlaylists.push(playlist)
      appendChildren(playlist.id)
    }
  }
  appendChildren(null)
  const snapshot: ExternalLibrarySnapshot = {
    kind: 'serato',
    rootPath: path.dirname(seratoRoot),
    libraryPath: seratoRoot,
    tracks: [...trackByPath.values()],
    playlists: orderedPlaylists,
    warnings
  }
  if (options?.hydrateTracks === false) return snapshot

  const hydrated = await hydrateSeratoTracks(snapshot.tracks)
  return {
    ...snapshot,
    tracks: hydrated.tracks,
    warnings: [...snapshot.warnings, ...hydrated.warnings]
  }
}

export const __seratoTestUtils = {
  decodeUtf16Be,
  parseChunks,
  parseTrackRecords,
  resolveTrackPath
}
