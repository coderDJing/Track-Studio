/**
 * DeviceSQL container editing, keeping heaps and tombstone slots intact.
 * Layout sources: Deep Symmetry's rekordbox_pdb.ksy and fragmede's FORMAT.md.
 * https://github.com/Deep-Symmetry/crate-digger/blob/main/src/main/kaitai/rekordbox_pdb.ksy
 * https://github.com/fragmede/rekordbox-pdb/blob/main/FORMAT.md
 * Writes are format-checked; CDJ/XDJ interoperability still requires device validation.
 */
import { UsbPdbAvailablePages } from './usbPdbAvailablePages'
import { finishPageEvents, inspectPlaylistEvents, type UsbPlaylistEventIssue } from './usbPdbEvents'
import { alignedDictionaryRecord, inspectDeviceTrackLayout } from './usbPdbTrackLayout'
import { singleExportHistory } from './usbPdbExportHistory'

const PAGE_SIZE = 4096
const HEAP_START = 0x28
const DIRECTORY_START = 0x1c

export type UsbPdbRow = {
  tableType: number
  pageIndex: number
  slot: number
  offset: number
  end: number
}

type PdbPage = {
  index: number
  tableType: number
  isIndex: boolean
  sequence: number
  slots: number
  rows: UsbPdbRow[]
}

type PdbTable = {
  type: number
  directoryOffset: number
  pages: PdbPage[]
}

const directoryBytes = (slots: number) => 2 * slots + 4 * Math.ceil(slots / 16)

/** Replacing a track writes each frame separately, leaving a previous
 * occupant's bytes in the alignment gaps before long text frames. */
function recycledTrackBytes(record: Buffer, previous: Buffer) {
  const { used } = inspectDeviceTrackLayout(record)
  const output = Buffer.from(record.subarray(0, used))
  let cursor = 136
  for (let pointer = 94; pointer < 136; pointer += 2) {
    const offset = record.readUInt16LE(pointer)
    const kind = record[offset]
    if (!(kind & 1) && offset === Math.ceil(cursor / 4) * 4 && offset > cursor)
      previous.copy(output, cursor, cursor, offset)
    cursor = offset + (kind & 1 ? kind >>> 1 : record.readUInt16LE(offset + 1))
  }
  return output
}

export class TruncatedDeviceDatabase extends Error {
  constructor(message: string) {
    super('Invalid USB DeviceSQL database: ' + message)
  }
}
const ensure = (condition: boolean, message: string): void => {
  if (!condition) throw new Error(`Invalid USB DeviceSQL database: ${message}`)
}

export class UsbPdbContainer {
  private bytes: Buffer
  private tables = new Map<number, PdbTable>()
  private touched = new Set<number>()
  private available = new Map<number, UsbPdbAvailablePages>()
  private allocated = new Map<number, number>()
  private searchCells = new Map<number, number>()
  private modifiedTables = new Set<number>()
  private generations = new Map<number, number>()
  private changed = false

  constructor(
    bytes: Buffer,
    private readonly mode: 'edit' | 'export' = 'edit'
  ) {
    this.bytes = Buffer.from(bytes)
    this.parse()
  }

  private parse(): void {
    if (this.bytes.length < PAGE_SIZE) throw new TruncatedDeviceDatabase('missing file header')
    ensure(this.bytes.readUInt32LE(0) === 0, 'unsupported signature')
    ensure(this.bytes.readUInt32LE(4) === PAGE_SIZE, 'unsupported page size')
    if (this.bytes.length % PAGE_SIZE !== 0) throw new TruncatedDeviceDatabase('truncated page')
    const tableCount = this.bytes.readUInt32LE(8)
    ensure(DIRECTORY_START + tableCount * 16 <= PAGE_SIZE, 'table directory exceeds header')
    const nextUnused = this.bytes.readUInt32LE(12)
    // Unwritten reservations account for at most one candidate per table.
    // Reject sparse pointers that would otherwise request a huge allocation.
    ensure(
      nextUnused <= this.bytes.length / PAGE_SIZE + tableCount + 1,
      'page allocation watermark exceeds written pages and table reservations'
    )
    const claimed = new Set<number>()
    const candidates = new Set<number>()
    this.tables.clear()
    for (let i = 0; i < tableCount; i++) {
      const directoryOffset = DIRECTORY_START + i * 16
      const type = this.bytes.readUInt32LE(directoryOffset)
      ensure(!this.tables.has(type), `duplicate table ${type}`)
      const candidate = this.bytes.readUInt32LE(directoryOffset + 4)
      const first = this.bytes.readUInt32LE(directoryOffset + 8)
      const last = this.bytes.readUInt32LE(directoryOffset + 12)
      ensure(candidate > 0 && candidate < nextUnused, `table ${type} candidate out of range`)
      ensure(!candidates.has(candidate), 'shared empty candidate')
      candidates.add(candidate)
      const pages: PdbPage[] = []
      let index = first
      for (;;) {
        ensure(index > 0 && index < nextUnused, `table ${type} page out of range`)
        ensure(!claimed.has(index), `cycle or shared page ${index}`)
        claimed.add(index)
        const page = this.readPage(index, type)
        pages.push(page)
        const next = this.bytes.readUInt32LE(index * PAGE_SIZE + 12)
        if (index === last) {
          ensure(next === candidate, `table ${type} last page is not linked to empty candidate`)
          break
        }
        index = next
      }
      this.tables.set(type, { type, directoryOffset, pages })
    }
    for (const candidate of candidates) {
      ensure(!claimed.has(candidate), `empty candidate ${candidate} already used`)
    }
  }

