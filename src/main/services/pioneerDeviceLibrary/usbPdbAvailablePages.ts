/**
 * Free-page directory in the first page of a DeviceSQL table.
 *
 * Cells describe reusable space, not the linked list of data pages. A page
 * retired in this transaction must not become an allocation candidate until
 * the next transaction. The high water mark includes consumed cells.
 */
const PAGE = 4096
const EMPTY = 0x1ffffff8
const NONE = 0x1fff

const check = (condition: boolean, detail: string) => {
  if (!condition) throw new Error('Invalid USB DeviceSQL page index: ' + detail)
}

export type DevicePageAddress = { index: number; isIndex: boolean }

export class UsbPdbAvailablePages {
  private readonly start: number
  private readonly capacity: number
  private extent: number
  private readonly active = new Map<number, number>()
  private readonly changed = new Set<number>()
  private dirty = false
  private firstFree: number

  constructor(
    private readonly view: () => Buffer,
    pages: readonly DevicePageAddress[]
  ) {
    const data = view()
    this.start = pages[0].index * PAGE
    const at = this.start
    const addresses = new Set(pages.filter((p) => !p.isIndex).map((p) => p.index))
    this.capacity = data.readUInt16LE(at + 36)
    this.extent = data.readUInt16LE(at + 38)
    check(
      pages[0].isIndex &&
        data[at + 27] === 0x64 &&
        pages.length === addresses.size + 1 &&
        data.readUInt32LE(at + 40) === pages[0].index &&
        data.readUInt32LE(at + 44) === (pages[1]?.index ?? 0x03ffffff) &&
        data.readUInt32LE(at + 48) === 0x03ffffff &&
        this.capacity > 0 &&
        60 + this.capacity * 4 <= PAGE &&
        this.extent <= this.capacity,
      'unsupported directory layout'
    )
    const pending: number[] = []
    let occupied = 0
    for (let i = 0; i < this.extent; i++) {
      const value = data.readUInt32LE(this.cell(i))
      if (value === EMPTY) continue
      const flag = value & 7
      const page = value >>> 3
      check([0, 3, 5].includes(flag) && addresses.has(page), 'invalid cell ' + i)
      occupied++
      if (flag) pending.push(i)
      if (flag !== 5) {
        check(!this.active.has(page), 'duplicate page ' + page)
        this.active.set(page, i)
      }
    }
    check(occupied === data.readUInt16LE(at + 56), 'incorrect live count')
    const events = data.readUInt16LE(at + 32) & 0x3fff
    const first = data.readUInt16LE(at + 34) & 0x3fff
    check(
      pending.length
        ? events === pending.length && first === pending[0]
        : events === NONE && first === NONE,
      'invalid pending events'
    )
    // Commit the previous transaction on our private buffer only.
    for (const i of pending) {
      const offset = this.cell(i)
      const value = data.readUInt32LE(offset)
      data.writeUInt32LE((value & 7) === 5 ? EMPTY : value & ~7, offset)
    }
    this.firstFree = this.findFree(0)
    if (pending.length || data.readUInt16LE(at + 58) !== this.firstFree) this.dirty = true
  }

  private cell(index: number) {
    return this.start + 60 + index * 4
  }

  private findFree(from: number) {
    for (let i = from; i < this.extent; i++)
      if (this.view().readUInt32LE(this.cell(i)) === EMPTY) return i
    return NONE
  }

  *candidates(start = 0) {
    for (const [page, cell] of this.active)
      if (cell >= start && !this.changed.has(cell)) yield { page, cell }
    if (!start) return
    for (const [page, cell] of this.active)
      if (cell < start && !this.changed.has(cell)) yield { page, cell }
  }

  reused() {
    // A tombstone scan that supplied a slot updates the directory's
    // transaction even if other holes keep the page in its original cell.
    this.dirty = true
  }

  register(page: number) {
    if (this.active.has(page)) return
    check(page > 0 && page < 0x03ffffff, 'page number overflow')
    const i = this.firstFree === NONE ? this.extent : this.firstFree
    const data = this.view()
    check(i < this.capacity && data.readUInt32LE(this.cell(i)) === EMPTY, 'no safe index slot')
    if (i === this.extent) this.extent++
    data.writeUInt32LE((page << 3) | 3, this.cell(i))
    this.active.set(page, i)
    this.changed.add(i)
    this.firstFree = this.findFree(i + 1)
    this.dirty = true
  }

  consume(page: number) {
    const i = this.active.get(page)
    if (i === undefined || this.changed.has(i))
      throw new Error('Invalid USB DeviceSQL page index: unavailable slot')
    this.view().writeUInt32LE((page << 3) | 5, this.cell(i))
    this.active.delete(page)
    this.changed.add(i)
    this.dirty = true
  }

  finish() {
    if (!this.dirty) return
    const data = this.view()
    const at = this.start
    const events = this.changed.size
    const word = (data.readUInt32LE(at + 32) & 0xc000c000) >>> 0
    const first = events ? Math.min(...this.changed) : NONE
    data.writeUInt32LE((word | (first << 16) | (events || NONE)) >>> 0, at + 32)
    data.writeUInt16LE(this.extent, at + 38)
    let occupied = 0
    for (let i = 0; i < this.extent; i++) if (data.readUInt32LE(this.cell(i)) !== EMPTY) occupied++
    data.writeUInt16LE(occupied, at + 56)
    data.writeUInt16LE(this.firstFree, at + 58)
    data.copy(data, at + 16, 20, 28)
  }
}
