import { shiftUsbAnlzGrid } from './usbAnlzWrite'
import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import {
  editUsbGrid,
  validateUsbGrid,
  type UsbGridSnapshot,
  type UsbGridPlan,
  type UsbGrid
} from '../../../shared/pioneerUsbGrid'
import { buildDocument, parseUsbAnlz } from './usbAnlzContainer'
import { readUsbAnlzDurationMs } from './usbAnlzDuration'
import { validateUsbAnlzPhraseForGridShift } from './usbAnlzPhrase'

export function decodeUsbGrid(bytes: Buffer[]): UsbGridSnapshot {
  const sections = bytes.flatMap((file) => parseUsbAnlz(file).sections)
  const primary = sections.filter((s) => s.kind === 'PQTZ')
  const secondary = sections.filter((s) => s.kind === 'PQT2')
  const data = primary[0]?.bytes
  if (
    primary.length !== 1 ||
    data.length < 24 ||
    data.readUInt32BE(4) !== 24 ||
    data.readUInt32BE(16) !== 0x80000 ||
    data.length !== 24 + data.readUInt32BE(20) * 8 ||
    data.readUInt32BE(20) > 1000000
  )
    throw new Error('分析文件组需要唯一且完整的 PQTZ 网格')
  const entries = Array.from({ length: data.readUInt32BE(20) }, (_, i) => ({
    beatNumber: data.readUInt16BE(24 + 8 * i),
    bpm: data.readUInt16BE(26 + 8 * i) / 100,
    timeMs: data.readUInt32BE(28 + 8 * i)
  }))
  const markers = new Set<number>()
  for (const { bytes: b } of secondary) {
    if (
      b.length < 56 ||
      b.readUInt32BE(4) !== 56 ||
      ![0x01000002, 0x02000002].includes(b.readUInt32BE(16)) ||
      b.length !== 56 + b.readUInt32BE(40) * 2
    )
      throw new Error('未知的 PQT2 网格缓存')
    markers.add(b.readUInt32BE(48))
  }
  if (markers.size > 1) throw new Error('网格锚点不一致')
  const durationMs = Math.floor(readUsbAnlzDurationMs(bytes))
  const revision = createHash('sha256')
  // Independent Cue changes are retained from the fresh disk read during save.
  for (const section of sections)
    if (!['PCOB', 'PCO2'].includes(section.kind)) revision.update(section.bytes)
  const grid = {
    entries,
    durationMs,
    marker: [...markers][0] ?? 0,
    revision: revision.digest('hex')
  }
  validateUsbGrid(grid)
  return grid
}

export async function readUsbGridFamily(files: string[]) {
  const names = files.filter((name) => /\.(DAT|EXT|2EX)$/i.test(name))
  const buffers = await Promise.all(names.map((file) => fs.readFile(file)))
  const source = decodeUsbGrid(buffers)
  return { names, buffers, source }
}

export const bindGridRevision = (revision: string, audioHash: string, path: string) =>
  createHash('sha256')
    .update(JSON.stringify([revision, audioHash, path]))
    .digest('hex')
export async function planUsbGridFamily(
  files: string[],
  request: UsbGridPlan | number,
  binding?: { audioHash: string; path: string }
) {
  const { names, buffers, source } = await readUsbGridFamily(files)
  const revision = binding
    ? bindGridRevision(source.revision, binding.audioHash, binding.path)
    : source.revision
  const plan: UsbGridPlan =
    typeof request === 'number'
      ? { revision, commands: [{ type: 'shift', deltaMs: request, positionMs: 0 }] }
      : request
  if (!plan || plan.revision !== revision) throw new Error('曲目或网格已变化，请重新载入曲目')
  if (
    !Array.isArray(plan.commands) ||
    !plan.commands.length ||
    plan.commands.length > 128 ||
    plan.commands.length * source.entries.length > 5000000
  )
    throw new Error('网格操作数量无效')
  if (request === 0)
    return { result: new Map(names.map((name, i) => [name, buffers[i]])), bpm100: undefined }
  // Keep the desk's existing quick-shift behavior for ordinary unmarked grids.
  // Anchors and repeated tail tuples require a family-level edit.
  if (
    typeof request === 'number' &&
    !source.marker &&
    source.entries.every((beat, i) => !i || beat.timeMs > source.entries[i - 1].timeMs)
  ) {
    const shifted = buffers.map((bytes) => shiftUsbAnlzGrid(bytes, request, source.durationMs))
    if (shifted.some((file) => file.changesBeatIndices)) {
      for (const input of buffers)
        for (const section of parseUsbAnlz(input).sections)
          if (section.kind === 'PSSI') validateUsbAnlzPhraseForGridShift(section.bytes)
    }
    const output = shifted.map((file) => file.bytes)
    decodeUsbGrid(output)
    return { result: new Map(names.map((name, i) => [name, output[i]])), bpm100: undefined }
  }
  let grid: UsbGrid = source
  let whole = false,
    tempo = false
  for (const cmd of plan.commands) {
    grid = editUsbGrid(grid, cmd)
    if (['bpm', 'double', 'half', 'tap', 'spacing', 'replace'].includes(cmd.type)) {
      tempo = true
      whole ||= cmd.rangeMs === undefined
    }
  }
  const result = new Map<string, Buffer>()
  for (const [i, input] of buffers.entries()) {
    const doc = parseUsbAnlz(input)
    for (const section of doc.sections) {
      if (section.kind === 'PSSI') validateUsbAnlzPhraseForGridShift(section.bytes)
      if (section.kind === 'PQTZ') {
        const b = Buffer.alloc(24 + 8 * grid.entries.length)
        section.bytes.copy(b, 0, 0, 24)
        b.writeUInt32BE(b.length, 8)
        b.writeUInt32BE(grid.entries.length, 20)
        grid.entries.forEach((entry, index) => {
          b.writeUInt16BE(entry.beatNumber, 24 + index * 8)
          b.writeUInt16BE(Math.round(entry.bpm * 100), 26 + index * 8)
          b.writeUInt32BE(entry.timeMs, 28 + index * 8)
        })
        section.bytes = b
      }
      if (section.kind === 'PQT2') {
        const b = Buffer.from(section.bytes.subarray(0, 56))
        b.fill(0, 24, 48)
        b.writeUInt32BE(grid.marker, 48)
        b.writeUInt32BE(56, 8)
        section.bytes = b
      }
    }
    result.set(names[i], buildDocument(doc))
  }
  const saved = decodeUsbGrid([...result.values()])
  if (
    saved.marker !== grid.marker ||
    saved.entries.length !== grid.entries.length ||
    saved.entries.some((e, i) => {
      const before = grid.entries[i]
      return (
        before.beatNumber !== e.beatNumber || before.bpm !== e.bpm || before.timeMs !== e.timeMs
      )
    })
  )
    throw new Error('网格读回不一致')
  const bpm100 =
    tempo && (whole || grid.entries[0].bpm !== source.entries[0].bpm)
      ? Math.round(grid.entries[0].bpm * 100)
      : undefined
  return { result, bpm100 }
}
