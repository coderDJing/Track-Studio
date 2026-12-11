type AnlzSection = { kind: string; bytes: Buffer }
export type AnlzDocument = { header: Buffer; sections: AnlzSection[] }

export const parseUsbAnlz = (bytes: Buffer): AnlzDocument => {
  if (bytes.length < 12 || bytes.toString('ascii', 0, 4) !== 'PMAI')
    throw new Error('无效 ANLZ 文件')
  const headerLength = bytes.readUInt32BE(4)
  if (headerLength < 12 || headerLength > bytes.length || bytes.readUInt32BE(8) !== bytes.length) {
    throw new Error('ANLZ 文件长度不一致')
  }
  const sections: AnlzSection[] = []
  for (let offset = headerLength; offset < bytes.length;) {
    if (offset + 12 > bytes.length) throw new Error('ANLZ 区段头被截断')
    const headerSize = bytes.readUInt32BE(offset + 4)
    const size = bytes.readUInt32BE(offset + 8)
    if (headerSize < 12 || size < headerSize || offset + size > bytes.length) {
      throw new Error('ANLZ 区段长度不合法')
    }
    sections.push({
      kind: bytes.toString('ascii', offset, offset + 4),
      bytes: Buffer.from(bytes.subarray(offset, offset + size))
    })
    offset += size
  }
  return { header: Buffer.from(bytes.subarray(0, headerLength)), sections }
}

export const buildDocument = (document: AnlzDocument): Buffer => {
  const bytes = Buffer.concat([
    document.header,
    ...document.sections.map((section) => section.bytes)
  ])
  bytes.writeUInt32BE(bytes.length, 8)
  parseUsbAnlz(bytes)
  return bytes
}
