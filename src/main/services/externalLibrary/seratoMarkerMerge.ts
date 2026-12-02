import { decodeSerato32Color, decodeSerato32U32 } from 'serato-connect'
import type { ExternalTrackMetadata } from '../../../shared/externalLibrary'
import type { SeratoHotCue } from './seratoMarkersWriter'

const markerHeader = Buffer.from([1, 1])
const invalid = () => new Error('Serato 标记数据不完整，无法保留现有标记。')
type Bank = 'CUE' | 'LOOP'
type Entry = { type: string; slot: number; raw: Buffer }

function readEntries(tag: Buffer | undefined): Entry[] {
  if (!tag) return []
  if (!tag.subarray(0, 2).equals(markerHeader)) throw invalid()
  const bytes = Buffer.from(tag.subarray(2).toString('ascii').replace(/\0+$/, ''), 'base64')
  if (!bytes.subarray(0, 2).equals(markerHeader)) throw invalid()
  const entries: Entry[] = []
  let start = 2
  while (start < bytes.length && bytes[start] !== 0) {
    const zero = bytes.indexOf(0, start)
    if (zero < 0 || zero + 5 > bytes.length) throw invalid()
    const end = zero + 5 + bytes.readUInt32BE(zero + 1)
    if (end > bytes.length) throw invalid()
    const type = bytes.toString('ascii', start, zero)
    const data = bytes.subarray(zero + 5, end)
    if ((type === 'CUE' && data.length < 12) || (type === 'LOOP' && data.length < 22))
      throw invalid()
    entries.push({ type, slot: data[1], raw: bytes.subarray(start, end) })
    start = end
  }
  if (bytes.subarray(start).some((byte) => byte !== 0)) throw invalid()
  return entries
}

// Native applications may change reserved bytes or the loop lock without changing the cue.
function sameCue(bank: Bank, left: Buffer, right: Buffer) {
  const body = (entry: Buffer) => entry.subarray(entry.indexOf(0) + 5)
  const a = body(left),
    b = body(right)
  const loop = bank === 'LOOP'
  const rgb = loop ? 15 : 7
  const label = loop ? 22 : 12
  const name = (data: Buffer) => {
    const end = data.indexOf(0, label)
    return data.subarray(label, end < 0 ? data.length : end)
  }
  return (
    a.subarray(2, loop ? 10 : 6).equals(b.subarray(2, loop ? 10 : 6)) &&
    a.subarray(rgb, rgb + 3).equals(b.subarray(rgb, rgb + 3)) &&
    name(a).equals(name(b))
  )
}

