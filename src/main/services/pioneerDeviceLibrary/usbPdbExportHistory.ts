/** Table 19 is the export count log, separate from player histories (11/12).
 * The template carries a blank label. Each update replaces the live row.
 * The device name allocation is independent of the date and version strings.
 */
export function exportHistoryRecord(count: number, date: Buffer, label: Buffer) {
  if (date.length !== 11 || date[0] !== 23 || !label.length) {
    throw new Error('设备创建日期或名称格式无效')
  }
  const start = label[0] & 1 ? 30 : 32
  const record = Buffer.alloc(36 + Math.ceil(label.length / 4) * 4)
  record.writeUInt32LE(0x280)
  record.writeUInt32LE(count, 4)
  date.copy(record, 12)
  record[23] = 25
  record[24] = start
  // DeviceSQL stays at 1000 even with a OneLibrary property version of 10000.
  record[25] = 11
  record.write('1000', 26, 'ascii')
  label.copy(record, start)
  return record
}

/** Only expand the exact one-row layout. Never treat a surviving row in a
 * previously used, wrapped or multi-page log as a fresh template. */
export function singleExportHistory(data: Buffer, label: Buffer) {
  const start = data[24]
  if (
    data.length < 40 ||
    data.readUInt32LE(0) !== 0x280 ||
    data.readUInt32LE(8) !== 0 ||
    data[12] !== 23 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(data.toString('latin1', 13, 23)) ||
    data[23] !== 25 ||
    !(start === 30 || (start === 32 && !(label[0] & 1) && data.readUInt16LE(30) === 0)) ||
    data[25] !== 11 ||
    data.toString('latin1', 26, 30) !== '1000' ||
    !data.subarray(start + label.length).every((v) => v === 0)
  )
    return
  const date = data.subarray(12, 23)
  const initial = exportHistoryRecord(0, date, Buffer.from([3]))
  const active = exportHistoryRecord(0, date, label)
  // Also recognize the previous single end-alignment rule.
  const old = Math.ceil((start + label.length + 7) / 4) * 4
  if (data.length !== active.length && data.length !== old) return
  return { initial, active }
}
