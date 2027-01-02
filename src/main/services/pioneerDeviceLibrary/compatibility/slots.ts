import fs from 'node:fs/promises'
import { assertUsbFileContainment, resolveUsbFile, usbAnalysisFamily } from '../usbWriteFiles'
import { usbPathKey } from '../usbWritePlan'

export function analysisFiles(root: string, relative: string) {
  if (!/^\/?pioneer\/usbanlz\/(?:.+\/)?anlz[\da-f]+\.dat$/i.test(relative.replace(/\\/g, '/')))
    throw new Error('分析路径无效')
  return usbAnalysisFamily(resolveUsbFile(root, relative)).slice(0, 3)
}

type SlotPoint = { type: number; start: number; end: number }

function readList(block: Buffer, extended: boolean) {
  const header = extended ? 20 : 24
  if (block.length < header || block.readUInt32BE(4) !== header) throw new Error('无效 Cue 头')
  const count = block.readUInt16BE(extended ? 16 : 18)
  const slots = new Map<number, SlotPoint>()
  let offset = header
  for (let i = 0; i < count; i++) {
    const kind = block.toString('ascii', offset, offset + 4)
    const size = block.readUInt32BE(offset + 8)
    const slot = block.readUInt32BE(offset + 12) - 1
    if (
      kind !== (extended ? 'PCP2' : 'PCPT') ||
      size < 40 ||
      size > block.length - offset ||
      slot < 0 ||
      slot > 7 ||
      slots.has(slot)
    )
      throw new Error('无效 Hot Cue 数据')
    slots.set(slot, {
      type: block[offset + (extended ? 16 : 28)],
      start: block.readUInt32BE(offset + (extended ? 20 : 32)),
      end: block.readUInt32BE(offset + (extended ? 24 : 36))
    })
    offset += size
  }
  if (offset !== block.length) throw new Error('Hot Cue 数量无效')
  return slots
}

// Seek over waveform sections. Native DAT contains A–C, EXT may hold D–H and
// normally includes a complete A–H PCO2. Count actual slot numbers, not rows.
async function readSlots(root: string, file: string, signal: AbortSignal, owner?: string) {
  signal.throwIfAborted()
  await assertUsbFileContainment(root, file)
  const handle = await fs.open(file, 'r').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return undefined
    throw err
  })
  if (!handle) return
  try {
    const stat = await handle.stat()
    const size = stat.size
    if (!stat.isFile() || size < 24 || size > 0xffffffff) throw new Error('分析文件长度无效')
    let buffer = Buffer.alloc(0)
    let base = 0
    const read = async (at: number, length: number) => {
      signal.throwIfAborted()
      if (length > 65536 || at + length > size) throw new Error('分析区段越界')
      if (at < base || at + length > base + buffer.length) {
        base = at
        buffer = Buffer.allocUnsafe(Math.min(size - at, Math.max(length, 4096)))
        let offset = 0
        while (offset < buffer.length) {
          const { bytesRead } = await handle.read(
            buffer,
            offset,
            buffer.length - offset,
            at + offset
          )
          if (!bytesRead) throw new Error('分析区段已截断')
          offset += bytesRead
        }
      }
      return buffer.subarray(at - base, at - base + length)
    }
    const head = await read(0, 12)
    let at = head.readUInt32BE(4)
    if (
      head.toString('latin1', 0, 4) !== 'PMAI' ||
      head.readUInt32BE(8) !== size ||
      at < 12 ||
      at >= size
    )
      throw new Error('无效分析文件')
    let count = 0
    let legacy: Map<number, SlotPoint> | undefined
    let verified = false
    while (at < size) {
      if (++count > 2048) throw new Error('分析区段过多')
      const header = await read(at, Math.min(20, size - at))
      const kind = header.toString('latin1', 0, 4)
      const len = header.readUInt32BE(8)
      const h = header.readUInt32BE(4)
      if (h < 12 || h > len || at + len > size) throw new Error('分析区段无效')
      if (owner && kind === 'PPTH') {
        const n = header.readUInt32BE(12)
        if (h !== 16 || n < 2 || n % 2 || n > len - h) throw new Error('分析路径无效')
        const value = Buffer.from(await read(at + 16, n))
          .swap16()
          .toString('utf16le')
          .replace(/\0+$/, '')
        if (usbPathKey(value).normalize('NFC') !== owner) throw new Error('分析文件与音频不匹配')
        verified = true
      }
      if ((kind === 'PCO2' || kind === 'PCOB') && header.readUInt32BE(12) === 1) {
        const slots = readList(await read(at, len), kind === 'PCO2')
        if (kind === 'PCO2') return { complete: true, slots, verified }
        legacy = slots
      }
      at += len
    }
    return legacy ? { complete: false, slots: legacy, verified } : undefined
  } finally {
    await handle.close()
  }
}

export async function probeHotCueSlots(
  root: string,
  analyzePath: string,
  signal: AbortSignal,
  owner?: string
): Promise<number[] | undefined> {
  try {
    const [dat, ext] = analysisFiles(root, analyzePath)
    const extended = await readSlots(root, ext, signal, owner)
    if (extended?.complete) return [...extended.slots.keys()].sort((a, b) => a - b)
    const primary = await readSlots(root, dat, signal, owner)
    if (!primary) return
    return [...new Set([...primary.slots.keys(), ...(extended?.slots.keys() ?? [])])].sort(
      (a, b) => a - b
    )
  } catch {
    signal.throwIfAborted()
    return undefined
  }
}

// A bank captures the device's current endpoints. A missing or conflicting
// location is an error even when a compatibility scan could count the pad.
export async function readBankHotCues(root: string, analyzePath: string, owner: string) {
  const [dat, ext] = analysisFiles(root, analyzePath)
  const signal = new AbortController().signal
  const extended = await readSlots(root, ext, signal, owner)
  const primary = await readSlots(root, dat, signal, owner)
  if (!primary?.verified || (extended && !extended.verified))
    throw new Error('无法核实 Hot Cue Bank 标点所属的音频')
  const result = new Map(primary.slots)
  for (const [slot, point] of extended?.slots ?? []) {
    const old = result.get(slot)
    if (old && (old.type !== point.type || old.start !== point.start || old.end !== point.end))
      throw new Error('同一 Hot Cue 的设备标点位置不一致')
    result.set(slot, point)
  }
  return extended?.complete ? extended.slots : result
}