  private readPage(index: number, tableType: number): PdbPage {
    const start = index * PAGE_SIZE
    if (start + PAGE_SIZE > this.bytes.length)
      throw new TruncatedDeviceDatabase(`missing page ${index}`)
    ensure(this.bytes.readUInt32LE(start) === 0, `page ${index} signature`)
    ensure(this.bytes.readUInt32LE(start + 4) === index, `page ${index} self pointer`)
    ensure(this.bytes.readUInt32LE(start + 8) === tableType, `page ${index} table mismatch`)
    const isIndex = (this.bytes[start + 0x1b] & 0x40) !== 0
    const sequence = this.bytes.readUInt32LE(start + 16)
    if (isIndex) return { index, tableType, isIndex, sequence, slots: 0, rows: [] }
    // Kaitai specifies 13 slot bits + 11 live-row bits. In particular, byte
    // 0x22 describes a previous transaction and is NOT the current slot count.
    const packed = this.bytes.readUIntLE(start + 0x18, 3)
    const slots = packed & 0x1fff
    const liveCount = packed >>> 13
    const used = this.bytes.readUInt16LE(start + 0x1e)
    const free = this.bytes.readUInt16LE(start + 0x1c)
    ensure(used % 4 === 0, `page ${index} heap alignment`)
    ensure(
      HEAP_START + used + free + directoryBytes(slots) === PAGE_SIZE,
      `page ${index} heap/directory sizes disagree`
    )
    const offsets: number[] = []
    const present: boolean[] = []
    let counted = 0
    for (let slot = 0; slot < slots; slot++) {
      const base = start + PAGE_SIZE - Math.floor(slot / 16) * 0x24
      const bit = slot % 16
      const heapOffset = this.bytes.readUInt16LE(base - 6 - bit * 2)
      ensure(heapOffset % 4 === 0 && heapOffset < used, `page ${index} row ${slot} offset`)
      ensure(
        slot === 0 || heapOffset > offsets[slot - 1],
        `page ${index} row offsets not ascending`
      )
      const live = (this.bytes.readUInt16LE(base - 4) & (1 << bit)) !== 0
      offsets.push(heapOffset)
      present.push(live)
      if (live) counted++
    }
    if (slots % 16) {
      const base = start + PAGE_SIZE - Math.floor((slots - 1) / 16) * 0x24
      ensure(
        this.bytes.readUInt16LE(base - 4) >>> (slots % 16) === 0,
        `page ${index} live bits beyond slot count`
      )
    }
    ensure(counted === liveCount, `page ${index} live-row count disagrees with bitmap`)
    const rows: UsbPdbRow[] = []
    for (let slot = 0; slot < slots; slot++) {
      if (!present[slot]) continue
      rows.push({
        tableType,
        pageIndex: index,
        slot,
        offset: start + HEAP_START + offsets[slot],
        end: start + HEAP_START + (offsets[slot + 1] ?? used)
      })
    }
    return { index, tableType, isIndex, sequence, slots, rows }
  }

  tableTypes(): number[] {
    return [...this.tables.keys()]
  }

  rows(type: number): UsbPdbRow[] {
    return this.tables.get(type)?.pages.flatMap((page) => page.rows) ?? []
  }

  hasTable(type: number): boolean {
    return this.tables.has(type)
  }

  requireRowBytes(row: UsbPdbRow, relativeOffset: number, length: number): number {
    ensure(
      relativeOffset >= 0 && length >= 0 && relativeOffset + length <= row.end - row.offset,
      `table ${row.tableType} row ${row.slot} field outside allocation`
    )
    return row.offset + relativeOffset
  }

  u16(row: UsbPdbRow, relativeOffset: number): number {
    return this.bytes.readUInt16LE(this.requireRowBytes(row, relativeOffset, 2))
  }

  u8(row: UsbPdbRow, relativeOffset: number): number {
    return this.bytes[this.requireRowBytes(row, relativeOffset, 1)]
  }

