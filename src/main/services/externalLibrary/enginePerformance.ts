import { normalizeSongBeatGridMapV2 } from '../../../shared/songBeatGridMapV2'
import type { SQLOutputValue } from 'node:sqlite'
import { deflateSync, inflateSync } from 'node:zlib'
import type { ExternalLibraryCue, ExternalTrackMetadata } from '../../../shared/externalLibrary'
import {
  WAVEFORM_LIST_PREVIEW_PARAMETER_VERSION,
  WAVEFORM_SURFACE_CACHE_VERSION,
  type WaveformSurfaceData,
  type WaveformListPreviewData
} from '../../../shared/waveformSurfaceCache'

function unpack(value: SQLOutputValue | undefined) {
  if (!(value instanceof Uint8Array) || !value.length) return null
  const raw = Buffer.from(value)
  const bytes = inflateSync(raw.subarray(4), { maxOutputLength: 16 * 1024 * 1024 })
  if (bytes.length !== raw.readUInt32BE()) throw new Error('Engine DJ 分析数据长度无效。')
  return bytes
}

function pack(bytes: Buffer) {
  const header = Buffer.alloc(4)
  header.writeUInt32BE(bytes.length)
  return Buffer.concat([header, deflateSync(bytes)])
}

function readGrid(bytes: Buffer, rate: number): ExternalLibraryCue[] {
  let offset = 17
  const banks = Array.from({ length: 2 }, () => {
    const count = Number(bytes.readBigUInt64BE(offset))
    offset += 8
    if (count > (bytes.length - offset) / 24) throw new Error('Engine DJ 拍网长度无效。')
    return Array.from({ length: count }, () => {
      const sample = bytes.readDoubleLE(offset),
        beat = Number(bytes.readBigInt64LE(offset + 8))
      offset += 24
      return { sample, beat }
    })
  })
  const markers = banks[1].length ? banks[1] : banks[0]
  return markers.slice(1).flatMap((b, i) => {
    const a = markers[i]
    const step = (b.sample - a.sample) / (b.beat - a.beat)
    if (!Number.isFinite(step) || step <= 0 || b.sample < 0) return []
    const beatsForward = Math.max(0, Math.ceil(-a.sample / step))
    return [
      {
        kind: 'grid',
        bpm: (60 * rate) / step,
        positionMs: ((a.sample + beatsForward * step) * 1000) / rate,
        downbeatBeatOffset: ((-(a.beat + beatsForward) % 4) + 4) % 4
      }
    ]
  })
}

function readBank(bytes: Buffer, loop: boolean, rate: number): ExternalLibraryCue[] {
  const count = Number(loop ? bytes.readBigUInt64LE() : bytes.readBigUInt64BE())
  if (count > 8) throw new Error('Engine DJ 标记槽位数无效。')
  let offset = 8
  const cues: ExternalLibraryCue[] = []
  for (let slot = 0; slot < count; slot++) {
    const length = bytes.readUInt8(offset++)
    const name = bytes.toString('utf8', offset, offset + length)
    offset += length
    const start = loop ? bytes.readDoubleLE(offset) : bytes.readDoubleBE(offset)
    const end = loop ? bytes.readDoubleLE(offset + 8) : undefined
    if (start >= 0 && (!loop || (bytes[offset + 16] && bytes[offset + 17] && end! > start)))
      cues.push({
        kind: loop ? 'loop' : 'hotCue',
        slot: loop ? undefined : slot,
        name,
        color: '#' + bytes.toString('hex', offset + (loop ? 19 : 9), offset + (loop ? 22 : 12)),
        positionMs: (start * 1000) / rate,
        endPositionMs: end === undefined ? undefined : (end * 1000) / rate
      })
    offset += loop ? 22 : 12
  }
  if (!loop && offset + 17 <= bytes.length) {
    const main = bytes.readDoubleBE(offset + (bytes[offset + 8] ? 0 : 9))
    if (main >= 0) cues.push({ kind: 'memory', positionMs: (main * 1000) / rate })
  }
  return cues
}

export function decodeEnginePerformance(row?: Record<string, SQLOutputValue>) {
  const grid = unpack(row?.beatData)
  const track = unpack(row?.trackData)
  const rate = grid?.readDoubleBE() || track?.readDoubleBE()
  if (!rate || rate <= 0 || rate > 768000) return {}
  const cues = grid ? readGrid(grid, rate) : []
  const quick = unpack(row?.quickCues)
  if (quick) cues.push(...readBank(quick, false, rate))
  if (row?.loops instanceof Uint8Array && row.loops.length)
    cues.push(...readBank(Buffer.from(row.loops), true, rate))
  return { sampleRate: rate, cues }
}

