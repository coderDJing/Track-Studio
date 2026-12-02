import fs from 'node:fs/promises'
import type { ExternalTrackMetadata } from '../../../shared/externalLibrary'
import { writeSeratoMp4Tags } from './seratoMp4Tags'
import { mergeSeratoMarkers } from './seratoMarkerMerge'
import { randomUUID } from 'node:crypto'
import type { SongBeatGridMapV2 } from '../../../shared/songBeatGridMapV2'
import { encodeSeratoBeatGrid } from './seratoBeatGrid'
import path from 'node:path'
import { encodeSerato32Color, encodeSerato32U32 } from 'serato-connect'

export type SeratoHotCue = {
  slot?: unknown
  sec?: unknown
  label?: unknown
  comment?: unknown
  color?: unknown
  colorIndex?: unknown
  isLoop?: unknown
  loopEndSec?: unknown
}

type Id3Frame = { id: string; flags: number; payload: Buffer }

const MARKERS_DESCRIPTION = 'Serato Markers2'
const LEGACY_MARKERS_DESCRIPTION = 'Serato Markers_'
const DEFAULT_COLORS = [
  [32, 201, 151],
  [47, 128, 237],
  [155, 81, 224],
  [235, 87, 87],
  [242, 201, 76],
  [255, 107, 154],
  [39, 174, 96],
  [86, 204, 242]
] as const

const encodeSyncSafe = (value: number) =>
  Buffer.from([(value >>> 21) & 0x7f, (value >>> 14) & 0x7f, (value >>> 7) & 0x7f, value & 0x7f])

const decodeSyncSafe = (value: Buffer) =>
  ((value[0] & 0x7f) << 21) |
  ((value[1] & 0x7f) << 14) |
  ((value[2] & 0x7f) << 7) |
  (value[3] & 0x7f)

const readUInt32 = (value: Buffer, offset: number, syncSafe: boolean) =>
  syncSafe ? decodeSyncSafe(value.subarray(offset, offset + 4)) : value.readUInt32BE(offset)

const encodeFrameSize = (value: number, syncSafe: boolean) => {
  if (syncSafe) return encodeSyncSafe(value)
  const output = Buffer.alloc(4)
  output.writeUInt32BE(value, 0)
  return output
}

const parseId3Frames = (data: Buffer) => {
  if (data.length < 10 || data.subarray(0, 3).toString('ascii') !== 'ID3') return null
  const major = data[3]
  if (major !== 3 && major !== 4) return null
  const tagSize = decodeSyncSafe(data.subarray(6, 10))
  const end = 10 + tagSize
  if (end > data.length) throw new Error('ID3 数据不完整。')
  const frames: Id3Frame[] = []
  let offset = 10
  while (offset + 10 <= end) {
    const id = data.subarray(offset, offset + 4).toString('ascii')
    if (!/^[A-Z0-9]{4}$/.test(id) || id.charCodeAt(0) === 0) break
    const size = readUInt32(data, offset + 4, major === 4)
    if (size <= 0 || offset + 10 + size > end) break
    frames.push({
      id,
      flags: data.readUInt16BE(offset + 8),
      payload: Buffer.from(data.subarray(offset + 10, offset + 10 + size))
    })
    offset += 10 + size
  }
  if (data.subarray(offset, end).some((byte) => byte !== 0))
    throw new Error('ID3 含有无法保留的数据帧。')
  return { major, flags: data[5], frames, audio: data.subarray(10 + tagSize) }
}

const readGeobDescription = (payload: Buffer) => {
  if (!payload.length) return ''
  let offset = 1
  for (let index = 0; index < 3; index += 1) {
    const end = payload.indexOf(0, offset)
    if (end < 0) return ''
    if (index === 2) return payload.subarray(offset, end).toString('utf8')
    offset = end + 1
  }
  return ''
}

