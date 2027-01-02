import {
  catalogIndex,
  numberField as n,
  textField as s,
  type CatalogRow,
  type UsbCatalog
} from './usbCatalog'

function sameTrack(a: CatalogRow, b: CatalogRow) {
  return (
    ['masterDbId', 'masterContentId', 'fileSize'].every(
      (k) => n(a, k) > 0 && n(a, k) === n(b, k)
    ) && ['path', 'analysisDataFilePath'].every((k) => s(a, k) && s(a, k) === s(b, k))
  )
}

function numberedCopy(first: CatalogRow, second: CatalogRow) {
  const path = s(first, 'path')
  const dot = path.lastIndexOf('.')
  const copy = s(second, 'path')
  return (
    dot > path.lastIndexOf('/') &&
    copy.startsWith(path.slice(0, dot)) &&
    copy.endsWith(path.slice(dot)) &&
    /^-[1-9]\d*$/.test(copy.slice(dot, copy.length - (path.length - dot))) &&
    n(first, 'masterDbId') !== n(second, 'masterDbId') &&
    n(first, 'fileSize') === n(second, 'fileSize') &&
    n(first, 'length') === n(second, 'length')
  )
}

// Native import of a numbered copy from another collection can reuse an album
// in SQL but allocate a new, artist-less album in the PDB. Each such reuse
// advances only the PDB allocator. Prove the whole run before projecting IDs.
export function nativeAlbumView(
  device: UsbCatalog,
  original: UsbCatalog,
  tracks: Map<number, CatalogRow>,
  unique: (row: CatalogRow) => boolean
) {
  const grouped = new Map<number, CatalogRow[]>()
  const album = (row: CatalogRow) => n(row, 'album_id')
  const prior = (row: CatalogRow) => tracks.get(n(row, 'content_id'))
  for (const row of original.content) {
    const peer = prior(row)
    if (!peer || album(peer) <= album(row)) continue
    const list = grouped.get(album(peer)) ?? []
    list.push(row)
    grouped.set(album(peer), list)
  }
  if (!grouped.size) return
  const pdb = catalogIndex(device.album, 'album_id')
  const sql = catalogIndex(original.album, 'album_id')
  const order = [...grouped.keys()].sort((a, b) => a - b)
  const start = order[0]
  const reused = new Set<number>()
  const byTrack = new Map<number, number>()
  const fixed = new Map<number, CatalogRow[]>()
  for (const row of original.content) {
    const peer = prior(row)
    if (!peer || album(peer) !== album(row) || !album(row)) continue
    const list = fixed.get(album(row)) ?? []
    list.push(row)
    fixed.set(album(row), list)
  }
  let next = start
  for (const [i, id] of order.entries()) {
    const rows = grouped.get(id)!
    const key = album(rows[0])
    const left = pdb.get(id)
    const right = sql.get(key)
    if (
      id !== start + i ||
      fixed.has(id) ||
      !left ||
      !right ||
      !key ||
      !s(left, 'name') ||
      s(left, 'name') !== s(right, 'name') ||
      n(left, 'artist_id') ||
      n(left, 'image_id') ||
      n(right, 'image_id') ||
      n(left, 'isComplation') !== n(right, 'isComplation')
    )
      return
    for (const row of rows) {
      if (album(row) !== key || !unique(row) || !sameTrack(prior(row)!, row)) return
      byTrack.set(n(row, 'content_id'), id)
    }
    if (key >= start) {
      if (key !== next || n(right, 'artist_id')) return
      next++
      continue
    }
    const anchor = pdb.get(key)
    const artist = n(right, 'artist_id')
    if (
      !anchor ||
      reused.has(key) ||
      !artist ||
      n(anchor, 'artist_id') !== artist ||
      s(anchor, 'name') !== s(right, 'name') ||
      !rows.every(
        (row) =>
          n(row, 'artist_id_artist') === artist &&
          fixed
            .get(key)
            ?.some(
              (old) =>
                n(old, 'artist_id_artist') === artist &&
                unique(old) &&
                sameTrack(prior(old)!, old) &&
                numberedCopy(old, row)
            )
      )
    )
      return
    reused.add(key)
  }
  if (!reused.size || order.some((id) => id >= next && sql.has(id))) return
  return (catalog: UsbCatalog): UsbCatalog => {
    if (catalog !== original) {
      const current = catalogIndex(catalog.album, 'album_id')
      for (const id of [...reused, ...order]) {
        const before = sql.get(id)
        const after = current.get(id)
        if (
          before
            ? !after ||
              ['name', 'artist_id', 'image_id', 'isComplation'].some((k) => before[k] !== after[k])
            : after
        )
          throw new Error('双库关联记录在编辑期间发生变化 album')
      }
    }
    return {
      ...catalog,
      album: [
        ...catalog.album.filter((r) => !grouped.has(album(r))),
        ...order.map((id) => ({ ...pdb.get(id)! }))
      ],
      content: catalog.content.map((row) => {
        const id = byTrack.get(n(row, 'content_id'))
        if (id === undefined) {
          if (grouped.has(album(row))) throw new Error('双库专辑引用不明确')
          return row
        }
        if (album(row) !== album(grouped.get(id)![0])) throw new Error('双库专辑引用发生变化')
        return { ...row, album_id: id }
      })
    }
  }
}