// Native 44-byte and 68-byte records share the same audio time base. A cue
// edit must preserve the original key, loudness, peaks and any extension bytes.
export function engineTrackTiming(value: SQLOutputValue) {
  if (value === null || (value instanceof Uint8Array && !value.length)) return undefined
  const bytes = unpack(value)
  if (!bytes || bytes.length < 44) throw new Error('Engine DJ 曲目分析记录不完整')
  const rate = bytes.readDoubleBE()
  const samples = Number(bytes.readBigInt64BE(8))
  if (!(rate > 0 && rate <= 768000 && Number.isSafeInteger(samples) && samples > 0))
    throw new Error('Engine DJ 曲目分析的采样率或时长无效')
  return { rate, samples }
}

export function encodeEngineCues(
  meta: ExternalTrackMetadata,
  rate: number,
  samples: number,
  key: number,
  trackDataSize: 44 | 68 | undefined
) {
  const track = trackDataSize && Buffer.alloc(trackDataSize)
  if (track) {
    track.writeDoubleBE(rate)
    track.writeBigInt64BE(BigInt(samples), 8)
    track.writeInt32BE(key, 16)
  }
  const hot = meta.hotCues || [],
    memory = meta.memoryCues || []
  const loops = [...hot.filter((c) => c.isLoop), ...memory.filter((c) => c.isLoop)]
  const [main, ...extraMemory] = memory.filter((cue) => !cue.isLoop)
  const pads = new Map<number, NonNullable<ExternalTrackMetadata['hotCues']>[number]>()
  for (const cue of hot.filter((cue) => !cue.isLoop)) {
    if (!Number.isInteger(cue.slot) || cue.slot < 0 || cue.slot >= 8 || pads.has(cue.slot))
      throw new Error('Engine DJ 的 Hot Cue 必须使用不同的 1–8 号槽位。')
    pads.set(cue.slot, cue)
  }
  if (loops.length > 8) throw new Error('Engine DJ 每首曲目最多可保存 8 个循环。')
  if (extraMemory.length > 8 - pads.size)
    throw new Error(
      `「${meta.title || meta.storedPath}」需要 ${extraMemory.length} 个空闲 Hot Cue 槽位来保存额外的记忆点，当前只有 ${8 - pads.size} 个。`
    )
  let nextSlot = 0
  for (const cue of extraMemory) {
    while (pads.has(nextSlot)) nextSlot++
    pads.set(nextSlot, { ...cue, slot: nextSlot, label: cue.comment })
  }
  const buildBank = (loop: boolean) => {
    const header = Buffer.alloc(8)
    if (loop) header.writeBigUInt64LE(8n)
    else header.writeBigUInt64BE(8n)
    const slots = [header]
    for (let index = 0; index < 8; index++) {
      const cue = loop ? loops[index] : pads.get(index)
      const name = Buffer.from(
        (cue && ('label' in cue ? cue.label : 'comment' in cue ? cue.comment : '')) || ''
      )
      if (name.length > 255) throw new Error('Engine DJ 标记名称超过 255 字节。')
      const data = Buffer.alloc(loop ? 22 : 12)
      const pos = cue ? cue.sec * rate : -1
      if (loop) {
        data.writeDoubleLE(pos)
        data.writeDoubleLE(cue?.loopEndSec === undefined ? -1 : cue.loopEndSec * rate, 8)
        data[16] = data[17] = cue ? 1 : 0
      } else data.writeDoubleBE(pos)
      if (cue) {
        const rgb =
          cue.color && /^#[0-9a-f]{6}$/i.test(cue.color)
            ? parseInt(cue.color.slice(1), 16)
            : 0x00aaff
        data.writeUInt32BE(0xff000000 + rgb, loop ? 18 : 8)
      }
      slots.push(Buffer.from([name.length]), name, data)
    }
    if (loop) return Buffer.concat(slots)
    const tail = Buffer.alloc(17)
    tail.writeDoubleBE(main ? main.sec * rate : -1)
    tail[8] = main ? 1 : 0
    tail.writeDoubleBE(-1, 9)
    return pack(Buffer.concat([...slots, tail]))
  }
  if (
    [...hot, ...memory].some(
      (cue) =>
        !Number.isFinite(cue.sec) ||
        cue.sec < 0 ||
        (cue.isLoop && !(Number.isFinite(cue.loopEndSec) && Number(cue.loopEndSec) > cue.sec))
    )
  )
    throw new Error('Engine DJ 标记时间无效。')
  return {
    trackData: track ? pack(track) : null,
    quickCues: buildBank(false),
    loops: buildBank(true),
    mappedMemoryCueCount: extraMemory.length
  }
}