  u32(row: UsbPdbRow, relativeOffset: number): number {
    return this.bytes.readUInt32LE(this.requireRowBytes(row, relativeOffset, 4))
  }

  string(row: UsbPdbRow, relativeOffset: number): string {
    const start = this.requireRowBytes(row, relativeOffset, 1)
    const kind = this.bytes[start]
    if (kind & 1) {
      const length = (kind >>> 1) - 1
      ensure(length >= 0, 'invalid short string length')
      this.requireRowBytes(row, relativeOffset, 1 + length)
      return this.bytes.toString('latin1', start + 1, start + 1 + length)
    }
    ensure(kind === 0x40 || kind === 0x90, `unsupported DeviceSQL string kind ${kind}`)
    this.requireRowBytes(row, relativeOffset, 4)
    const length = this.bytes.readUInt16LE(start + 1)
    ensure(length >= 4, 'invalid long string length')
    this.requireRowBytes(row, relativeOffset, length)
    ensure(kind !== 0x90 || (length - 4) % 2 === 0, 'odd UTF-16 string payload')
    return this.bytes.toString(kind === 0x90 ? 'utf16le' : 'latin1', start + 4, start + length)
  }

  rowBytes(row: UsbPdbRow, relativeOffset: number, length: number): Buffer {
    const start = this.requireRowBytes(row, relativeOffset, length)
    return Buffer.from(this.bytes.subarray(start, start + length))
  }

  rawStringBytes(row: UsbPdbRow, relativeOffset: number): Buffer {
    const start = this.requireRowBytes(row, relativeOffset, 1)
    const kind = this.bytes[start]
    if (kind & 1) {
      const length = (kind >>> 1) - 1
      ensure(length >= 0, 'invalid short string length')
      this.requireRowBytes(row, relativeOffset, 1 + length)
      return Buffer.from(this.bytes.subarray(start, start + 1 + length))
    }
    ensure(kind === 0x40 || kind === 0x90, `unsupported DeviceSQL string kind ${kind}`)
    this.requireRowBytes(row, relativeOffset, 4)
    const length = this.bytes.readUInt16LE(start + 1)
    ensure(length >= 4, 'invalid long string length')
    this.requireRowBytes(row, relativeOffset, length)
    ensure(kind !== 0x90 || (length - 4) % 2 === 0, 'odd UTF-16 string payload')
    return Buffer.from(this.bytes.subarray(start, start + length))
  }

  private touchTable(type: number): number {
    const existing = this.generations.get(type)
    if (existing !== undefined) return existing
    const table = this.tables.get(type)
    ensure(!!table, `missing table ${type}`)
    let generation = 0
    for (const page of table!.pages) {
      generation = Math.max(generation, this.bytes.readUInt32LE(page.index * PAGE_SIZE + 0x10))
    }
    ensure(generation < 0xffffffff, 'table generation exhausted')
    this.generations.set(type, ++generation)
    return generation
  }

  /** Historical event inconsistencies are diagnostic, not a reason to rewrite unrelated pages. */
  playlistEventIssues(): UsbPlaylistEventIssue[] {
    const issues: UsbPlaylistEventIssue[] = []
    if (this.bytes.readUInt32LE(8) !== 20) return issues
    for (const type of [7, 8]) {
      for (const page of this.tables.get(type)?.pages ?? []) {
        if (page.isIndex) continue
        const result = inspectPlaylistEvents(this.bytes, type, page.index)
        if (result) issues.push(result)
      }
    }
    return issues
  }

  private pageIndex(type: number) {
    const known = this.available.get(type)
    if (known) return known
    const state = this.bytes.readUInt32LE(16)
    const table = this.tables.get(type)!
    // A header without a transactional directory is a different layout.
    if (!state && this.bytes.readUInt32LE(table.pages[0].index * PAGE_SIZE + 32) === 0)
      return undefined
    ensure([1, 4, 5].includes(state), 'unsupported or recovering database')
    const index = new UsbPdbAvailablePages(() => this.bytes, table.pages)
    this.available.set(type, index)
    return index
  }

  private touchPage(pageIndex: number, type: number): void {
    if (this.touched.has(pageIndex)) return
    this.pageIndex(type)
    const start = pageIndex * PAGE_SIZE
    const slots = this.bytes.readUIntLE(start + 0x18, 3) & 0x1fff
    for (let group = 0; group < Math.ceil(slots / 16); group++) {
      this.bytes.writeUInt16LE(0, start + PAGE_SIZE - group * 0x24 - 2)
    }
    this.touched.add(pageIndex)
    this.modifiedTables.add(type)
    this.bytes.writeUInt32LE(this.bytes.readUInt32LE(20), start + 16)
    this.bytes.writeUInt32LE(this.bytes.readUInt32LE(24), start + 20)
    this.changed = true
  }

