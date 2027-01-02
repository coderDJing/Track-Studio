import {
  catalogIndex,
  numberField as n,
  textField as s,
  type CatalogRow,
  type UsbCatalog
} from './usbCatalog'
import { nativeAlbumView } from './usbNativeAlbums'

const artistFields = [
  'artist_id_artist',
  'artist_id_composer',
  'artist_id_remixer',
  'artist_id_originalArtist'
]
const keys = ['artist', 'album', 'image'] as const
type Table = (typeof keys)[number]

function origin(row: CatalogRow) {
  const db = n(row, 'masterDbId')
  const id = n(row, 'masterContentId')
  return db > 0 && id > 0 ? db + '/' + id : ''
}

function ambiguousOrigins(c: UsbCatalog) {
  const seen = new Set<string>()
  const duplicate = new Set<string>()
  for (const row of c.content) {
    const key = origin(row)
    if (seen.has(key)) duplicate.add(key)
    seen.add(key)
  }
  return duplicate
}

function tables(device: UsbCatalog, sql: UsbCatalog, table: Table) {
  const key = table + '_id'
  return {
    key,
    device: catalogIndex(device[table], key),
    sql: catalogIndex(sql[table], key),
    fixed: new Set<number>(),
    needsPredecessor: new Set<number>(),
    missingCover: new Set<number>(),
    toDevice: new Map<number, number>(),
    toSql: new Map<number, number>()
  }
}

function numberedCover(id: number, prefix: 'a' | 'b') {
  const folder = String(1 + Math.floor(id / 20)).padStart(5, '0')
  return '/PIONEER/Artwork/' + folder + '/' + prefix + id + '.jpg'
}

// A native append can consume an ID that was previously SQL-only. In a chain
// A -> B -> C, the SQL record B still belongs to A, while Device Library B is
// an independent new record paired with C. Require a retained original at the
// head, no forks or cycles, and no ID with both a fixed and an aliased owner.
function verifiedChains(map: ReturnType<typeof tables>) {
  let reached = 0
  for (const [left, right] of map.toSql) {
    if (map.fixed.has(left) || map.fixed.has(right)) return false
    if (map.device.has(right) && !map.toSql.has(right)) return false
    if (map.toDevice.has(left)) continue
    if (map.needsPredecessor.has(left)) return false
    let id: number | undefined = left
    while (id !== undefined && map.toSql.has(id)) {
      reached++
      id = map.toSql.get(id)
    }
  }
  return reached === map.toSql.size
}

// A batch deletion can remove every overlapping SQL number at once. Only
// recognize the complete new suffix if both old high-water marks are still
// anchored by distinct, independently referenced a/b copies. The size
// difference measures the extra legacy copies retained by OneLibrary.
function verifiedCoverSuffix(map: ReturnType<typeof tables>) {
  const shift = map.sql.size - map.device.size
  const count = map.missingCover.size
  if (count < 2 || shift <= 0) return false
  let left = 0
  let right = 0
  for (const id of map.device.keys()) left = Math.max(left, id)
  for (const id of map.sql.keys()) right = Math.max(right, id)
  if (right - left !== shift) return false
  for (let i = 0; i < count; i++) {
    if (!map.missingCover.has(left - i) || map.toSql.get(left - i) !== right - i) return false
  }
  const lastDevice = left - count
  const lastSql = right - count
  const retained = (id: number) => {
    const alternate = map.toSql.get(id)
    if (!alternate || map.device.has(alternate) || alternate > lastSql) return false
    const device = map.device.get(id)
    const copy = map.sql.get(id)
    const peer = map.sql.get(alternate)
    return (
      device &&
      copy &&
      peer &&
      s(device, 'path') === numberedCover(id, 'a') &&
      s(copy, 'path') === numberedCover(id, 'a') &&
      s(peer, 'path') === numberedCover(id, 'b')
    )
  }
  return (
    shift < lastDevice &&
    map.toSql.get(shift) === lastSql &&
    retained(shift) &&
    retained(lastDevice)
  )
}