export function encodeEngineBeatGrid(value: unknown, rate: number, samples: number) {
  const map = normalizeSongBeatGridMapV2(value, { allowSingleClip: true })
  if (!map?.clips.length || rate <= 0 || samples <= 0) throw new Error('无法写入 Engine DJ 拍网。')
  const markers: { sample: number; beat: number }[] = []
  for (const [i, clip] of map.clips.entries()) {
    const step = (60 * rate) / clip.bpm
    const offset = Math.ceil(((clip.startSec - clip.anchorSec) * rate) / step - 1e-6)
    const sample = clip.anchorSec * rate + offset * step
    const phase = offset - clip.downbeatBeatOffset
    const previous = markers.at(-1)
    let beat = phase
    if (previous) {
      const previousStep = (60 * rate) / map.clips[i - 1].bpm
      beat = previous.beat + Math.round((sample - previous.sample) / previousStep)
      // Engine interpolates between integer beats. Refuse a phase reset it cannot represent.
      if (
        beat <= previous.beat ||
        (beat - phase) % 4 !== 0 ||
        Math.abs(previous.sample + (beat - previous.beat) * previousStep - sample) >
          Math.max(2, rate * 0.001)
      )
        throw new Error('此分段拍网含有 Engine DJ 无法表示的节拍跳变。')
    }
    markers.push({ sample, beat })
    if (i === map.clips.length - 1) {
      const count = Math.max(1, Math.ceil((samples - sample) / step))
      markers.push({ sample: sample + count * step, beat: beat + count })
    }
  }
  const header = Buffer.alloc(17)
  header.writeDoubleBE(rate)
  header.writeDoubleBE(samples, 8)
  header[16] = 1
  const bank = Buffer.alloc(8 + 24 * markers.length)
  bank.writeBigUInt64BE(BigInt(markers.length))
  markers.forEach((marker, index) => {
    const pos = 8 + 24 * index
    bank.writeDoubleLE(marker.sample, pos)
    bank.writeBigInt64LE(BigInt(marker.beat), pos + 8)
    bank.writeInt32LE(markers[index + 1] ? markers[index + 1].beat - marker.beat : 0, pos + 16)
    bank.writeInt32LE(index === markers.length - 1 ? 1 : 0, pos + 20)
  })
  return pack(Buffer.concat([header, bank, bank]))
}

export function encodeEngineOverview(surface: WaveformSurfaceData, samples: number) {
  const n = 1024
  const bytes = Buffer.alloc(27 + 3 * n)
  bytes.writeBigUInt64BE(BigInt(n))
  bytes.writeBigUInt64BE(BigInt(n), 8)
  bytes.writeDoubleBE(samples / n, 16)
  const bands = [surface.colorLow, surface.colorMid, surface.colorHigh]
  const frames = surface.detailPeakTop.length
  if (!frames || bands.some((band) => !band.length) || samples <= 0)
    throw new Error('Engine DJ 波形数据无效。')
  for (let i = 0; i < n; i++) {
    const start = Math.floor((i * frames) / n),
      end = Math.ceil(((i + 1) * frames) / n)
    for (let j = start; j < end; j++) {
      const peak = Math.max(surface.detailPeakTop[j], surface.detailPeakBottom[j])
      bands.forEach((band, k) => {
        const level = Math.round((peak * band[Math.floor((j * band.length) / frames)]) / 255)
        const index = 24 + i * 3 + k
        bytes[index] = Math.max(bytes[index], level)
        bytes[24 + n * 3 + k] = Math.max(bytes[24 + n * 3 + k], level)
      })
    }
  }
  return pack(bytes)
}

export function decodeEngineOverview(
  value: SQLOutputValue | undefined,
  duration: number
): WaveformListPreviewData | null {
  const bytes = unpack(value)
  if (!bytes || duration <= 0) return null
  const n = Number(bytes.readBigUInt64BE())
  if (!n || n !== Number(bytes.readBigUInt64BE(8)) || bytes.length < 27 + 3 * n) return null
  const low = new Uint8Array(n),
    mid = new Uint8Array(n),
    high = new Uint8Array(n),
    peak = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    low[i] = bytes[24 + i * 3]
    mid[i] = bytes[25 + i * 3]
    high[i] = bytes[26 + i * 3]
    peak[i] = Math.max(low[i], mid[i], high[i])
  }
  return {
    surfaceKind: 'listPreview',
    nativeColorSource: 'engineDj',
    version: WAVEFORM_SURFACE_CACHE_VERSION,
    parameterVersion: WAVEFORM_LIST_PREVIEW_PARAMETER_VERSION,
    duration,
    sampleRate: 0,
    detailRate: n / duration,
    overviewRate: n / duration,
    bodyRateDivisor: 1,
    colorRateDivisor: 1,
    detailPeakTop: peak,
    detailPeakBottom: peak,
    overviewTop: peak,
    overviewBottom: peak,
    detailBody: peak,
    colorIndex: new Uint8Array(n).fill(3),
    colorLow: low,
    colorMid: mid,
    colorHigh: high,
    colorRed: low,
    colorGreen: mid,
    colorBlue: high
  }
}