  private markUpdated(row: UsbPdbRow) {
    this.touchPage(row.pageIndex, row.tableType)
    const base = row.pageIndex * PAGE_SIZE + PAGE_SIZE - Math.floor(row.slot / 16) * 0x24
    this.bytes.writeUInt16LE(this.bytes.readUInt16LE(base - 2) | (1 << (row.slot % 16)), base - 2)
  }

  patchU32(row: UsbPdbRow, relativeOffset: number, value: number): void {
    ensure(Number.isInteger(value) && value >= 0 && value <= 0xffffffff, 'u32 value out of range')
    const offset = this.requireRowBytes(row, relativeOffset, 4)
    if (this.bytes.readUInt32LE(offset) === value) return
    this.markUpdated(row)
    this.bytes.writeUInt32LE(value, offset)
  }

  replaceRecord(row: UsbPdbRow, fields: Record<number, number>, indexed = false): void {
    // Bytes beyond a playlist name belong to its old slot, not the new row.
    const used =
      this.mode === 'export' && row.tableType === 7 && this.bytes.readUInt32LE(8) === 20
        ? 20 + this.rawStringBytes(row, 20).length
        : row.end - row.offset
    const record = this.rowBytes(row, 0, Math.ceil(used / 4) * 4)
    record.fill(0, used)
    let changed = false
    for (const [offset, value] of Object.entries(fields)) {
      if (this.u32(row, Number(offset)) === value) continue
      record.writeUInt32LE(value, Number(offset))
      changed = true
    }
    if (!changed) return
    this.deleteRow(row)
    this.appendRow(row.tableType, record, indexed)
  }

  deleteRow(row: UsbPdbRow): void {
    const start = row.pageIndex * PAGE_SIZE
    const base = start + PAGE_SIZE - Math.floor(row.slot / 16) * 0x24
    const mask = this.bytes.readUInt16LE(base - 4)
    const bit = 1 << (row.slot % 16)
    if (!(mask & bit)) return
    this.touchPage(row.pageIndex, row.tableType)
    this.available.get(row.tableType)?.register(row.pageIndex)
    this.bytes.writeUInt16LE(mask & ~bit, base - 4)
    this.bytes.writeUInt16LE(this.bytes.readUInt16LE(base - 2) ^ bit, base - 2)
    this.bytes[start + 0x1b] |= 0x10
    const packed = this.bytes.readUIntLE(start + 0x18, 3)
    this.bytes.writeUIntLE(packed - (1 << 13), start + 0x18, 3)
  }

  private writeRecord(offset: number, slot: number, content: Buffer, indexed: boolean) {
    content.copy(this.bytes, offset)
    if (indexed) {
      ensure(slot < 0x800, 'device record index overflow')
      this.bytes.writeUInt32LE(((content.readUInt32LE(0) & 0x1fffff) | (slot << 21)) >>> 0, offset)
    }
  }

  private reuseSlot(page: number, content: Buffer, indexed: boolean, index: UsbPdbAvailablePages) {
    const start = page * PAGE_SIZE
    const packed = this.bytes.readUIntLE(start + 24, 3)
    const slots = packed & 0x1fff
    const offsetOf = (slot: number) => {
      const base = start + PAGE_SIZE - Math.floor(slot / 16) * 0x24
      return this.bytes.readUInt16LE(base - 6 - (slot % 16) * 2)
    }
    for (let slot = 0; slot < slots; slot++) {
      const base = start + PAGE_SIZE - Math.floor(slot / 16) * 0x24
      const bit = 1 << (slot % 16)
      const live = this.bytes.readUInt16LE(base - 4)
      const written = this.bytes.readUInt16LE(base - 2)
      if ((live | written) & bit) continue
      const offset = offsetOf(slot)
      const end = slot + 1 === slots ? this.bytes.readUInt16LE(start + 30) : offsetOf(slot + 1)
      if (end - offset < content.length) continue
      // In an export, a recycled track slot retains its earlier alignment
      // slack. Only the serialized fields up to the last string are copied.
      const destination = start + HEAP_START + offset
      let payload = content
      if (this.mode === 'export' && this.bytes.readUInt32LE(8) === 20) {
        const type = this.bytes.readUInt32LE(start + 8)
        if (type === 0)
          payload = recycledTrackBytes(
            content,
            this.bytes.subarray(destination, destination + end - offset)
          )
        if (type === 7) {
          const kind = content[20]
          const used = 20 + (kind & 1 ? kind >>> 1 : content.readUInt16LE(21))
          ensure(used > 20 && used <= content.length, 'invalid playlist name length')
          payload = content.subarray(0, used)
        }
      }
      this.writeRecord(destination, slot, payload, indexed)
      if (this.mode === 'export') index.reused()
      this.bytes.writeUInt16LE(live | bit, base - 4)
      this.bytes.writeUInt16LE(written | bit, base - 2)
      this.bytes.writeUIntLE(packed + (1 << 13), start + 24, 3)
      if ((packed >>> 13) + 1 === slots) {
        this.bytes[start + 27] &= ~0x10
        index.consume(page)
      } else if (this.mode === 'export') {
        // A replacement can consume the last previously committed hole
        // while retiring a new slot on the same page. The new hole is
        // eligible only after this transaction. Retire the old directory
        // entry and register its successor separately, restarting the scan.
        let settledHole = false
        for (let i = 0; i < slots; i += 16) {
          const group = start + PAGE_SIZE - (i / 16) * 0x24
          const mask = (1 << Math.min(slots - i, 16)) - 1
          const occupied = this.bytes.readUInt16LE(group - 4) | this.bytes.readUInt16LE(group - 2)
          if ((occupied & mask) !== mask) {
            settledHole = true
            break
          }
        }
        if (!settledHole) {
          index.consume(page)
          index.register(page)
          this.searchCells.delete(this.bytes.readUInt32LE(start + 8))
        }
      }
      return {
        tableType: this.bytes.readUInt32LE(start + 8),
        pageIndex: page,
        slot,
        offset: start + HEAP_START + offset,
        end: start + HEAP_START + end
      }
    }
  }