// Serato stores cues and saved loops in separate banks, even when their slot numbers match.
export function mergeSeratoMarkers(
  fixed: SeratoHotCue[],
  memory: NonNullable<ExternalTrackMetadata['memoryCues']>,
  oldModern: Buffer | undefined,
  oldLegacy: Buffer | undefined,
  encodeEntry: (cue: SeratoHotCue) => Buffer,
  encodeLegacy: (cues: SeratoHotCue[]) => Buffer,
  fileName: string,
  mp4 = false
) {
  const entries = readEntries(oldModern)
  const banks = { CUE: new Map<number, Buffer>(), LOOP: new Map<number, Buffer>() }
  const other = entries.filter((e) => e.type !== 'CUE' && e.type !== 'LOOP').map((e) => e.raw)
  for (const e of entries)
    if (e.type === 'CUE' || e.type === 'LOOP') {
      if (banks[e.type].has(e.slot)) throw invalid()
      banks[e.type].set(e.slot, e.raw)
    }
  const updates: SeratoHotCue[] = []
  const set = (cue: SeratoHotCue) => {
    const bank: Bank = cue.isLoop ? 'LOOP' : 'CUE'
    const raw = encodeEntry(cue)
    const slot = Number(cue.slot)
    const old = banks[bank].get(slot)
    if (old && sameCue(bank, old, raw)) return
    banks[bank].set(slot, raw)
    updates.push(cue)
  }
  // Old-only libraries can have occupied pads that do not yet appear in Markers2.
  const stride = mp4 ? 19 : 22
  if (oldLegacy) {
    if (
      (mp4
        ? !(oldLegacy.length === 276 || (oldLegacy.length === 277 && oldLegacy[276] === 0))
        : oldLegacy.length !== 318) ||
      oldLegacy.readUInt16BE(0) !== 0x0205 ||
      oldLegacy.readUInt32BE(2) !== 14
    )
      throw invalid()
    for (let i = 0; i < 14; i++) {
      const p = 6 + i * stride
      const loop = i >= 5
      const slot = loop ? i - 5 : i
      if (
        (mp4 ? oldLegacy.readUInt32BE(p) === 0xffffffff : oldLegacy[p] !== 0) ||
        banks[loop ? 'LOOP' : 'CUE'].has(slot)
      )
        continue
      const { r, g, b } = mp4
        ? { r: oldLegacy[p + 14], g: oldLegacy[p + 15], b: oldLegacy[p + 16] }
        : decodeSerato32Color(oldLegacy, p + 16)
      const cue = {
        slot,
        sec: (mp4 ? oldLegacy.readUInt32BE(p) : decodeSerato32U32(oldLegacy, p + 1)) / 1000,
        color: '#' + Buffer.from([r, g, b]).toString('hex'),
        isLoop: loop,
        loopEndSec: loop
          ? (mp4 ? oldLegacy.readUInt32BE(p + 4) : decodeSerato32U32(oldLegacy, p + 6)) / 1000
          : undefined
      }
      // The ninth legacy loop is outside the modern pad bank and stays in the legacy tag.
      if (slot < 8) banks[loop ? 'LOOP' : 'CUE'].set(slot, encodeEntry(cue))
    }
  }
  const claimed = { CUE: new Set<number>(), LOOP: new Set<number>() }
  for (const cue of fixed) {
    const slots = claimed[cue.isLoop ? 'LOOP' : 'CUE']
    const slot = Number(cue.slot)
    if (slots.has(slot)) throw new Error('多个 Serato 标记指定了相同槽位。')
    slots.add(slot)
    set(cue)
  }
  for (const cue of memory) {
    const bank: Bank = cue.isLoop ? 'LOOP' : 'CUE'
    const pads = banks[bank]
    let slot = Array.from(pads).find(
      ([s, raw]) =>
        s < 8 && !claimed[bank].has(s) && sameCue(bank, raw, encodeEntry({ ...cue, slot: s }))
    )?.[0]
    if (slot === undefined) {
      slot = 0
      while (pads.has(slot)) slot++
      if (slot >= 8)
        throw new Error(
          `「${fileName}」的 Serato ${cue.isLoop ? '循环' : 'Hot Cue'} 槽位已满，无法保存全部记忆点。`
        )
      set({ ...cue, slot })
    }
    claimed[bank].add(slot)
  }
  const payload = Buffer.concat([
    markerHeader,
    ...banks.CUE.values(),
    ...banks.LOOP.values(),
    ...other,
    Buffer.from([0])
  ])
  const encoded = Buffer.concat([markerHeader, Buffer.from(payload.toString('base64'))])
  const modern = Buffer.concat([encoded, Buffer.alloc(Math.max(0, 470 - encoded.length))])
  const legacy = oldLegacy ? Buffer.from(oldLegacy) : mp4 ? emptyMp4Markers() : encodeLegacy([])
  // Mirror existing modern slots too when an audio file initially has no legacy tag.
  for (const [bank, pads] of Object.entries(banks)) {
    for (const [slot, raw] of pads) {
      if (slot >= (bank === 'CUE' ? 5 : 8)) continue
      const changed = updates.some(
        (c) => Number(c.slot) === slot && Boolean(c.isLoop) === (bank === 'LOOP')
      )
      if (oldLegacy && !changed) continue
      const offset = raw.indexOf(0) + 5
      const data = raw.subarray(offset)
      const loop = bank === 'LOOP'
      const rgb = loop ? 15 : 7
      const cue = {
        slot,
        sec: data.readUInt32BE(2) / 1000,
        color: '#' + data.subarray(rgb, rgb + 3).toString('hex'),
        isLoop: loop,
        loopEndSec: loop ? data.readUInt32BE(6) / 1000 : undefined
      }
      const p = 6 + (loop ? 5 + slot : slot) * stride
      if (mp4) {
        legacy.writeUInt32BE(data.readUInt32BE(2), p)
        if (loop) legacy.writeUInt32BE(data.readUInt32BE(6), p + 4)
        data.copy(legacy, p + 14, rgb, rgb + 3)
        legacy[p + 17] = loop ? 3 : 1
      } else encodeLegacy([cue]).copy(legacy, p, p, p + stride)
    }
  }
  return { modern, legacy }
}

function emptyMp4Markers() {
  const tag = Buffer.alloc(276)
  tag.writeUInt16BE(0x0205)
  tag.writeUInt32BE(14, 2)
  for (let i = 0; i < 14; i++) {
    const offset = 6 + 19 * i
    tag.fill(255, offset, offset + 8)
    tag.fill(255, offset + 9, offset + 13)
    tag[offset + 17] = i >= 5 ? 3 : 0
  }
  tag.writeUInt32BE(0xffffff, 272)
  return tag
}
