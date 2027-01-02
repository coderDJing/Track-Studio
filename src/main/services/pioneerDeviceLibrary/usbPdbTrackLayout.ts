/**
 * The heap stores compact strings, but a record's allocation budgets a separate
 * four-byte boundary for EACH framed string. A single alignment at the end of
 * the concatenated record is insufficient. See the allocation table in
 * https://github.com/fragmede/rekordbox-pdb/blob/main/FORMAT.md
 */
const TEXT_COUNT = 21
const FIXED = 94
const TEXT_START = FIXED + TEXT_COUNT * 2
const align4 = (size: number) => Math.ceil(size / 4) * 4
const MAX_RECORD = 4096 - 40 - 6

function checkSize(length: number) {
  if (length > MAX_RECORD) throw new Error('PDB 曲目记录超出单页安全容量，已取消写入以保护 U 盘')
}

export function packDeviceTrack(head: Buffer, strings: readonly Buffer[]) {
  if (head.length !== FIXED || strings.length !== TEXT_COUNT || strings.some((s) => !s.length)) {
    throw new Error('PDB 曲目头部或字符串数量无效')
  }
  const capacity = strings.reduce((size, part) => size + align4(part.length), TEXT_START + 4)
  checkSize(capacity)
  const record = Buffer.alloc(capacity)
  head.copy(record)
  let cursor = TEXT_START
  for (const [i, part] of strings.entries()) {
    if (!(part[0] & 1)) cursor = align4(cursor)
    record.writeUInt16LE(cursor, FIXED + i * 2)
    part.copy(record, cursor)
    cursor += part.length
  }
  return record
}

export function packDeviceDictionary(prefix: Buffer, name: Buffer) {
  if (![10, 22].includes(prefix.length) || !name.length) throw new Error('设备字典记录头无效')
  const offset = name[0] & 1 ? prefix.length : align4(prefix.length)
  const record = Buffer.alloc(align4(prefix.length) + align4(name.length) + 4)
  prefix.copy(record)
  record[prefix.length - 1] = offset
  name.copy(record, offset)
  return record
}

/** Earlier generated artist and album records always had eight spare bytes
 * and placed even long strings immediately after their one-byte pointer.
 * Move only that known layout. Opaque padding, other headers or a short
 * allocation are insufficient evidence for an in-place change. */
export function alignedDictionaryRecord(record: Buffer, type: 2 | 3, slot: number) {
  const prefix = type === 2 ? 10 : 22
  if (record.length <= prefix || record[prefix - 1] !== prefix || record[prefix] & 1) return
  const expected = type === 2 ? 0x60 : 0x80
  if (
    record.length < prefix + 4 ||
    record.readUInt32LE() !== ((slot << 21) | expected) >>> 0 ||
    record[prefix - 2] !== 3 ||
    ![0x40, 0x90].includes(record[prefix]) ||
    record[prefix + 3] !== 0
  )
    throw new Error('设备字典长文本布局无法确认')
  const length = record.readUInt16LE(prefix + 1)
  const end = prefix + length
  if (
    length < 4 ||
    (record[prefix] === 0x90 && length % 2) ||
    record.length !== align4(end) + 8 ||
    record.subarray(end).some((byte) => byte !== 0)
  )
    throw new Error('设备字典长文本边界无法确认')
  const result = Buffer.alloc(record.length)
  record.copy(result, 0, 0, prefix)
  result[prefix - 1] = align4(prefix)
  record.copy(result, align4(prefix), prefix, end)
  return result
}

/**
 * Accept native slots with excess capacity (including remnants of an older
 * record). Recognize the old compact writer only if EVERY pointer, frame and
 * final padding byte agrees with its layout. Never guess where a string ends.
 */
export function inspectDeviceTrackLayout(record: Buffer) {
  if (record.length < TEXT_START || record.readUInt16LE(0) !== 0x24)
    throw new Error('设备曲目记录的布局无法确认')
  let cursor = TEXT_START
  let capacity = TEXT_START + 4
  let compact = true
  for (let i = 0; i < TEXT_COUNT; i++) {
    const offset = record.readUInt16LE(FIXED + i * 2)
    if (offset < cursor || offset >= record.length) throw new Error('PDB 曲目字符串位置无效')
    const kind = record[offset]
    let length: number
    if (kind & 1) {
      length = kind >>> 1
      if (!length) throw new Error('PDB 曲目短字符串长度无效')
    } else {
      if ((kind !== 0x40 && kind !== 0x90) || offset + 4 > record.length || offset % 4)
        throw new Error('PDB 曲目长字符串头无效')
      length = record.readUInt16LE(offset + 1)
      if (length < 4 || (kind === 0x90 && length % 2)) throw new Error('PDB 曲目长字符串长度无效')
      cursor = align4(cursor)
    }
    if (offset !== cursor) compact = false
    cursor = offset + length
    if (cursor > record.length) throw new Error('PDB 曲目字符串超出记录边界')
    capacity += align4(length)
  }
  if (record.length < capacity) {
    if (!compact || record.length !== align4(cursor) || record.subarray(cursor).some((v) => v))
      throw new Error('设备曲目记录空间不足且不符合已知布局，已停止写入')
    checkSize(capacity)
  }
  return { capacity, used: cursor }
}