  appendRow(type: number, content: Buffer, indexed = false): UsbPdbRow {
    const table = this.tables.get(type)
    ensure(!!table, `missing table ${type}`)
    ensure(content.length > 0 && content.length % 4 === 0, 'row allocation must be aligned')
    ensure(HEAP_START + content.length + directoryBytes(1) <= PAGE_SIZE, 'row too large')
    const index = this.pageIndex(type)
    let pageIndex = this.allocated.get(type)
    if (index) {
      let tries = 0
      // A continuous export restarts at the last directory cell inspected,
      // even when that attempt failed, then wraps around once.
      for (const { page, cell } of index.candidates(this.searchCells.get(type))) {
        if (++tries > 2) break
        if (this.mode === 'export') this.searchCells.set(type, cell)
        this.touchPage(page, type)
        const address = page * PAGE_SIZE
        const n = this.bytes.readUIntLE(address + 24, 3) & 0x1fff
        if (this.bytes.readUInt16LE(address + 28) >= content.length + (n % 16 ? 2 : 6)) {
          pageIndex = page
          break
        }
        const reused = this.reuseSlot(page, content, indexed, index)
        if (reused) return reused
      }
    }
    if (pageIndex === undefined) {
      const tail = this.bytes.readUInt32LE(table!.directoryOffset + 12)
      // An in-progress append may still have an active single-page carrier.
      // When reopening a file, only settled directory entries are reusable.
      const continuing =
        this.bytes.readUInt32LE(16) === 1 &&
        table!.pages.length === 2 &&
        table!.pages[1].sequence + 1 === this.bytes.readUInt32LE(20)
      pageIndex = !index || continuing ? tail : this.allocatePage(table!)
    }
    let start = pageIndex * PAGE_SIZE
    let slots = this.bytes.readUIntLE(start + 0x18, 3) & 0x1fff
    let used = this.bytes.readUInt16LE(start + 0x1e)
    if (
      this.bytes[start + 0x1b] & 0x40 ||
      HEAP_START + used + content.length + directoryBytes(slots + 1) > PAGE_SIZE
    ) {
      pageIndex = this.allocatePage(table!)
      start = pageIndex * PAGE_SIZE
      slots = 0
      used = 0
    }
    this.touchPage(pageIndex, type)
    const base = start + PAGE_SIZE - Math.floor(slots / 16) * 0x24
    const bit = slots % 16
    if (!bit) this.bytes.fill(0, base - 4, base)
    this.writeRecord(start + HEAP_START + used, slots, content, indexed)
    this.bytes.writeUInt16LE(used, base - 6 - bit * 2)
    this.bytes.writeUInt16LE(this.bytes.readUInt16LE(base - 4) | (1 << bit), base - 4)
    this.bytes.writeUInt16LE(this.bytes.readUInt16LE(base - 2) | (1 << bit), base - 2)
    const present = this.bytes.readUIntLE(start + 0x18, 3) >>> 13
    this.bytes.writeUIntLE((slots + 1) | ((present + 1) << 13), start + 0x18, 3)
    this.bytes.writeUInt16LE(used + content.length, start + 0x1e)
    this.bytes.writeUInt16LE(
      PAGE_SIZE - HEAP_START - used - content.length - directoryBytes(slots + 1),
      start + 0x1c
    )
    const offset = start + HEAP_START + used
    return { tableType: type, pageIndex, slot: slots, offset, end: offset + content.length }
  }

