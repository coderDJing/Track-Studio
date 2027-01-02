import { UsbPdbContainer, type UsbPdbRow } from './usbPdbContainer'
import type { UsbCatalog } from './usbCatalog'

/**
 * These settings contain column IDs, never track IDs. Menu layout corroborated
 * by https://github.com/vynulldev/vynull/blob/main/pdb/defaults.go.
 * Type 18's category/pointer shapes were compared across rekordcrate's empty
 * export and fragmede's 1-track/12-track exports. vynull corroborates column
 * flags and order bytes; unknown category/pointer shapes still block deletion.
 * https://github.com/Holzhaus/rekordcrate/tree/main/data/complete_export/empty
 * https://github.com/fragmede/rekordbox-pdb/tree/main/tests/data
 */
const MENU_POINTERS = new Map<number, number>([
  [1, 1],
  [2, 2],
  [3, 3],
  [4, 4],
  [5, 6],
  [6, 7],
  [7, 8],
  [8, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [13, 15],
  [14, 19],
  [15, 20],
  [16, 21],
  [17, 5],
  [18, 23],
  [19, 22],
  [20, 18],
  [22, 27],
  [24, 17],
  [27, 26]
])

const COLUMN_DEFAULTS = new Map<number, [number, number]>([
  [1, [6, 1]],
  [21, [7, 1]],
  [14, [8, 1]],
  [8, [9, 1]],
  [9, [10, 1]],
  [10, [11, 1]],
  [15, [13, 1]],
  [13, [15, 1]],
  [23, [16, 1]],
  [22, [17, 1]],
  [25, [0, 0x100]],
  [26, [1, 0x200]],
  [2, [2, 0x300]],
  [3, [3, 0x400]],
  [5, [4, 0x500]],
  [6, [5, 0x600]],
  [11, [12, 0x700]]
])

export const isKnownUsbPdbSettingsTable = (db: UsbPdbContainer, type: number): boolean => {
  if (type !== 17 && type !== 18) return false
  const columnIds = new Set(
    db
      .rows(16)
      .filter((row) => {
        const kind = db.u16(row, 2)
        return kind >= 0x80 && kind <= 0xaa
      })
      .map((row) => db.u16(row, 0))
  )
  const seen = new Set<number>()
  return db.rows(type).every((row) => {
    if (row.end - row.offset !== 8) return false
    const id = db.u16(row, 0)
    if (!columnIds.has(id) || seen.has(id)) return false
    seen.add(id)
    if (type === 18) {
      const expected = COLUMN_DEFAULTS.get(id)
      return (
        !!expected &&
        db.u16(row, 2) === expected[0] &&
        db.u8(row, 4) <= 2 &&
        db.u8(row, 5) <= columnIds.size &&
        db.u16(row, 6) === 0
      )
    }
    const flags = db.u8(row, 4)
    const expectedFlag =
      id === 2
        ? 2
        : id === 3
          ? 3
          : id === 4
            ? 1
            : id === 5
              ? 5
              : id === 14
                ? 4
                : id === 15
                  ? 6
                  : 0x63
    // rekordcrate models visibility as Unknown(u8) for undocumented states;
    // preserve it without mistaking it for a track reference.
    return db.u16(row, 2) === MENU_POINTERS.get(id) && flags === expectedFlag
  })
}

export const readUsbPdbExportMetadata = (db: UsbPdbContainer, row: UsbPdbRow) => {
  db.requireRowBytes(row, 0, 31)
  const unsupported = 'Cannot edit USB DeviceSQL database: unsupported export metadata layout'
  const versionOffset = db.u8(row, 23)
  const nameOffset = db.u8(row, 24)
  if (
    db.u16(row, 0) !== 0x280 ||
    db.u32(row, 8) !== 0 ||
    versionOffset !== 25 ||
    !(
      nameOffset === 30 ||
      (nameOffset === 32 && db.u16(row, 30) === 0 && [0x40, 0x90].includes(db.u8(row, 32)))
    )
  ) {
    throw new Error(unsupported)
  }
  const createdDate = db.string(row, 12)
  const dbVersion = db.string(row, versionOffset)
  const deviceName = db.string(row, nameOffset)
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(createdDate) ||
    dbVersion !== '1000' ||
    deviceName.includes('\0')
  ) {
    throw new Error(unsupported)
  }
  return { createdDate, dbVersion, deviceName }
}

// A previous writer decoded flags=2 (visible and selected) as hidden, while
// retaining the nonzero position. Another wrote the selection in the last word.
// Require agreement of every other setting and both independent SQL snapshots.
// This is only called for an already changing, managed Device Library.
export function alignVerifiedUsbSort(
  bytes: Buffer,
  one: UsbCatalog | undefined,
  base: UsbCatalog | undefined
): Buffer {
  if (
    !Array.isArray(one?.sort) ||
    !Array.isArray(base?.sort) ||
    one.sort.length !== COLUMN_DEFAULTS.size ||
    base.sort.length !== one.sort.length
  )
    return bytes
  const selected = one.sort.filter((item) => item.isSelectedAsSubColumn === 1)
  if (selected.length !== 1 || selected[0].isVisible !== 1) return bytes
  const db = new UsbPdbContainer(bytes)
  if (!db.hasTable(18) || !db.hasTable(16)) return bytes
  const rows = db.rows(18)
  if (rows.length !== one.sort.length) return bytes
  const seen = new Set<number>()
  const order = new Set<number>()
  let change: UsbPdbRow | undefined
  for (const row of rows) {
    if (row.end - row.offset !== 8) return bytes
    const id = db.u16(row, 2)
    const menu = db.u16(row, 0)
    if (seen.has(id) || COLUMN_DEFAULTS.get(menu)?.[0] !== id) return bytes
    seen.add(id)
    const live = one.sort.find((item) => item.sort_id === id)
    const saved = base.sort.find((item) => item.sort_id === id)
    const position = db.u8(row, 5)
    if (
      !live ||
      !saved ||
      live.menuItem_id !== menu ||
      saved.menuItem_id !== menu ||
      live.sequenceNo !== position ||
      saved.sequenceNo !== position ||
      live.isVisible !== Number(position > 0) ||
      live.isVisible !== saved.isVisible ||
      live.isSelectedAsSubColumn !== saved.isSelectedAsSubColumn ||
      (live.isSelectedAsSubColumn !== 0 && live.isSelectedAsSubColumn !== 1)
    )
      return bytes
    if (position) {
      if (order.has(position)) return bytes
      order.add(position)
    }
    const flags = db.u8(row, 4)
    const extra = db.u16(row, 6)
    if (live.isSelectedAsSubColumn === 1) {
      if (!((flags === 1 && extra === 0) || (flags === 0 && extra === 1))) return bytes
      change = row
    } else if (flags !== Number(!position) || extra !== 0) return bytes
  }
  if (!change || Math.max(...order) !== order.size) return bytes
  db.patchU32(change, 4, 2 | (db.u8(change, 5) << 8))
  if (!isKnownUsbPdbSettingsTable(db, 18)) return bytes
  return db.toBuffer()
}
