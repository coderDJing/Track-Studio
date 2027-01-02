import type { UsbWaveforms } from 'rust_package'
import type { TimedBeat } from '../../../../shared/songStructureEngine/beatGridInput'
import { buildDocument, parseUsbAnlz } from '../usbAnlzContainer'
import { writeUsbAnlzCues } from '../usbAnlzWrite'
import { readUsbFlacAudioIndex } from '../usbFlacCueLocator'
import { fillMpegSeekTag } from './mpeg'
import { createUsbMpegCueLocator, readUsbMpegCueIndex } from '../usbMpegCueLocator'
import type { UsbImportCues } from './types'

// Hash UTF-16 code units as stored in PPTH, preserving case and surrogate pairs.
export function usbImportAnlzBucket(audioPath: string) {
  if (
    !audioPath.startsWith('/Contents/') ||
    audioPath
      .split('/')
      .slice(1)
      .some(
        (s) =>
          !s ||
          s === '.' ||
          s === '..' ||
          /[\\:*?"<>|]/.test(s) ||
          [...s].some((c) => c.charCodeAt(0) < 32)
      )
  )
    throw new Error('U 盘音频路径无效')
  let value = 0
  for (let i = 0; i < audioPath.length; i++)
    value = (Math.imul(888492061, value) + 37814 * audioPath.charCodeAt(i)) >>> 0
  const slot = value % 200003
  const bucket = [0, 2, 6, 7, 9, 13, 16].reduce((a, bit, i) => a | (((slot >>> bit) & 1) << i), 0)
  const hex = (n: number, size: number) => n.toString(16).toUpperCase().padStart(size, '0')
  return 'P' + hex(bucket, 3) + '/' + hex(slot, 8)
}

function tag(name: string, headerSize: number, size = 0) {
  const b = Buffer.alloc(headerSize + size)
  b.write(name, 0, 'ascii')
  b.writeUInt32BE(headerSize, 4)
  b.writeUInt32BE(b.length, 8)
  return b
}

function words(name: string, fields: number[], data: Buffer = Buffer.alloc(0)) {
  const head = 12 + 4 * fields.length
  const buf = tag(name, head, data.length)
  fields.forEach((v, i) => buf.writeUInt32BE(v, 12 + 4 * i))
  data.copy(buf, head)
  return buf
}

// Library edits preserve compact entries. A fresh export always includes the four
// color bytes and a 40-byte seek trailer, including a zero trailer for WAV/MP3.
function exportCueLayout(ext: Buffer) {
  const doc = parseUsbAnlz(ext)
  for (const section of doc.sections) {
    if (section.kind !== 'PCO2') continue
    const bytes = section.bytes
    const chunks = [bytes.subarray(0, 20)]
    for (let p = 20; p < bytes.length;) {
      const size = bytes.readUInt32BE(p + 8)
      const length = 88 + bytes.readUInt32BE(p + 40)
      if (size < 44 || size > length || size + p > bytes.length) throw new Error('U 盘标点长度无效')
      const record = Buffer.alloc(length)
      bytes.copy(record, 0, p, p + size)
      record.writeUInt32BE(length, 8)
      chunks.push(record)
      p += size
    }
    section.bytes = Buffer.concat(chunks)
    section.bytes.writeUInt32BE(section.bytes.length, 8)
  }
  return buildDocument(doc)
}

function beatTags(beats: TimedBeat[]) {
  const count = beats.length
  const primary = tag('PQTZ', 24, 8 * count)
  primary.writeUInt32BE(0x80000, 16)
  primary.writeUInt32BE(count, 20)
  const secondary = tag('PQT2', 56, 2 * count)
  let total = 0,
    previous = -1,
    dynamic = false
  beats.forEach(({ timeMicros, position, bpm }, i) => {
    const speed = Math.round(bpm * 100)
    const time = Math.floor(timeMicros / 1000)
    if (
      !Number.isSafeInteger(timeMicros) ||
      time <= previous ||
      !Number.isInteger(speed) ||
      speed < 1 ||
      speed > 65535 ||
      ![1, 2, 3, 4].includes(position)
    )
      throw new Error('U 盘网格拍点无效')
    previous = time
    const start = 24 + 8 * i
    primary.writeUInt16BE(position, start)
    primary.writeUInt16BE(speed, start + 2)
    primary.writeUInt32BE(time, start + 4)
    if (!i) primary.copy(secondary, 24, start, start + 8)
    if (i === count - 1) primary.copy(secondary, 32, start, start + 8)
    if (speed !== primary.readUInt16BE(26)) dynamic = true
    total += position + speed + time
    secondary.writeUInt16BE(timeMicros % 1000, 56 + 2 * i)
  })
  secondary.writeUInt32BE(dynamic ? 0x02000002 : 0x01000002, 16)
  secondary.writeUInt32BE(count, 40)
  secondary.writeUInt32BE(total >>> 0, 44)
  return { primary, secondary: count ? secondary : undefined }
}

function seekTags(mpeg?: Buffer, flac?: Buffer) {
  const pvbr = tag('PVBR', 16, 1604)
  if (mpeg) fillMpegSeekTag(mpeg, pvbr)
  if (!flac) return { pvbr }
  const { frames, samples, locate } = readUsbFlacAudioIndex(flac)
  const stride = Math.floor(samples / 400)
  const records: Buffer[] = []
  let n = 0,
    previous = -1
  for (let i = 0; i < 400; i++) {
    while (n + 1 < frames.length && frames[n + 1].decodingStartFramePosition <= i * stride) n++
    if (n === previous) continue
    previous = n
    const f = frames[n],
      record = Buffer.alloc(20)
    record.writeBigUInt64BE(BigInt(f.decodingStartFramePosition))
    record.writeBigUInt64BE(BigInt(f.fileOffsetInBlock), 8)
    record.writeUInt32BE(f.numberOfSampleInBlock, 16)
    records.push(record)
  }
  return {
    pvbr,
    pvb2: words('PVB2', [0, 0, samples, records.length, 20], Buffer.concat(records)),
    locate
  }
}

export function composeUsbImportFamily(
  input: UsbImportCues & {
    audioPath: string
    waves: UsbWaveforms
    beats: TimedBeat[]
    phrase?: Buffer
    mpeg?: Buffer
    flac?: Buffer
  }
) {
  const { audioPath, waves: w, beats, phrase, mpeg, flac, hotCues, memoryCues } = input
  usbImportAnlzBucket(audioPath)
  const detail = w.pwv5.length / 2
  if (
    w.pwav.length !== 400 ||
    w.pwv2.length !== 100 ||
    !w.pwv3.length ||
    ![0, 1].includes(detail - w.pwv3.length) ||
    w.pwv4.length !== 7200 ||
    w.pwv6.length !== 3600 ||
    w.pwv7.length !== 3 * detail ||
    w.pwvc.length !== 6
  )
    throw new Error('U 盘波形采样数无效')
  const ppth = Buffer.from(audioPath + '\0', 'utf16le').swap16()
  const target = words('PPTH', [ppth.length], ppth)
  const document = (...items: Array<Buffer | undefined>) =>
    buildDocument({
      header: words('PMAI', [1, 65536, 65536, 0]),
      sections: [target, ...items]
        .filter((item): item is Buffer => !!item)
        .map((bytes) => ({ kind: bytes.toString('ascii', 0, 4), bytes }))
    })
  const { primary, secondary } = beatTags(beats)
  const { pvbr, pvb2, locate } = seekTags(mpeg, flac)
  const basic = [1, 0].map((n) => words('PCOB', [n, 0, 0xffffffff]))
  const extended = [1, 0].map((n) => words('PCO2', [n, 0]))
  const dat = document(
    pvbr,
    primary,
    words('PWAV', [400, 65536], w.pwav),
    words('PWV2', [100, 65536], w.pwv2),
    ...basic
  )
  const ext = document(
    words('PWV3', [1, w.pwv3.length, 0x960000], w.pwv3),
    ...basic,
    ...extended,
    secondary,
    words('PWV5', [2, detail, 0x960305], w.pwv5),
    words('PWV4', [6, 1200, 0], w.pwv4),
    pvb2,
    phrase
  )
  const gains = tag('PWVC', 14, 6)
  w.pwvc.copy(gains, 14)
  const twoEx = document(
    words('PWV7', [3, detail, 0x960000], w.pwv7),
    words('PWV6', [3, 1200], w.pwv6),
    gains,
    words('PVDI', [1024, (22050 << 16) + 1, 0])
  )
  if (!hotCues.length && !memoryCues.length) return { dat, ext, twoEx }
  const vbr = mpeg && readUsbMpegCueIndex(dat)
  const locator = mpeg && vbr ? createUsbMpegCueLocator(mpeg, vbr) : undefined
  return {
    dat: writeUsbAnlzCues(dat, '.DAT', hotCues, memoryCues, locate, locator),
    ext: exportCueLayout(writeUsbAnlzCues(ext, '.EXT', hotCues, memoryCues, locate, locator)),
    twoEx
  }
}