  private allocatePage(table: PdbTable): number {
    const directory = table.directoryOffset
    const index = this.bytes.readUInt32LE(directory + 4)
    const nextUnused = this.bytes.readUInt32LE(12)
    ensure(nextUnused < 0xffffffff, 'page IDs exhausted')
    const start = index * PAGE_SIZE
    if (start < this.bytes.length) {
      ensure(
        this.bytes.subarray(start, start + PAGE_SIZE).every((byte) => byte === 0),
        `empty candidate ${index} is not empty`
      )
    }
    if (start + PAGE_SIZE > this.bytes.length) {
      this.bytes = Buffer.concat([this.bytes, Buffer.alloc(start + PAGE_SIZE - this.bytes.length)])
    }
    const generation = this.touchTable(table.type)
    this.bytes.writeUInt32LE(index, start + 4)
    this.bytes.writeUInt32LE(table.type, start + 8)
    this.bytes.writeUInt32LE(nextUnused, start + 12)
    this.bytes.writeUInt32LE(generation, start + 0x10)
    this.bytes[start + 0x1b] = 0x24
    this.bytes.writeUInt16LE(PAGE_SIZE - HEAP_START, start + 0x1c)
    const oldLast = this.bytes.readUInt32LE(directory + 12)
    const oldStart = oldLast * PAGE_SIZE
    if (this.bytes[oldStart + 0x1b] & 0x40) {
      // This understood index field links the first data page of an empty table.
      ensure(
        this.bytes.readUInt32LE(oldStart + HEAP_START + 4) === 0x03ffffff,
        'unsupported empty-table index layout'
      )
      this.bytes.writeUInt32LE(index, oldStart + HEAP_START + 4)
      if (!this.available.has(table.type)) this.bytes.writeUInt32LE(generation, oldStart + 0x10)
    }
    this.bytes.writeUInt32LE(index, directory + 12)
    this.bytes.writeUInt32LE(nextUnused, directory + 4)
    this.bytes.writeUInt32LE(nextUnused + 1, 12)
    this.allocated.set(table.type, index)
    table.pages.push(this.readPage(index, table.type))
    this.changed = true
    return index
  }

  /** Reparse after mutations before exposing rows or accepting another operation. */
  refresh(): void {
    this.parse()
  }

  /** Native operations can span several page transactions. Only the final
   * catalog is eligible for publication, all intermediate states stay here. */
  finishTransaction(): void {
    if (!this.changed) return
    for (const page of this.touched) {
      finishPageEvents(this.bytes, page)
      const type = this.bytes.readUInt32LE(page * PAGE_SIZE + 8)
      ensure(!inspectPlaylistEvents(this.bytes, type, page), 'invalid new playlist events')
    }
    for (const index of this.available.values()) index.finish()
    const sequence = this.bytes.readUInt32LE(20)
    ensure(sequence < 0xffffffff, 'file sequence exhausted')
    if (this.bytes.readUInt32LE(16) === 4) this.bytes.writeUInt32LE(1, 16)
    this.bytes.writeUInt32LE(sequence + 1, 20)
    for (const table of this.tables.values()) {
      if (!this.modifiedTables.has(table.type)) continue
      for (const [i, page] of table.pages.entries()) {
        if (this.touched.has(page.index)) table.pages[i] = this.readPage(page.index, table.type)
      }
    }
    this.touched.clear()
    this.available.clear()
    // During a continuous export the writer keeps each table's newly
    // allocated tail open across individual dictionary/track commits.
    // Reopening the file never grants this privilege on old pages.
    if (this.mode !== 'export') this.allocated.clear()
    this.generations.clear()
    this.changed = false
  }

