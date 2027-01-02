const PAGE = 4096
const NONE = 0x1fff

export type UsbPlaylistEventIssue = {
  table: number
  page: number
  stored: number
  first: number
  count: number
  canRepair: boolean
}

/** Caller has validated the complete page chain, slot directory and live bitmap. */
export function inspectPlaylistEvents(
  bytes: Buffer,
  table: number,
  page: number
): UsbPlaylistEventIssue | undefined {
  if (table !== 7 && table !== 8) return
  const start = page * PAGE
  const slots = bytes.readUIntLE(start + 24, 3) & 0x1fff
  const count = bytes.readUInt16LE(start + 32)
  const stored = bytes.readUInt16LE(start + 34)
  if (!count && stored === NONE) return
  let first = NONE
  let written = 0
  let liveOnly = true
  for (let i = 0; i < slots; i += 16) {
    const end = start + PAGE - (i / 16) * 36
    const mask = bytes.readUInt16LE(end - 2)
    if (!mask) continue
    const lowest = 31 - Math.clz32(mask & -mask)
    if (first === NONE) first = i + lowest
    if (mask & ~bytes.readUInt16LE(end - 4)) liveOnly = false
    for (let bits = mask; bits; bits &= bits - 1) written++
  }
  const expected = written || NONE
  if ((count & 0x3fff) === expected && (stored & 0x3fff) === first) return
  // Only the old in-place playlist writer's exact signature is unambiguous.
  // Never infer missing bits, fix pending deletes or change the sequence number.
  const canRepair =
    written > 0 &&
    count === written &&
    stored === slots &&
    first < slots &&
    liveOnly &&
    [0x24, 0x34].includes(bytes[start + 27]) &&
    [1, 4, 5].includes(bytes.readUInt32LE(16))
  return { table, page, stored, first, count, canRepair }
}

/** Rebuild only the low event fields. A write withdrawn within the same transaction
 * no longer contributes either the first slot or the event count. */
export function finishPageEvents(data: Buffer, page: number) {
  const start = page * PAGE
  const slots = data.readUIntLE(start + 24, 3) & 0x1fff
  let first = NONE
  let count = 0
  for (let i = 0; i < slots; i += 16) {
    const mask = data.readUInt16LE(start + PAGE - (i / 16) * 36 - 2)
    if (!mask) continue
    if (first === NONE) first = i + 31 - Math.clz32(mask & -mask)
    for (let bits = mask; bits; bits &= bits - 1) count++
  }
  const flags = data.readUInt32LE(start + 32) & 0xc000c000
  data.writeUInt32LE((flags | (first << 16) | (count || NONE)) >>> 0, start + 32)
}
