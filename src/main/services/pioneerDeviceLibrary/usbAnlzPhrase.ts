import type { MeasuredStructure } from '../../../shared/songStructureEngine/sectionResult'
import type { StructureMood } from '../../../shared/songStructureEngine/rhythmicStyle'
import { parseUsbAnlz, buildDocument } from './usbAnlzContainer'

import type { ProjectedStructure } from '../../../shared/songStructureEngine/projection'
import { measuredSectionKind } from '../../../shared/songStructureEngine/sectionNames'

const maskKey = Buffer.from('cbe1eefae5eeadeee9d2e9ebe1e9f3e8e9f4e1', 'hex')
const moods = ['high', 'mid', 'low'] as const
const headerSize = 32
const entrySize = 24

export interface UsbPhraseDocument {
  version: 0 | 1
  masked: boolean
  bank: number
  mood: StructureMood
  endBeat: number
  rows: number[][]
  /** The unmasked tag header retains the device's reserved fields. */
  header?: Buffer
}

function maskByte(offset: number, count: number, version: number) {
  return (maskKey[(offset - 18 + version) % maskKey.length] + count) & 255
}

function validateHeader(bytes: Buffer) {
  if (
    bytes.length < headerSize ||
    bytes.toString('ascii', 0, 4) !== 'PSSI' ||
    bytes.readUInt32BE(4) !== headerSize ||
    bytes.readUInt32BE(8) !== bytes.length ||
    bytes.readUInt16BE(12) > 1 ||
    bytes.readUInt16BE(14) !== entrySize ||
    bytes.length !== headerSize + entrySize * bytes.readUInt16BE(16)
  )
    throw new Error('不支持的 PSSI 乐句结构')
  const count = bytes.readUInt16BE(16),
    version = bytes.readUInt16BE(12) as 0 | 1
  let mood = bytes.readUInt16BE(18)
  const masked = mood < 1 || mood > 3
  if (masked) mood ^= (maskByte(18, count, version) << 8) | maskByte(19, count, version)
  if (mood < 1 || mood > 3) throw new Error('不支持的 PSSI 乐句编码')
  return { count, version, masked, mood: moods[mood - 1] }
}

export function validateUsbAnlzPhraseForGridShift(bytes: Buffer): void {
  validateHeader(bytes)
}

function toggleMask(bytes: Buffer, count: number, version: 0 | 1) {
  for (let i = 18; i < bytes.length; i++) bytes[i] ^= maskByte(i, count, version)
}

function checkRows(doc: UsbPhraseDocument) {
  const word = (v: number) => Number.isInteger(v) && v >= 0 && v <= 65535
  if (
    !doc.rows.length ||
    !word(doc.rows.length) ||
    !moods.includes(doc.mood) ||
    !word(doc.endBeat) ||
    !word(doc.bank) ||
    doc.bank > 255 ||
    (doc.version !== 0 && doc.version !== 1)
  )
    throw new Error('无效的乐句表头')
  for (const [i, row] of doc.rows.entries()) {
    const next = doc.rows[i + 1]?.[1] ?? doc.endBeat
    const validKind =
      doc.mood === 'high' ? [1, 2, 3, 5, 6].includes(row[2]) : row[2] >= 1 && row[2] <= 10
    if (row.length !== 12 || !row.every(word) || row[1] < 1 || next <= row[1] || !validKind)
      throw new Error('无效的乐句记录或拍点顺序')
  }
}

export function decodeUsbPhraseTag(bytes: Buffer): UsbPhraseDocument {
  const { count, version, masked, mood } = validateHeader(bytes)
  const plain = Buffer.from(bytes)
  if (masked) toggleMask(plain, count, version)
  const rows = Array.from({ length: count }, (_, i) =>
    Array.from({ length: 12 }, (_, j) => plain.readUInt16BE(headerSize + i * entrySize + 2 * j))
  )
  const doc = {
    version,
    masked,
    mood,
    endBeat: plain.readUInt16BE(26),
    bank: plain[30],
    header: Buffer.from(plain.subarray(0, 32)),
    rows
  }
  checkRows(doc)
  return doc
}

export function encodeUsbPhraseTag(doc: UsbPhraseDocument): Buffer {
  checkRows(doc)
  const bytes = Buffer.alloc(headerSize + entrySize * doc.rows.length)
  doc.header?.copy(bytes, 0, 0, 32)
  bytes.write('PSSI', 0, 'ascii')
  bytes.writeUInt32BE(headerSize, 4)
  bytes.writeUInt32BE(bytes.length, 8)
  bytes.writeUInt16BE(doc.version, 12)
  bytes.writeUInt16BE(entrySize, 14)
  bytes.writeUInt16BE(doc.rows.length, 16)
  bytes.writeUInt16BE(1 + moods.indexOf(doc.mood), 18)
  bytes.writeUInt16BE(doc.endBeat, 26)
  bytes[30] = doc.bank
  doc.rows.forEach((row, i) => row.forEach((v, j) => bytes.writeUInt16BE(v, 32 + 24 * i + 2 * j)))
  if (doc.masked) toggleMask(bytes, doc.rows.length, doc.version)
  return bytes
}

export function createUsbPhraseDocument(
  analysis: MeasuredStructure | ProjectedStructure
): UsbPhraseDocument {
  const { mood, endBeat, sections } = analysis
  const rows = sections.map((s, i) => {
    let kind: number
    switch (measuredSectionKind(s.kind)) {
      case 'intro':
        kind = 1
        break
      case 'up':
        kind = 2
        break
      case 'down':
        kind = 3
        break
      case 'verse':
        kind = s.theme + 1
        break
      case 'bridge':
        kind = 8
        break
      case 'chorus':
        kind = mood === 'high' ? 5 : 9
        break
      case 'outro':
        kind = mood === 'high' ? 6 : 10
        break
    }
    return [
      i + 1,
      s.startBeat,
      kind,
      Number(s.drivingPulse),
      Number(s.rhythmicVariation),
      Number(s.landmarks.length === 3),
      s.landmarks[0] ?? 0,
      s.landmarks[1] ?? 0,
      s.landmarks[2] ?? 0,
      Number(s.risingTexture),
      Number(s.fill),
      s.transitionBeat
    ]
  })
  return { mood, endBeat, rows, version: 0, masked: true, bank: 0 }
}

function locate(bytes: Buffer) {
  const file = parseUsbAnlz(bytes)
  const found = file.sections.filter((s) => s.kind === 'PSSI')
  if (found.length > 1) throw new Error('ANLZ 文件包含重复乐句表')
  return { file, tag: found[0] }
}

export function readUsbPhrase(bytes: Buffer) {
  const { tag } = locate(bytes)
  return tag ? decodeUsbPhraseTag(tag.bytes) : null
}

export function writeUsbPhrase(bytes: Buffer, doc: UsbPhraseDocument | null) {
  const { file, tag } = locate(bytes)
  if (doc) {
    const data = encodeUsbPhraseTag(doc)
    if (tag) tag.bytes = data
    else file.sections.push({ kind: 'PSSI', bytes: data })
  } else if (tag) file.sections.splice(file.sections.indexOf(tag), 1)
  return buildDocument(file)
}