  /** Re-create the per-track transitions of a first export. Only a genuinely
   * single-slot log is eligible. Existing logs retain their actual history. */
  activateExportHistory(startFirstTrack = false): boolean {
    if (this.bytes.readUInt32LE(8) !== 20 || ![1, 4, 5].includes(this.bytes.readUInt32LE(16)))
      return false
    const table = this.tables.get(19)
    if (!table || table.pages.length !== 2 || table.pages[1].slots !== 1) return false
    const [index, page] = table.pages
    const row = page.rows[0]
    const start = page.index * PAGE_SIZE
    if (
      !row ||
      row.slot ||
      row.offset !== start + HEAP_START ||
      this.bytes[start + 27] !== 0x24 ||
      this.bytes.readUInt32LE(start + 32) !== 1 ||
      this.bytes.readUInt32LE(start + 36) !== 0 ||
      this.bytes.readUInt32LE(start + PAGE_SIZE - 4) !== 0x10001 ||
      this.bytes.readUInt16LE(index.index * PAGE_SIZE + 38) !== 0
    )
      return false
    const count = this.rows(0).length
    if (!count && !startFirstTrack) return false
    const record = this.bytes.subarray(row.offset, row.end)
    const layout = singleExportHistory(record, this.rawStringBytes(row, this.u8(row, 24)))
    if (!layout) return false
    ensure([0, count].includes(this.u32(row, 4)), 'export count conflicts with live tracks')
    const { initial, active } = layout
    // A valid, reopened empty template can take its first update on the
    // template page itself. Other old tables must use the settled directory.
    if (!count && record.equals(initial)) {
      this.allocated.set(19, page.index)
      return true
    }
    ensure(
      initial.length + 2 * active.length + HEAP_START + directoryBytes(3) <= PAGE_SIZE,
      'device label too large for safe count updates'
    )
    this.touchPage(page.index, 19)
    record.fill(0)
    initial.copy(record)
    this.bytes.writeUInt16LE(
      PAGE_SIZE - HEAP_START - initial.length - directoryBytes(1),
      start + 28
    )
    this.bytes.writeUInt16LE(initial.length, start + 30)
    // A first export continues on the template page. It is not yet in the
    // directory of reusable pages until the first record is retired.
    this.allocated.set(19, page.index)
    for (let n = active.equals(initial) ? 1 : 0; n <= count; n++) {
      active.writeUInt32LE(n, 4)
      this.deleteRow(this.rows(19)[0])
      this.appendRow(19, active, true)
      this.finishTransaction()
    }
    const saved = this.rows(19)
    ensure(saved.length === 1 && this.u32(saved[0], 4) === count, 'invalid final export count')
    return true
  }

  /** A batch of imports changes the export counter once per new track. */
  appendExportCounts(previous: number, next: number) {
    this.finishTransaction()
    const rows = this.rows(19)
    ensure(
      rows.length === 1 &&
        this.u32(rows[0], 4) === previous &&
        this.rows(0).length === next &&
        next > previous,
      'invalid export count transition'
    )
    if (!previous && this.activateExportHistory()) return
    for (let count = previous + 1; count <= next; count++) {
      this.replaceRecord(this.rows(19)[0], { 4: count }, true)
      this.finishTransaction()
    }
    const saved = this.rows(19)
    ensure(saved.length === 1 && this.u32(saved[0], 4) === next, 'invalid new export count')
  }

  private alignDictionaryNames() {
    if (this.bytes.readUInt32LE(8) !== 20) return
    for (const type of [2, 3] as const) {
      for (const row of this.rows(type)) {
        const original = this.bytes.subarray(row.offset, row.end)
        const aligned = alignedDictionaryRecord(original, type, row.slot)
        if (!aligned) continue
        const pointer = type === 2 ? 9 : 21
        const name = this.rawStringBytes(row, original[pointer])
        this.markUpdated(row)
        aligned.copy(this.bytes, row.offset)
        ensure(
          this.rawStringBytes(row, aligned[pointer]).equals(name),
          'dictionary payload changed'
        )
      }
    }
  }

