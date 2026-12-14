import {
  supportedExport,
  catalogDigest,
  catalogIndex,
  textField as s,
  numberField as n,
  type CatalogRow,
  type UsbCatalog
} from './usbCatalog'

// Only for comparing musical content. Never use these projections as write data or proofs.
export const localTrackFields = new Set([
  'djPlayCount',
  'titleForSearch',
  'informationUpdateCount',
  'cueUpdateCount',
  'analysisDataUpdateCount'
])

export function orderedMembers(rows: CatalogRow[], owner: string) {
  const sorted = [...rows].sort(
    (a, b) => n(a, owner) - n(b, owner) || n(a, 'sequenceNo') - n(b, 'sequenceNo')
  )
  return sorted.map((row, i) => {
    const previous = sorted[i - 1]
    const order = n(row, 'sequenceNo')
    if (
      order < 0 ||
      (previous && previous[owner] === row[owner] && previous.sequenceNo === row.sequenceNo)
    )
      throw new Error('曲库成员序号无效 ' + owner)
    return [row[owner], row.content_id]
  })
}

function logicalMembers(rows: CatalogRow[], owner: string) {
  return orderedMembers(rows, owner).map(([id, content_id], sequenceNo) => ({
    [owner]: id,
    content_id,
    sequenceNo
  }))
}

export function syncContent(c: UsbCatalog): UsbCatalog {
  if (!supportedExport(c.property[0])) throw new Error('未验证的曲库版本组合')
  return {
    ...c,
    property: c.property.map((row) => ({
      ...row,
      deviceName: undefined,
      backGroundColorType: undefined,
      appVersion: undefined
    })),
    category: c.category.map((row) => ({ ...row, sequenceNo: undefined, isVisible: undefined })),
    sort: c.sort.map((row) => ({
      ...row,
      sequenceNo: undefined,
      isVisible: undefined,
      isSelectedAsSubColumn: undefined
    })),
    menuItem: c.menuItem.map((row) => ({ ...row, name: undefined })),
    artist: c.artist.map((row) => ({ ...row, nameForSearch: undefined })),
    album: c.album.map((row) => ({ ...row, nameForSearch: undefined })),
    content: c.content.map((row) => {
      const copy = { ...row }
      for (const key of localTrackFields) {
        if (key !== 'titleForSearch' && n(row, key) < 0) throw new Error('曲目计数无效 ' + key)
        delete copy[key]
      }
      return copy
    }),
    playlist_content: logicalMembers(c.playlist_content, 'playlist_id'),
    history_content: logicalMembers(c.history_content, 'history_id')
  }
}

export function sameSyncContent(a: UsbCatalog, b: UsbCatalog) {
  return catalogDigest(syncContent(a)) === catalogDigest(syncContent(b))
}

// Some exports store a different rendition of each cover in the two libraries.
// Only pair aNN.jpg and bNN.jpg inside the same artwork folder and at the same ID.
export function localArtwork(output: CatalogRow[], source: CatalogRow[]) {
  const byId = catalogIndex(source, 'image_id')
  const key = (r: CatalogRow) =>
    s(r, 'path').replace(/^(\/PIONEER\/Artwork\/\d+\/)[ab](\d+\.jpg)$/i, '$1a$2')
  return output.map((row) => {
    const peer = byId.get(n(row, 'image_id'))
    return peer && key(row) === key(peer) ? peer : row
  })
}

export const related: Record<string, string> = {
  artist_id_artist: 'artist',
  artist_id_composer: 'artist',
  artist_id_remixer: 'artist',
  artist_id_originalArtist: 'artist',
  artist_id_lyricist: 'artist',
  album_id: 'album',
  image_id: 'image',
  genre_id: 'genre',
  key_id: 'key',
  label_id: 'label',
  color_id: 'color'
}

export function relatedDifferences(device: UsbCatalog, one: UsbCatalog) {
  const differences = new Map<string, [string, string]>()
  for (const table of ['artist', 'album', 'genre', 'label', 'key', 'image']) {
    const field = table + '_id'
    const peers = catalogIndex(one[table], field)
    for (const row of table === 'image' ? localArtwork(device.image, one.image) : device[table]) {
      const id = n(row, field)
      const peer = peers.get(id)
      const describe = (entry: CatalogRow) =>
        table === 'image'
          ? s(entry, 'path')
          : s(entry, 'name') + (table === 'album' ? ' · ' + n(entry, 'artist_id') : '')
      const a = describe(row),
        b = peer ? describe(peer) : ''
      if (peer && a !== b) differences.set(table + ':' + id, [a, b])
    }
  }
  return differences
}

// Device Library and OneLibrary can have different display settings and play counters.
export function deviceMergeView(catalog: UsbCatalog, device: UsbCatalog): UsbCatalog {
  const old = new Map(device.content.map((row) => [row.content_id, row]))
  return {
    ...catalog,
    image: localArtwork(catalog.image, device.image),
    category: device.category,
    sort: device.sort,
    menuItem: device.menuItem,
    property: [
      {
        ...catalog.property[0],
        deviceName: device.property[0].deviceName,
        createdDate: device.property[0].createdDate
      }
    ],
    content: catalog.content.map((row) => {
      const prior = old.get(row.content_id)
      if (!prior) return row
      const copy = { ...row }
      for (const key of [
        ...localTrackFields,
        'isrc',
        'isKuvoDeliverStatusOn',
        'kuvoDeliveryComment'
      ])
        copy[key] = prior[key]
      return copy
    })
  }
}