// The ordinary case has a surviving overlapping chain with the same shift.
// A numbered filename by itself is never sufficient.
function corroborateCoverNumbers(map: ReturnType<typeof tables>) {
  if (!map.missingCover.size) return true
  const offsets = new Set<number>()
  for (const [left, right] of map.toSql) {
    if (map.needsPredecessor.has(left) && map.toDevice.has(left) && right > left)
      offsets.add(right - left)
  }
  let missingShift = false
  for (const left of map.missingCover) {
    const right = map.toSql.get(left)!
    if (map.device.has(right)) return false
    if (!offsets.has(right - left)) missingShift = true
  }
  return !missingShift || (offsets.size === 0 && verifiedCoverSuffix(map))
}

/**
 * Some merged libraries retain the Device Library dictionaries in OneLibrary,
 * then link a second set of IDs to the same tracks. Compare proven aliases in
 * the device's ID space. Never persist the projection to the SQL library.
 */
export function deviceReferenceView(
  device: UsbCatalog,
  sql: UsbCatalog,
  original: UsbCatalog = sql
): UsbCatalog {
  const tracks = catalogIndex(device.content, 'content_id')
  let ambiguous: Set<string> | undefined
  const unique = (row: CatalogRow) => {
    ambiguous ??= new Set([...ambiguousOrigins(device), ...ambiguousOrigins(original)])
    return !ambiguous.has(origin(row))
  }
  const projectAlbums = nativeAlbumView(device, original, tracks, unique)
  if (projectAlbums) {
    const view = projectAlbums(original)
    sql = sql === original ? view : projectAlbums(sql)
    original = view
  }
  const links = {
    artist: tables(device, original, 'artist'),
    album: tables(device, original, 'album'),
    image: tables(device, original, 'image')
  }
  const pair = (table: Table, left: number, right: number): boolean => {
    const map = links[table]
    if (left === right) {
      if (left) map.fixed.add(left)
      return true
    }
    if (!left || !right) return false
    if (map.toDevice.has(right)) return map.toDevice.get(right) === left
    if (map.toSql.has(left)) return false
    const original = map.device.get(left)
    const copy = map.sql.get(left)
    const alternate = map.sql.get(right)
    if (!original || !alternate) return false
    if (table === 'image') {
      const path = s(original, 'path')
      const match = /^(\/PIONEER\/Artwork\/\d+\/)([ab])(\d+\.jpg)$/i.exec(path)
      if (!match) return false
      const peer = match[1] + (match[2].toLowerCase() === 'a' ? 'b' : 'a') + match[3]
      if (!copy || s(copy, 'path') !== path || s(alternate, 'path') !== peer) {
        if (path !== numberedCover(left, 'a') || s(alternate, 'path') !== numberedCover(right, 'b'))
          return false
        if (copy) map.needsPredecessor.add(left)
        else map.missingCover.add(left)
      }
    } else {
      if (!copy) return false
      const name = s(original, 'name')
      if (!name || name !== s(alternate, 'name')) return false
      if (name !== s(copy, 'name')) map.needsPredecessor.add(left)
      if (table === 'album') {
        const artist = n(original, 'artist_id')
        if (artist !== n(copy, 'artist_id')) map.needsPredecessor.add(left)
        if (!pair('artist', artist, n(alternate, 'artist_id'))) return false
      }
    }
    map.toDevice.set(right, left)
    map.toSql.set(left, right)
    return true
  }

  // Learn the ID pairs before applying any edits. A tag edit must not create
  // an alias or invalidate the previously verified links on unrelated songs.
  for (const row of original.content) {
    const prior = tracks.get(n(row, 'content_id'))
    if (!prior) continue
    const compare = (key: string, table: Table) => {
      const left = n(prior, key)
      const right = n(row, key)
      if (left === right) return pair(table, left, right)
      const source = origin(prior)
      const path = s(prior, 'path')
      if (!path || path !== s(row, 'path') || !source || source !== origin(row)) return false
      if (!unique(row)) return false
      return pair(table, left, right)
    }
    if (
      !artistFields.every((key) => compare(key, 'artist')) ||
      !compare('album_id', 'album') ||
      !compare('image_id', 'image')
    )
      return sql
  }
  if (!keys.some((table) => links[table].toDevice.size)) return sql
  // Removing the last track of an artist or album leaves both dictionary
  // rows in place. A proven alias A -> B can then end at an unreferenced
  // device row B. Reconnect B -> C only for a unique, unused later SQL row.
  // Never create a new chain from a name, or treat two covers as equivalent.
  for (const table of ['artist', 'album'] as const) {
    const map = links[table]
    if (!map.toDevice.size) continue
    // The previous owner may have disappeared instead of the new one.
    // Verify its retained primary in both dictionaries before restoring
    // an incoming edge to a currently referenced, overlapping number.
    const primary = new Map<string, number>()
    for (const [id, row] of map.device) {
      if (map.fixed.has(id) || map.toSql.has(id)) continue
      const original = map.sql.get(id)
      const name = s(row, 'name')
      if (!original || !name || s(original, 'name') !== name) continue
      const artist = table === 'album' ? n(row, 'artist_id') : 0
      if (table === 'album' && artist !== n(original, 'artist_id')) continue
      const owner = links.artist.toSql.get(artist) ?? artist
      const key = JSON.stringify([name, owner])
      primary.set(key, primary.has(key) ? 0 : id)
    }
    const unused = new Map<string, number>()
    const label = (r: CatalogRow) =>
      JSON.stringify([s(r, 'name'), table === 'album' ? n(r, 'artist_id') : 0])
    for (const target of map.needsPredecessor) {
      if (map.toDevice.has(target)) continue
      const id = primary.get(label(map.sql.get(target)!))
      if (!id || id >= target || !pair(table, id, target)) return sql
    }
    for (const [id, row] of map.sql) {
      if (map.fixed.has(id) || map.toDevice.has(id) || !s(row, 'name')) continue
      const key = label(row)
      unused.set(key, unused.has(key) ? 0 : id)
    }
    // Map iteration also processes successors just proven by pair().
    for (const left of map.toDevice.keys()) {
      const row = map.device.get(left)
      if (!row || map.toSql.has(left) || map.fixed.has(left)) continue
      const artist = table === 'album' ? n(row, 'artist_id') : 0
      const owner = links.artist.toSql.get(artist) ?? artist
      const right = unused.get(JSON.stringify([s(row, 'name'), owner]))
      if (!right || right <= left || map.toDevice.has(right) || !pair(table, left, right))
        return sql
    }
  }
  if (!corroborateCoverNumbers(links.image) || keys.some((table) => !verifiedChains(links[table])))
    return sql
  const project = (row: CatalogRow, key: string, table: Table) => {
    const id = links[table].toDevice.get(n(row, key))
    if (id !== undefined) row[key] = id
  }
  const result = { ...sql }
  for (const table of keys) {
    const { toDevice, key, sql: before } = links[table]
    if (original !== sql && toDevice.size) {
      const after = catalogIndex(sql[table], key)
      const fields =
        table === 'image' ? ['path'] : table === 'album' ? ['name', 'artist_id'] : ['name']
      for (const [alternate, primary] of toDevice) {
        for (const id of [alternate, primary]) {
          const previous = before.get(id)
          const current = after.get(id)
          if (!previous && !current && links[table].missingCover.has(id)) continue
          if (!previous || !current || fields.some((field) => current[field] !== previous[field]))
            throw new Error('双库关联记录在编辑期间发生变化 ' + table)
        }
      }
    }
    result[table] = sql[table].filter((row) => !toDevice.has(n(row, key)))
  }
  result.album = result.album.map((row) => {
    const copy = { ...row }
    project(copy, 'artist_id', 'artist')
    return copy
  })
  // Restore intermediate Device Library rows only after projecting album artists.
  // Their artist IDs are already in the correct namespace.
  for (const table of keys) {
    const map = links[table]
    for (const id of map.toSql.keys()) {
      if (map.toDevice.has(id) || map.missingCover.has(id))
        result[table].push({ ...map.device.get(id)! })
    }
  }
  result.content = sql.content.map((row) => {
    const copy = { ...row }
    for (const key of artistFields) project(copy, key, 'artist')
    project(copy, 'album_id', 'album')
    project(copy, 'image_id', 'image')
    return copy
  })
  return result
}