  /** Old exports aligned only the end of the record. This repair is confined to
   * the private candidate of a real edit. Keep every encoded field, including
   * the unmodelled strings, and verify the complete record after relocation. */
  private reserveTrackSpace() {
    if (this.bytes.readUInt32LE(8) !== 20 || !this.hasTable(0) || !this.bytes.readUInt32LE(16))
      return
    const rows = this.rows(0)
    const short = new Map<UsbPdbRow, number>()
    for (const row of rows) {
      const record = this.bytes.subarray(row.offset, row.end)
      const { capacity } = inspectDeviceTrackLayout(record)
      if (capacity > record.length) short.set(row, capacity)
    }
    if (!short.size) return

    const table = this.tables.get(0)!
    const pages = table.pages.slice(1)
    const head = table.pages[0].index * PAGE_SIZE
    const dense =
      short.size === rows.length &&
      this.bytes.readUInt16LE(head + 38) === 0 &&
      pages.every(
        (page) =>
          !page.isIndex &&
          this.bytes[page.index * PAGE_SIZE + 27] === 0x24 &&
          this.bytes.readUInt32LE(page.index * PAGE_SIZE + 36) === 0 &&
          page.rows.length === page.slots &&
          page.slots > 0
      )
    const records = new Map<number, Buffer>()
    for (const [row, capacity] of short) {
      const id = this.u32(row, 72)
      ensure(id > 0 && !records.has(id), 'duplicate track during slot allocation')
      const record = Buffer.alloc(capacity)
      this.bytes.copy(record, 0, row.offset, row.end)
      records.set(id, record)
    }
    if (dense) {
      // A dense compact table has no deleted records or free-page history.
      // Reuse its linked pages in order. Keep at least one row per existing
      // page even if the source had deliberately under-filled pages.
      const items = [...records.values()]
      let current = 0
      for (const [i, page] of pages.entries()) {
        this.touchPage(page.index, 0)
        const start = page.index * PAGE_SIZE
        this.bytes.fill(0, start + HEAP_START, start + PAGE_SIZE)
        this.bytes.writeUIntLE(0, start + 24, 3)
        this.bytes.writeUInt16LE(PAGE_SIZE - HEAP_START, start + 28)
        this.bytes.writeUInt16LE(0, start + 30)
        this.allocated.set(0, page.index)
        const limit = items.length - (pages.length - i - 1)
        while (current < limit) {
          const slots = this.bytes.readUIntLE(start + 24, 3) & 0x1fff
          const free = this.bytes.readUInt16LE(start + 28)
          if (free < items[current].length + (slots % 16 ? 2 : 6)) break
          this.appendRow(0, items[current++], true)
        }
      }
      while (current < items.length) this.appendRow(0, items[current++], true)
    } else {
      // Mixed native and compact tables may contain unrelated tombstones.
      // Use the normal replacement path only for the affected live records.
      for (const row of short.keys()) {
        const copy = records.get(this.u32(row, 72))!
        this.deleteRow(row)
        this.appendRow(0, copy, true)
      }
    }
    this.finishTransaction()
    const saved = this.rows(0)
    ensure(saved.length === rows.length, 'track count changed during slot allocation')
    for (const row of saved) {
      const id = this.u32(row, 72)
      const previous = records.get(id)
      if (!previous) continue
      const actual = this.bytes.subarray(row.offset, row.end)
      ensure(
        actual.length >= previous.length &&
          actual.readUInt32LE(0) >>> 21 === row.slot &&
          (actual.readUInt32LE(0) & 0x1fffff) === (previous.readUInt32LE(0) & 0x1fffff) &&
          previous.subarray(4).equals(actual.subarray(4, previous.length)),
        'track payload changed during slot allocation'
      )
      records.delete(id)
    }
    ensure(!records.size, 'missing relocated track')
  }

  toBuffer(): Buffer {
    if (!this.modifiedTables.size) return Buffer.from(this.bytes)
    this.finishTransaction()
    const result = Buffer.from(this.bytes)
    // Revalidate the exact output, including newly linked pages and masks.
    const verified = new UsbPdbContainer(result)
    for (const type of this.modifiedTables) verified.pageIndex(type)
    return result
  }

  /** Expand old dense track tables before the first insert, edit or delete
   * creates a mixed table. Otherwise even one added song would leave the
   * entire old heap behind as deleted records. Discard the private migration
   * if the requested edit turns out to be a no-op. */
  static editTracks(bytes: Buffer, edit: (input: Buffer) => Buffer) {
    const staged = new UsbPdbContainer(bytes)
    staged.activateExportHistory()
    staged.reserveTrackSpace()
    const input = staged.modifiedTables.size ? staged.toBuffer() : bytes
    const result = edit(input)
    return result.equals(input) ? bytes : result
  }

  /** On a real main-catalog write close its known 9-table companion too.
   * Do not manufacture transactions in a body that did not change. */
  static closeCompanion(bytes: Buffer) {
    if (bytes.length < PAGE_SIZE || bytes.readUInt32LE(8) !== 9) return bytes
    if (![1, 4].includes(bytes.readUInt32LE(16))) return bytes
    const db = new UsbPdbContainer(bytes)
    for (let type = 0; type < 9; type++) db.pageIndex(type)
    const closed = Buffer.from(bytes)
    closed.writeUInt32LE(5, 16)
    return closed
  }

  /** Only the final private output of a real disk write is closed or repacked.
   * A read, a no-op and the intermediate transactions must preserve the input. */
  static preparePublication(bytes: Buffer, original?: Buffer) {
    if (original && bytes.equals(original)) return bytes
    const staged = new UsbPdbContainer(bytes)
    const state = bytes.readUInt32LE(16)
    if (state === 0 && bytes.readUInt32LE(8) !== 20) return bytes
    ensure([1, 4, 5].includes(state), 'unsupported database state for publication')
    staged.activateExportHistory()
    staged.alignDictionaryNames()
    staged.reserveTrackSpace()
    const output = staged.toBuffer()
    const checked = new UsbPdbContainer(output)
    for (const type of checked.tableTypes()) checked.pageIndex(type)
    // The application stores intermediate mutations in state 1. An exported
    // file is handed to the player closed, with no pending writer.
    output.writeUInt32LE(5, 16)
    return output
  }
}