const parseHexColor = (value: unknown) => {
  const match = String(value || '')
    .trim()
    .match(/^#?([0-9a-f]{6})$/i)
  if (!match) return null
  const number = Number.parseInt(match[1], 16)
  return [(number >>> 16) & 0xff, (number >>> 8) & 0xff, number & 0xff] as const
}

const resolveColor = (cue: SeratoHotCue) => {
  const parsed = parseHexColor(cue.color)
  if (parsed) return parsed
  const index = Number(cue.colorIndex)
  return DEFAULT_COLORS[Number.isInteger(index) && index >= 0 ? index % DEFAULT_COLORS.length : 0]
}

const normalizeCue = (cue: SeratoHotCue) => {
  const slot = Number(cue.slot)
  const sec = Number(cue.sec)
  if (!Number.isInteger(slot) || slot < 0 || slot > 7 || !Number.isFinite(sec) || sec < 0) {
    throw new Error('Serato 标记的槽位或时间无效。')
  }
  const loopEnd = Number(cue.loopEndSec)
  if (cue.isLoop && (!Number.isFinite(loopEnd) || loopEnd <= sec))
    throw new Error('Serato 循环结束时间必须晚于起点。')
  const isLoop = Boolean(cue.isLoop) && Number.isFinite(loopEnd) && loopEnd > sec
  return {
    slot,
    sec,
    loopEndSec: isLoop ? loopEnd : undefined,
    name: String(cue.label || cue.comment || '')
      .trim()
      .slice(0, 51),
    color: resolveColor(cue)
  }
}

const encodeMarkerEntry = (cue: ReturnType<typeof normalizeCue>) => {
  const name = Buffer.from(cue.name, 'utf8')
  if (cue.loopEndSec !== undefined) {
    const body = Buffer.alloc(23 + name.length)
    body[1] = cue.slot
    body.writeUInt32BE(Math.min(0xffffffff, Math.round(cue.sec * 1000)), 2)
    body.writeUInt32BE(Math.min(0xffffffff, Math.round(cue.loopEndSec * 1000)), 6)
    body[14] = 255
    body[15] = cue.color[0]
    body[16] = cue.color[1]
    body[17] = cue.color[2]
    body[21] = 0
    name.copy(body, 22)
    body[22 + name.length] = 0
    const length = Buffer.alloc(4)
    length.writeUInt32BE(body.length, 0)
    return Buffer.concat([Buffer.from('LOOP\0'), length, body])
  }
  const body = Buffer.alloc(13 + name.length)
  body[1] = cue.slot
  body.writeUInt32BE(Math.min(0xffffffff, Math.round(cue.sec * 1000)), 2)
  body[7] = cue.color[0]
  body[8] = cue.color[1]
  body[9] = cue.color[2]
  name.copy(body, 12)
  body[12 + name.length] = 0
  const length = Buffer.alloc(4)
  length.writeUInt32BE(body.length, 0)
  return Buffer.concat([Buffer.from('CUE\0'), length, body])
}

const encodeLegacyPosition = (sec?: number) => {
  if (sec === undefined) return Buffer.from([0x7f, 0x7f, 0x7f, 0x7f, 0x7f])
  const millis = Math.max(0, Math.min(0xffffff, Math.round(sec * 1000)))
  return Buffer.concat([Buffer.from([0]), encodeSerato32U32(millis)])
}

const encodeLegacyMarker = (params: {
  startSec?: number
  endSec?: number
  color: readonly [number, number, number]
  type: 0 | 1 | 3
}) =>
  Buffer.concat([
    encodeLegacyPosition(params.startSec),
    encodeLegacyPosition(params.endSec),
    Buffer.from([0, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f]),
    encodeSerato32Color({ r: params.color[0], g: params.color[1], b: params.color[2] }),
    Buffer.from([params.type, 0])
  ])

const encodeLegacyMarkers = (cues: SeratoHotCue[]) => {
  const normalized = cues.map(normalizeCue)
  const entries: Buffer[] = []
  for (let slot = 0; slot < 5; slot += 1) {
    const cue = normalized.find((entry) => entry.slot === slot && entry.loopEndSec === undefined)
    entries.push(
      cue
        ? encodeLegacyMarker({ startSec: cue.sec, color: cue.color, type: 1 })
        : encodeLegacyMarker({ color: [0, 0, 0], type: 0 })
    )
  }
  for (let slot = 0; slot < 9; slot += 1) {
    const cue = normalized.find((entry) => entry.slot === slot && entry.loopEndSec !== undefined)
    entries.push(
      cue?.loopEndSec !== undefined
        ? encodeLegacyMarker({
            startSec: cue.sec,
            endSec: cue.loopEndSec,
            color: cue.color,
            type: 3
          })
        : encodeLegacyMarker({ color: [0, 0, 0], type: 3 })
    )
  }
  const count = Buffer.alloc(4)
  count.writeUInt32BE(entries.length, 0)
  return Buffer.concat([
    Buffer.from([2, 5]),
    count,
    ...entries,
    encodeSerato32Color({ r: 255, g: 255, b: 255 })
  ])
}

type SeratoTag = { name: string; field?: string; data: Buffer }
const encodeVorbisTag = (tag: SeratoTag) => {
  const data = Buffer.concat([
    Buffer.from('application/octet-stream\0\0' + tag.name + '\0', 'ascii'),
    tag.data
  ])
  return data
    .toString('base64')
    .replace(/=+$/g, '')
    .replace(/.{1,72}/g, (line) => line + '\n')
    .trimEnd()
}

const encodeGeobPayload = (description: string, data: Buffer) =>
  Buffer.concat([
    Buffer.from([0]),
    Buffer.from('application/octet-stream\0', 'ascii'),
    Buffer.from([0]),
    Buffer.from(`${description}\0`, 'utf8'),
    data
  ])

const encodeFrame = (frame: Id3Frame, syncSafe: boolean) =>
  Buffer.concat([
    Buffer.from(frame.id, 'ascii'),
    encodeFrameSize(frame.payload.length, syncSafe),
    Buffer.from([(frame.flags >>> 8) & 0xff, frame.flags & 0xff]),
    frame.payload
  ])

type BuildTags = (modern?: Buffer, legacy?: Buffer) => SeratoTag[]

const writeId3Markers = (input: Buffer, buildTags: BuildTags) => {
  const parsed = parseId3Frames(input)
  if (input.subarray(0, 3).toString('ascii') === 'ID3' && (!parsed || parsed.flags))
    throw new Error('此 ID3 标签使用特殊编码，无法安全更新。')
  const oldTag = (name: string) => {
    const frame = parsed?.frames.find(
      (f) => f.id === 'GEOB' && readGeobDescription(f.payload) === name
    )
    if (!frame) return undefined
    let offset = 1
    for (let i = 0; i < 3; i++) offset = frame.payload.indexOf(0, offset) + 1
    return frame.payload.subarray(offset)
  }
  const tags = buildTags(oldTag(MARKERS_DESCRIPTION), oldTag(LEGACY_MARKERS_DESCRIPTION))
  const markerFrames: Id3Frame[] = tags.map((tag) => ({
    id: 'GEOB',
    flags: 0,
    payload: encodeGeobPayload(tag.name, tag.data)
  }))
  if (!parsed) {
    const body = Buffer.concat(markerFrames.map((frame) => encodeFrame(frame, true)))
    return Buffer.concat([Buffer.from('ID3\x04\0\0'), encodeSyncSafe(body.length), body, input])
  }
  const frames = parsed.frames.filter(
    (frame) =>
      !(frame.id === 'GEOB' && tags.some((tag) => tag.name === readGeobDescription(frame.payload)))
  )
  frames.push(...markerFrames)
  const body = Buffer.concat(frames.map((frame) => encodeFrame(frame, parsed.major === 4)))
  const header = Buffer.concat([
    Buffer.from('ID3', 'ascii'),
    Buffer.from([parsed.major, 0, parsed.flags]),
    encodeSyncSafe(body.length)
  ])
  return Buffer.concat([header, body, parsed.audio])
}

const writeChunkedId3 = (input: Buffer, buildTags: BuildTags, wav: boolean) => {
  const name = wav ? 'WAV' : 'AIFF'
  const sizeAt = (offset: number) => (wav ? input.readUInt32LE(offset) : input.readUInt32BE(offset))
  if (
    input.length < 12 ||
    input.toString('ascii', 0, 4) !== (wav ? 'RIFF' : 'FORM') ||
    !(wav ? ['WAVE'] : ['AIFF', 'AIFC']).includes(input.toString('ascii', 8, 12)) ||
    sizeAt(4) + 8 !== input.length
  )
    throw new Error(name + ' 文件结构无效。')
  const chunks: Buffer[] = []
  let found = false
  const appendId3 = (id: string, old: Buffer) => {
    const tag = writeId3Markers(old, buildTags)
    const header = Buffer.alloc(8)
    header.write(id)
    if (wav) header.writeUInt32LE(tag.length, 4)
    else header.writeUInt32BE(tag.length, 4)
    chunks.push(header, tag, Buffer.alloc(tag.length % 2))
  }
  for (let pos = 12; pos < input.length;) {
    if (pos + 8 > input.length) throw new Error(name + ' 数据块头无效。')
    const length = sizeAt(pos + 4)
    const end = pos + 8 + length
    const next = end + (length % 2)
    if (next > input.length) throw new Error(name + ' 数据块不完整。')
    const id = input.toString('ascii', pos, pos + 4)
    if (id.toLowerCase() === 'id3 ') {
      if (found) throw new Error(name + ' 含有重复的 ID3 标签。')
      found = true
      appendId3(id, input.subarray(pos + 8, end))
    } else chunks.push(input.subarray(pos, next))
    pos = next
  }
  if (!found) appendId3(wav ? 'id3 ' : 'ID3 ', Buffer.alloc(0))
  const header = Buffer.from(input.subarray(0, 12))
  const length = 4 + chunks.reduce((size, chunk) => size + chunk.length, 0)
  if (wav) header.writeUInt32LE(length, 4)
  else header.writeUInt32BE(length, 4)
  return Buffer.concat([header, ...chunks])
}

const writeFlacMarkers = (input: Buffer, buildTags: BuildTags) => {
  if (input.subarray(0, 4).toString('ascii') !== 'fLaC') {
    throw new Error('FLAC 文件结构无效，无法写入 Serato Hot Cue。')
  }
  const blocks: Array<{ type: number; data: Buffer }> = []
  let offset = 4
  while (offset + 4 <= input.length) {
    const header = input.readUInt32BE(offset)
    const type = (header >>> 24) & 0x7f
    const size = header & 0xffffff
    offset += 4
    if (offset + size > input.length)
      throw new Error('FLAC 元数据块损坏，无法写入 Serato Hot Cue。')
    blocks.push({ type, data: Buffer.from(input.subarray(offset, offset + size)) })
    offset += size
    if ((header & 0x80000000) !== 0) break
  }
  const commentBlock = blocks.find((block) => block.type === 4)
  const comments: Buffer[] = []
  let oldModern: Buffer | undefined
  let vendor = Buffer.from('FRKB')
  if (commentBlock) {
    const data = commentBlock.data
    const size = data.readUInt32LE(0)
    vendor = Buffer.from(data.subarray(4, 4 + size))
    let cursor = 4 + size
    const count = data.readUInt32LE(cursor)
    cursor += 4
    for (let i = 0; i < count; i++) {
      const size = data.readUInt32LE(cursor)
      cursor += 4
      if (cursor + size > data.length) throw new Error('FLAC 注释块不完整。')
      const comment = data.subarray(cursor, cursor + size)
      cursor += size
      const key = comment.subarray(0, comment.indexOf(61)).toString('ascii').toUpperCase()
      if (key === 'SERATO_MARKERS_V2') {
        const decoded = Buffer.from(comment.subarray(key.length + 1).toString('ascii'), 'base64')
        const header = Buffer.from('application/octet-stream\0\0' + MARKERS_DESCRIPTION + '\0')
        if (!decoded.subarray(0, header.length).equals(header))
          throw new Error('无法读取 FLAC 的 Serato 标记。')
        oldModern = decoded.subarray(header.length)
      }
      comments.push(comment)
    }
  }
  const tags = buildTags(oldModern)
  const retained = comments.filter(
    (comment) =>
      !tags.some(
        (tag) =>
          tag.field === comment.subarray(0, comment.indexOf(61)).toString('ascii').toUpperCase()
      )
  )
  for (const tag of tags)
    if (tag.field) retained.push(Buffer.from(tag.field + '=' + encodeVorbisTag(tag)))
  const le32 = (n: number) => {
    const size = Buffer.alloc(4)
    size.writeUInt32LE(n)
    return size
  }
  const data = Buffer.concat([
    le32(vendor.length),
    vendor,
    le32(retained.length),
    ...retained.flatMap((c) => [le32(c.length), c])
  ])
  if (data.length > 0xffffff) throw new Error('FLAC 注释块过大。')
  if (commentBlock) commentBlock.data = data
  else blocks.push({ type: 4, data })
  const body = Buffer.concat(
    blocks.map((block, index) => {
      const header = Buffer.alloc(4)
      header.writeUInt32BE(
        ((index === blocks.length - 1 ? 0x80000000 : 0) |
          (block.type << 24) |
          block.data.length) >>>
          0,
        0
      )
      return Buffer.concat([header, block.data])
    })
  )
  return Buffer.concat([Buffer.from('fLaC', 'ascii'), body, input.subarray(offset)])
}

export const seratoTagExtensions = new Set(['.mp3', '.aiff', '.aif', '.wav', '.flac', '.m4a'])

const stageSeratoTags = async (
  filePath: string,
  cues: SeratoHotCue[],
  grid?: SongBeatGridMapV2,
  memory: NonNullable<ExternalTrackMetadata['memoryCues']> = []
) => {
  const beats = encodeSeratoBeatGrid(grid)
  if (!cues.length && !memory.length && !beats) return
  const ext = path.extname(filePath).toLowerCase()
  const buildTags: BuildTags = (modern, legacy) => {
    const tags: SeratoTag[] = []
    if (cues.length || memory.length) {
      const merged = mergeSeratoMarkers(
        cues,
        memory,
        modern,
        legacy,
        (cue) => encodeMarkerEntry(normalizeCue(cue)),
        encodeLegacyMarkers,
        path.basename(filePath),
        ext === '.m4a'
      )
      tags.push(
        { name: LEGACY_MARKERS_DESCRIPTION, data: merged.legacy },
        { name: MARKERS_DESCRIPTION, field: 'SERATO_MARKERS_V2', data: merged.modern }
      )
    }
    if (beats) tags.push({ name: 'Serato BeatGrid', field: 'SERATO_BEATGRID', data: beats })
    return tags
  }
  if (!seratoTagExtensions.has(ext))
    throw new Error('此文件格式暂不支持写入 Serato Cue 和拍网：' + ext)
  const before = await fs.stat(filePath)
  const input = await fs.readFile(filePath)
  const output =
    ext === '.m4a'
      ? writeSeratoMp4Tags(input, buildTags)
      : ext === '.mp3'
        ? writeId3Markers(input, buildTags)
        : ext === '.flac'
          ? writeFlacMarkers(input, buildTags)
          : writeChunkedId3(input, buildTags, ext === '.wav')
  if (input.equals(output)) return
  const temp = filePath + '.frkb-' + randomUUID() + '.tmp'
  try {
    await fs.writeFile(temp, output, { flag: 'wx', mode: before.mode, flush: true })
  } catch (error) {
    await fs.rm(temp, { force: true })
    throw error
  }
  return {
    async commit() {
      const current = await fs.stat(filePath)
      if (
        current.ino !== before.ino ||
        current.size !== before.size ||
        current.mtimeMs !== before.mtimeMs
      )
        throw new Error('音频文件已变化，请刷新后重试。')
      await fs.rename(temp, filePath)
    },
    discard: () => fs.rm(temp, { force: true })
  }
}

export type SeratoTrackTags = {
  filePath: string
  cues: SeratoHotCue[]
  grid?: SongBeatGridMapV2
  memory?: ExternalTrackMetadata['memoryCues']
}

export async function writeSeratoTrackTags(tracks: SeratoTrackTags[]) {
  const staged: NonNullable<Awaited<ReturnType<typeof stageSeratoTags>>>[] = []
  try {
    for (const track of tracks) {
      const prepared = await stageSeratoTags(track.filePath, track.cues, track.grid, track.memory)
      if (prepared) staged.push(prepared)
    }
    for (const file of staged) await file.commit()
  } finally {
    await Promise.all(staged.map((file) => file.discard()))
  }
}

export async function writeSeratoHotCues(
  filePath: string,
  cues: SeratoHotCue[],
  grid?: SongBeatGridMapV2,
  memory: NonNullable<ExternalTrackMetadata['memoryCues']> = []
) {
  if (!cues.length && !grid && !memory.length) return false
  await writeSeratoTrackTags([{ filePath, cues, grid, memory }])
  return true
}
