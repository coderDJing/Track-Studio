type Atom = { type: string; raw: Buffer; data: Buffer }
type Tag = { name: string; data: Buffer }

const descriptions = new Map([
  ['markers', 'Serato Markers_'],
  ['markersv2', 'Serato Markers2'],
  ['beatgrid', 'Serato BeatGrid'],
  ['overview', 'Serato Overview']
])
const invalid = () => new Error('M4A 元数据结构无效，无法保留原有标签。')

function atoms(buffer: Buffer): Atom[] {
  const result: Atom[] = []
  for (let pos = 0; pos < buffer.length;) {
    if (buffer.length - pos < 8) throw invalid()
    const size = buffer.readUInt32BE(pos)
    const header = size === 1 ? 16 : 8
    if (buffer.length - pos < header) throw invalid()
    const length =
      size === 1 ? Number(buffer.readBigUInt64BE(pos + 8)) : size || buffer.length - pos
    if (!Number.isSafeInteger(length) || length < header || length > buffer.length - pos)
      throw invalid()
    const raw = buffer.subarray(pos, pos + length)
    result.push({ type: raw.toString('latin1', 4, 8), data: raw.subarray(header), raw })
    pos += length
  }
  return result
}

function atom(type: string, ...parts: Buffer[]) {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(8 + parts.reduce((len, part) => len + part.length, 0))
  header.write(type, 4, 'latin1')
  return Buffer.concat([header, ...parts])
}

function only(list: Atom[], type: string) {
  const matches = list.filter((a) => a.type === type)
  if (matches.length > 1) throw invalid()
  return matches[0]
}

function replace(list: Atom[], original: Atom | undefined, next: Buffer) {
  return original
    ? list.map((a) => (a === original ? next : a.raw))
    : [...list.map((a) => a.raw), next]
}

export function unpackSeratoMp4Tag(value: string, name: string) {
  const base64 = value.replace(/\s/g, '')
  const bytes = Buffer.from(base64.length % 4 === 1 ? base64 + 'A' : base64, 'base64')
  const header = Buffer.from('application/octet-stream\0\0' + name + '\0')
  if (!bytes.subarray(0, header.length).equals(header)) throw invalid()
  return bytes.subarray(header.length)
}

export function writeSeratoMp4Tags(
  input: Buffer,
  buildTags: (modern?: Buffer, legacy?: Buffer) => Tag[]
) {
  const top = atoms(input)
  const moov = only(top, 'moov')
  if (!moov || !top.some((a) => a.type === 'mdat') || top.some((a) => a.type === 'moof'))
    throw invalid()
  const movie = atoms(moov.data)
  if (movie.some((a) => a.type === 'mvex')) throw invalid()
  const udta = only(movie, 'udta')
  const user = udta ? atoms(udta.data) : []
  const meta = only(user, 'meta')
  const version = Buffer.alloc(4)
  if (meta && !meta.data.subarray(0, 4).equals(version)) throw invalid()
  const metadata = meta ? atoms(meta.data.subarray(4)) : []
  const handler = only(metadata, 'hdlr')
  if (handler && handler.data.toString('ascii', 8, 12) !== 'mdir') throw invalid()
  const ilst = only(metadata, 'ilst')
  const items = ilst ? atoms(ilst.data) : []
  const serato = new Map<string, { item: Atom; value: Buffer }>()
  for (const item of items) {
    if (item.type !== '----') continue
    const parts = atoms(item.data)
    if (only(parts, 'mean')?.data.subarray(4).toString() !== 'com.serato.dj') continue
    const key = only(parts, 'name')?.data.subarray(4).toString()
    const name = key && descriptions.get(key)
    if (!name) continue
    const data = only(parts, 'data')
    if (!data || data.data.length < 8 || serato.has(name)) throw invalid()
    serato.set(name, {
      item,
      value: unpackSeratoMp4Tag(data.data.subarray(8).toString('ascii'), name)
    })
  }
  const tags = buildTags(serato.get('Serato Markers2')?.value, serato.get('Serato Markers_')?.value)
  const updated = new Map<Atom, Buffer>()
  const added: Buffer[] = []
  for (const tag of tags) {
    const key = Array.from(descriptions).find(([, name]) => name === tag.name)?.[0]
    if (!key) throw invalid()
    const old = serato.get(tag.name)
    if (old?.value.equals(tag.data)) continue
    const data = Buffer.concat([
      Buffer.from('application/octet-stream\0\0' + tag.name + '\0'),
      tag.data
    ])
    const text = data
      .toString('base64')
      .replace(/=+$/, '')
      .match(/.{1,72}/g)!
      .join('\n')
    const dataHeader = Buffer.alloc(8)
    dataHeader.writeUInt32BE(1)
    const nextData = atom('data', dataHeader, Buffer.from(text))
    if (old) {
      const parts = atoms(old.item.data)
      updated.set(old.item, atom('----', ...replace(parts, only(parts, 'data'), nextData)))
    } else
      added.push(
        atom(
          '----',
          atom('mean', version, Buffer.from('com.serato.dj')),
          atom('name', version, Buffer.from(key)),
          nextData
        )
      )
  }
  if (!added.length && !updated.size) return input
  const list = atom('ilst', ...items.map((item) => updated.get(item) ?? item.raw), ...added)
  const metaParts = replace(metadata, ilst, list)
  if (!handler)
    metaParts.unshift(atom('hdlr', Buffer.alloc(8), Buffer.from('mdirappl'), Buffer.alloc(9)))
  const nextMeta = atom('meta', version, ...metaParts)
  const nextUdta = atom('udta', ...replace(user, meta, nextMeta))
  const nextMovie = atom('moov', ...replace(movie, udta, nextUdta))
  if (top.at(-1) === moov || nextMovie.length === moov.raw.length)
    return Buffer.concat(replace(top, moov, nextMovie))
  // Keep media and every chunk offset in place when a front-loaded movie header grows.
  const free = Buffer.alloc(moov.raw.length)
  free.writeUInt32BE(free.length)
  free.write('free', 4)
  const fixed = replace(top, moov, free)
  const last = top.at(-1)!
  if (!last.raw.readUInt32BE(0)) {
    fixed[fixed.length - 1] = Buffer.from(last.raw)
    fixed[fixed.length - 1].writeUInt32BE(last.raw.length)
  }
  return Buffer.concat([...fixed, nextMovie])
}
