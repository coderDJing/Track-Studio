// The USB seek table uses a lock on three matching headers. Xing/Info frames with
// another channel mode are deliberately outside the indexed stream.
const mask = 0xfffe0ccf
const high = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const low = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
const rateOf = (h: number) => [44100, 48000, 32000][(h >>> 10) & 3] / (h & 0x80000 ? 1 : 2)
const bitrate = (h: number) => (h & 0x80000 ? high : low)[(h >>> 12) & 15]
const frameLength = (h: number) =>
  Math.floor(((h & 0x80000 ? 144000 : 72000) * bitrate(h)) / rateOf(h)) + ((h >>> 9) & 1)

function header(b: Buffer, p: number) {
  if (p < 0 || p + 4 > b.length || b[p] !== 255) return 0
  const h = b.readUInt32BE(p)
  return (h & 0xfff60000) >>> 0 === 0xfff20000 && ((h >>> 10) & 3) !== 3 && bitrate(h) ? h : 0
}

function lock(b: Buffer, end: number) {
  let start = 0
  if (b.toString('ascii', 0, 3) === 'ID3' && [20, 30, 31, 40].includes(10 * b[3] + b[4])) {
    for (const value of b.subarray(6, 10)) start = start * 128 + value
    if (start) start += 10
  }
  const region = b.subarray(0, Math.min(end, start + 524288))
  for (let pos = region.indexOf(255, start); pos >= 0; pos = region.indexOf(255, pos + 1)) {
    const first = header(b, pos)
    if (!first) continue
    let current = pos + frameLength(first),
      matching = 1,
      misses = 0
    while (current < end && misses <= 10) {
      const h = header(b, current)
      if ((first ^ h) & mask) {
        current++
        misses++
        continue
      }
      if (++matching === 3) return { first, pos }
      current += frameLength(h)
    }
  }
  throw new Error('无法建立稳定的 MP3 帧索引')
}

function probe(b: Buffer, pos: number, first: number) {
  let stop = Math.min(b.length, pos + 2048),
    begin = 0,
    last = 0,
    found = 0
  while (pos < stop) {
    const h = header(b, pos)
    if ((h ^ first) & mask) {
      pos++
      continue
    }
    if ((h ^ first) & 0xf000) return { variable: true, stride: 0 }
    if (!found) begin = pos
    last = pos
    if (++found === 51) break
    pos += frameLength(h)
    if (pos + 4 > stop) stop = Math.min(b.length, --pos + 2048)
  }
  const stride = !(first & 0xc00) && found > 1 ? (last - begin) / (found - 1) : 0
  return { variable: false, stride: Number.isInteger(stride) ? stride : 0 }
}

export function fillMpegSeekTag(audio: Buffer, pvbr: Buffer) {
  const n = audio.length
  const end = n > 128 && audio.toString('ascii', n - 128, n - 125) === 'TAG' ? n - 128 : n
  const { first, pos } = lock(audio, end)
  const span = end - pos
  let variable =
    [13, 21, 36, 11, 19, 34].some(
      (offset) => audio.toString('ascii', pos + offset, pos + offset + 4) === 'Xing'
    ) || audio.toString('ascii', pos + 36, pos + 40) === 'VBRI'
  let stride = 0
  for (const probePosition of [pos, pos + Math.floor(span / 2)]) {
    if (variable) break
    const result = probe(audio, probePosition, first)
    variable = result.variable
    if (result.stride) stride = result.stride
  }
  let count: number
  if (variable) {
    const offsets: number[] = []
    for (let i = pos; i >= 0 && i < end;) {
      const h = header(audio, i)
      if (!((h ^ first) & mask)) {
        offsets.push(i - pos)
        i += frameLength(h)
      } else i = audio.indexOf(255, i + 1)
    }
    count = offsets.length
    for (let bucket = 1; bucket <= 400; bucket++) {
      const i = Math.max(0, Math.floor((bucket * count) / 400) - 8)
      pvbr.writeUInt32BE(offsets[i], 12 + 4 * bucket)
    }
  } else if (stride) count = Math.floor(span / stride)
  else {
    const average =
      ((first & 0x80000 ? 144000 : 72000) / rateOf(first)) * bitrate(first) +
      Number(!!(first & 0xc00) && !!(first & 0x200))
    count = Math.floor(span / average + 0.1)
  }
  pvbr.writeUInt32BE(count * (first & 0x80000 ? 1152 : 576), 1616)
}
