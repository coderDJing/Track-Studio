import {
  dateFromUnixSeconds,
  fileNameFromPath,
  normalizeHistoryBpm,
  reliableCalendarDate,
  type ParsedHistorySession,
  type PlayHistoryTrack
} from '../../../shared/playHistory'

type Chunk = { tag: string; payload: Buffer; children?: Chunk[] }

const CONTAINERS = new Set(['oses', 'oent', 'adat', 'otrk', 'oren'])
const NUMERIC_IDS = new Set([0x01, 0x0f, 0x1c, 0x1f, 0x29, 0x2d, 0x32, 0x35])

const tagId = (tag: string) => {
  if (tag.length !== 4) return null
  const bytes = [tag.charCodeAt(0), tag.charCodeAt(1), tag.charCodeAt(2), tag.charCodeAt(3)]
  if (bytes.some((value) => value > 255)) return null
  if (bytes[0] !== 0 || bytes[1] !== 0 || bytes[2] !== 0) return null
  return bytes[3]
}

const decodeUtf16Be = (payload: Buffer) => {
  const evenLength = payload.length - (payload.length % 2)
  const swapped = Buffer.allocUnsafe(evenLength)
  for (let index = 0; index < evenLength; index += 2) {
    swapped[index] = payload[index + 1]
    swapped[index + 1] = payload[index]
  }
  return swapped.toString('utf16le').replaceAll('\0', '').trim()
}

const decodeText = (payload: Buffer) => {
  if (payload.length >= 2 && payload.length % 2 === 0) {
    let zeroHighBytes = 0
    const pairs = payload.length / 2
    for (let index = 0; index < payload.length; index += 2) {
      if (payload[index] === 0) zeroHighBytes += 1
    }
    if (zeroHighBytes > pairs / 2) return decodeUtf16Be(payload)
  }
  return payload.toString('latin1').replaceAll('\0', '').trim()
}

const parseChunks = (data: Buffer): Chunk[] => {
  const chunks: Chunk[] = []
  let offset = 0
  while (offset + 8 <= data.length) {
    const tag = data.subarray(offset, offset + 4).toString('latin1')
    const length = data.readUInt32BE(offset + 4)
    offset += 8
    if (length > data.length - offset) break
    const payload = data.subarray(offset, offset + length)
    offset += length
    const chunk: Chunk = { tag, payload }
    if (CONTAINERS.has(tag)) chunk.children = parseChunks(payload)
    chunks.push(chunk)
  }
  return chunks
}

const flattenFields = (chunks: Chunk[]): Chunk[] => {
  const fields: Chunk[] = []
  for (const chunk of chunks) {
    if (chunk.children?.length && CONTAINERS.has(chunk.tag))
      fields.push(...flattenFields(chunk.children))
    else fields.push(chunk)
  }
  return fields
}

const fieldText = (fields: Chunk[], id: number, names: string[]) => {
  for (const field of fields) {
    const numeric = tagId(field.tag)
    if (numeric === id || names.includes(field.tag)) {
      if (numeric !== null && NUMERIC_IDS.has(numeric) && field.payload.length === 4) continue
      const value = decodeText(field.payload)
      if (value) return value
    }
  }
  return ''
}

const fieldNumber = (fields: Chunk[], id: number) => {
  for (const field of fields) {
    if (tagId(field.tag) !== id || field.payload.length !== 4) continue
    return field.payload.readUInt32BE(0)
  }
  return undefined
}

const readTrack = (chunks: Chunk[], position: number): PlayHistoryTrack => {
  const fields = flattenFields(chunks)
  const filePath = fieldText(fields, 0x02, ['pfil', 'ptrk'])
  const duration = fieldNumber(fields, 0x2d)
  const bpm = fieldNumber(fields, 0x0f)
  return {
    position,
    title: fieldText(fields, 0x06, ['tsng']),
    artist: fieldText(fields, 0x07, ['tart']),
    album: fieldText(fields, 0x08, ['talb']),
    genre: fieldText(fields, 0x09, ['tgen']),
    filePath,
    fileName: fileNameFromPath(filePath),
    durationSec: duration !== undefined && duration > 0 && duration < 24 * 60 * 60 ? duration : 0,
    ...(bpm !== undefined && normalizeHistoryBpm(bpm) !== undefined
      ? { bpm: normalizeHistoryBpm(bpm) }
      : {}),
    ...(fieldText(fields, 0x03, ['tkey']) ? { key: fieldText(fields, 0x03, ['tkey']) } : {})
  }
}

const readSessionDate = (chunks: Chunk[]) => {
  for (const field of flattenFields(chunks)) {
    if (tagId(field.tag) !== 0x29) continue
    if (field.payload.length === 4) {
      const dated = dateFromUnixSeconds(field.payload.readUInt32BE(0))
      if (dated) return dated
    }
    const textDate = reliableCalendarDate(decodeText(field.payload))
    if (textDate) return textDate
  }
  return null
}

const entryPlayedOn = (chunks: Chunk[]) => {
  const fields = flattenFields(chunks)
  const unix = fieldNumber(fields, 0x35) ?? fieldNumber(fields, 0x1c)
  return unix !== undefined ? dateFromUnixSeconds(unix) : null
}

const collect = (
  chunks: Chunk[],
  tracks: PlayHistoryTrack[],
  sessionDate: { value: string | null },
  playedDates: string[]
) => {
  for (const chunk of chunks) {
    if (chunk.tag === 'oent') {
      const children = chunk.children || []
      const track = readTrack(children, tracks.length + 1)
      if (track.title || track.artist || track.filePath || track.fileName) tracks.push(track)
      const playedOn = entryPlayedOn(children)
      if (playedOn) playedDates.push(playedOn)
      if (!sessionDate.value) sessionDate.value = readSessionDate(children)
      continue
    }
    if (!sessionDate.value && (chunk.tag === 'oses' || chunk.tag === 'adat')) {
      sessionDate.value = readSessionDate(chunk.children || [])
    }
    if (chunk.children?.length) collect(chunk.children, tracks, sessionDate, playedDates)
  }
}

/** 解析 Serato 旧版 History/Sessions/*.session。无法识别时返回 null，不补一场空演出。 */
export const parseSeratoHistorySession = (
  data: Buffer,
  fileLabel: string
): ParsedHistorySession | null => {
  if (!data.length) return null
  const tracks: PlayHistoryTrack[] = []
  const sessionDate = { value: null as string | null }
  const playedDates: string[] = []
  collect(parseChunks(data), tracks, sessionDate, playedDates)
  if (!tracks.length) return null
  return {
    sessionId: `file:${fileLabel}`,
    name: '',
    playedOn: sessionDate.value || playedDates.sort()[0] || null,
    tracks
  }
}
