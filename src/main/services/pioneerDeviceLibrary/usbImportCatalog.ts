import type { UsbImportInput, UsbImportLibrary, UsbImportPlaylist } from '../../../shared/usbImport'
import {
  catalogTables,
  numberField as n,
  textField as s,
  type CatalogRow,
  type UsbCatalog
} from './usbCatalog'
import { catalogTree, type UsbNode } from './usbSyncTree'
import type { readUsbImportMetadata } from './importAssets'
import { exportCounter, type CollectionSource } from './usbImportOrigins'

export type ImportMetadata = Awaited<ReturnType<typeof readUsbImportMetadata>>
export function importDate() {
  const now = new Date()
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0')
  ].join('-')
}

export function emptyUsbCatalog(): UsbCatalog {
  const c: UsbCatalog = Object.fromEntries(catalogTables.map((name) => [name, []]))
  c.property.push({
    deviceName: '',
    dbVersion: '1000',
    numberOfContents: 0,
    createdDate: importDate(),
    backGroundColorType: 0,
    myTagMasterDBID: 0,
    appName: 'rekordbox',
    appVersion: '70300'
  })
  const names =
    'GENRE|ARTIST|ALBUM|TRACK|BPM|RATING|YEAR|REMIXER|LABEL|ORIGINAL ARTIST|KEY|CUE|COLOR|TIME|BITRATE|FILE NAME|PLAYLIST|HOT CUE BANK|HISTORY|SEARCH|COMMENTS|DATE ADDED|DJ PLAY COUNT|FOLDER|DEFAULT|ALPHABET|MATCHING'.split(
      '|'
    )
  const kinds = [
    128, 129, 130, 131, 133, 134, 135, 136, 137, 138, 139, 141, 142, 146, 147, 148, 132, 152, 149,
    145, 150, 140, 151, 144, 161, 162, 170
  ]
  c.menuItem = names.map((name, i) => ({
    menuItem_id: i + 1,
    kind: kinds[i],
    name: '\ufffa' + name + '\ufffb'
  }))
  c.color = ['Pink', 'Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple'].map(
    (name, i) => ({ color_id: i + 1, name })
  )
  const favorites = [2, 3, 4, 11, 17, 19, 20, 27, 24, 22]
  const categories = [
    1, 2, 3, 4, 17, 5, 6, 7, 8, 9, 10, 11, 0, 0, 13, 0, 24, 20, 14, 15, 16, 19, 18, 0, 0, 27, 22
  ]
  categories.forEach((menuItem_id, i) => {
    if (!menuItem_id) return
    const sequenceNo = favorites.indexOf(menuItem_id) + 1
    c.category.push({
      category_id: i + 1,
      menuItem_id,
      sequenceNo,
      isVisible: Number(sequenceNo > 0)
    })
  })
  const columns = [25, 26, 2, 3, 5, 6, 1, 21, 14, 8, 9, 10, 11, 15, 0, 13, 23, 22]
  columns.forEach((menuItem_id, sort_id) => {
    if (!menuItem_id) return
    const sequenceNo = sort_id < 6 ? sort_id + 1 : sort_id === 12 ? 7 : 0
    c.sort.push({
      sort_id,
      menuItem_id,
      sequenceNo,
      isVisible: Number(sequenceNo > 0),
      isSelectedAsSubColumn: 0
    })
  })
  return c
}

export function listImportPlaylists(
  c: UsbCatalog,
  libraryType: UsbImportLibrary
): UsbImportPlaylist[] {
  const tree = catalogTree(c)
  const byId = new Map(tree.map((node) => [node.id, node]))
  return tree
    .filter((node) => !node.folder)
    .map((node) => {
      const path = [node.name]
      let parent = node.parent
      while (parent) {
        const folder = byId.get(parent)!
        path.unshift(folder.name)
        parent = folder.parent
      }
      return { libraryType, id: node.id, path }
    })
}

export function importPlaylistPath(input: UsbImportInput, playlists: UsbImportPlaylist[]) {
  if (input.playlistId === undefined) return input.playlistPath ?? []
  const target = playlists.find(
    (p) => p.libraryType === input.libraryType && p.id === input.playlistId
  )
  if (!target) throw new Error('目标歌单已变化，请重新选择')
  return target.path
}

const normalized = (name: string) => name.normalize('NFC')
export function addImportMembers(
  c: UsbCatalog,
  names: string[],
  ids: number[],
  chosen?: number,
  preservePlaylistOrder = false
) {
  const nodes = catalogTree(c)
  let target: UsbNode | undefined
  let created = false
  if (chosen !== undefined) {
    target = nodes.find((node) => node.id === chosen && !node.folder)
    if (!target) throw new Error('目标歌单已变化，请重新选择')
  } else {
    let parent = 0
    let next = nodes.reduce((max, node) => Math.max(max, node.id), 0)
    for (const [i, name] of names.entries()) {
      const folder = i < names.length - 1
      const siblings = nodes.filter((node) => node.parent === parent)
      const matches = siblings.filter(
        (node) => normalized(node.name).toLowerCase() === normalized(name).toLowerCase()
      )
      if (
        matches.length > 1 ||
        matches.some((node) => node.folder !== folder || normalized(node.name) !== normalized(name))
      )
        throw new Error('歌单或文件夹存在同名歧义，请单独选择目标歌单')
      target = matches[0]
      if (!target) {
        if (++next > 0x7fffffff) throw new Error('歌单编号已用尽')
        // Native playlist export inserts at the front of this folder. Adding
        // tracks to an already selected playlist must not move it.
        const order = 0
        for (const row of c.playlist) {
          if (n(row, 'playlist_id_parent') !== parent) continue
          const position = n(row, 'sequenceNo')
          if (position >= 0x7fffffff) throw new Error('歌单位置超出范围')
          row.sequenceNo = position + 1
        }
        for (const sibling of siblings) sibling.order++
        target = { id: next, parent, order, name, folder, members: [], image: 0 }
        nodes.push(target)
        c.playlist.push({
          playlist_id: next,
          playlist_id_parent: parent,
          sequenceNo: order,
          name,
          attribute: Number(folder),
          image_id: null
        })
        created = true
      }
      parent = target.id
    }
  }
  if (!target) throw new Error('没有找到目标歌单')
  const before = [...target.members]
  // Consume existing occurrences in place. Only the missing occurrences are appended.
  const available = new Map<number, number>()
  for (const id of before) available.set(id, (available.get(id) ?? 0) + 1)
  let sequence = c.playlist_content.reduce(
    (max, row) => (row.playlist_id === target!.id ? Math.max(max, n(row, 'sequenceNo')) : max),
    0
  )
  for (const id of preservePlaylistOrder ? ids : new Set(ids)) {
    const count = available.get(id) ?? 0
    if (count) {
      available.set(id, count - 1)
      continue
    }
    target.members.push(id)
    c.playlist_content.push({ playlist_id: target.id, content_id: id, sequenceNo: ++sequence })
  }
  return { id: target.id, created, before, after: target.members }
}

export function nextNumber(rows: CatalogRow[], key: string) {
  const id = rows.reduce((v, r) => Math.max(v, n(r, key)), 0) + 1
  if (id > 0xffffffff) throw new Error('曲库编号已用尽')
  return id
}

// A merged SQL catalog can contain a consecutive block of alternate IDs above
// the PDB watermark. Only that block has a proven predecessor at every step.
// A gap means we must allocate fresh IDs above both dictionaries instead.
export function nextExportId(c: UsbCatalog, table: string, peer?: UsbCatalog) {
  const key = table + '_id'
  const first = nextNumber(c[table], key)
  if (!peer || !['artist', 'album', 'image'].includes(table)) return first
  const limit = nextNumber(peer[table], key)
  if (limit <= first) return first
  const occupied = new Set(peer[table].map((row) => n(row, key)).filter((id) => id >= first))
  return occupied.size === limit - first ? first : limit
}

export function createImportEditor(c: UsbCatalog, library: UsbImportLibrary, peer?: UsbCatalog) {
  const one = library === 'oneLibrary'
  const noReference = one ? null : 0
  const noSearchText = one ? null : ''
  const dictionaries = new Map<string, Map<string, number>>()
  const lastIds = new Map<string, number>()
  const labels = new Map<string, Map<number, string>>()
  function associatedName(table: string, id: number) {
    if (!id) return ''
    let entries = labels.get(table)
    if (!entries) {
      entries = new Map(c[table].map((item) => [n(item, table + '_id'), s(item, 'name')]))
      labels.set(table, entries)
    }
    return entries.get(id)
  }
  const lookup = (table: string, name: string, artist = 0) => {
    if (!name) return 0
    let dictionary = dictionaries.get(table)
    const key = table + '_id'
    const identity = (text: string, artistId: number) =>
      JSON.stringify([normalized(text), artistId])
    if (!dictionary) {
      dictionary = new Map()
      dictionaries.set(table, dictionary)
      for (const entry of c[table]) {
        const value = identity(s(entry, 'name'), table === 'album' ? n(entry, 'artist_id') : 0)
        dictionary.set(value, dictionary.has(value) ? -1 : n(entry, key))
      }
    }
    const value = identity(name, artist)
    const old = dictionary.get(value)
    if (old === -1) throw new Error('曲库存在同名歧义，无法确认关联 ' + name)
    if (old !== undefined) return old
    const id = (lastIds.get(table) ?? nextExportId(c, table, peer) - 1) + 1
    if (id > 0xffffffff) throw new Error('曲库编号已用尽')
    lastIds.set(table, id)
    const row: CatalogRow = { [key]: id, name }
    if (table === 'album' || table === 'artist') row.nameForSearch = noSearchText
    if (table === 'album')
      Object.assign(row, {
        artist_id: artist || noReference,
        image_id: noReference,
        isComplation: 0
      })
    c[table].push(row)
    labels.get(table)?.set(id, name)
    dictionary.set(value, id)
    return id
  }
  function applyTags(row: CatalogRow, meta: ImportMetadata) {
    const prior = { ...row }
    // Keep the original foreign key when its label matches, including compilations
    // and legacy albums without an album artist.
    const tag = (table: string, field: string, value: string) => {
      if (!value || associatedName(table, n(row, field)) === value) return
      // A track performer is not necessarily the album artist. Only use an
      // explicit album artist when allocating a new association.
      const artist = table === 'album' && meta.albumArtist ? lookup('artist', meta.albumArtist) : 0
      row[field] = lookup(table, value, artist)
    }
    if (meta.title) row.title = meta.title
    tag('artist', 'artist_id_artist', meta.artist)
    tag('album', 'album_id', meta.album)
    tag('genre', 'genre_id', meta.genre)
    tag('label', 'label_id', meta.label)
    for (const key of ['trackNo', 'discNo', 'releaseYear'] as const)
      if (meta[key]) row[key] = meta[key]
    if (prior.title !== row.title) row.titleForSearch = noSearchText
    return Object.keys(row).some((k) => row[k] !== prior[k])
  }
  return {
    applyTags,
    keyId: (name: string) => lookup('key', name),
    setAnalysisCounter(row: CatalogRow, hasPhrase: boolean, collection?: CollectionSource) {
      if (one) return
      const count = hasPhrase ? 2 : 1
      row.analysisDataUpdateCount = collection ? exportCounter(count, collection.analysis) : count
    },
    add(
      meta: ImportMetadata,
      asset: {
        id: number
        audioPath: string
        datPath: string
        imageId: number
        masterDbId: number
        masterContentId: number
        bpm: number
        cueCount: number
        hasPhrase: boolean
        hotCueAutoLoad?: boolean
        collection?: CollectionSource
      }
    ) {
      const date = importDate()
      const row: CatalogRow = {
        content_id: asset.id,
        title: meta.title,
        titleForSearch: noSearchText,
        subtitle: '',
        bpmx100: asset.bpm,
        length: meta.length,
        trackNo: 0,
        discNo: 0,
        releaseYear: 0,
        artist_id_artist: noReference,
        artist_id_remixer: noReference,
        artist_id_originalArtist: noReference,
        artist_id_composer: noReference,
        artist_id_lyricist: 0,
        album_id: noReference,
        genre_id: noReference,
        label_id: noReference,
        key_id: lookup('key', meta.key) || noReference,
        color_id: 0,
        image_id: asset.imageId || noReference,
        djComment: meta.djComment,
        rating: 0,
        releaseDate: '',
        dateCreated: asset.collection?.dateCreated ?? date,
        dateAdded: asset.collection?.dateAdded ?? date,
        path: asset.audioPath,
        fileName: asset.audioPath.split('/').at(-1),
        fileSize: meta.fileSize,
        fileType: meta.fileType,
        bitrate: meta.bitrate,
        bitDepth: meta.bitDepth,
        samplingRate: meta.samplingRate,
        isrc: '',
        djPlayCount: 0,
        isHotCueAutoLoadOn: Number(asset.hotCueAutoLoad ?? true),
        isKuvoDeliverStatusOn: 1,
        kuvoDeliveryComment: '',
        masterDbId: asset.masterDbId,
        masterContentId: asset.masterContentId,
        analysisDataFilePath: asset.datPath,
        analysedBits: 41,
        contentLink: 788224,
        hasModified: 0,
        // 7.2.16 leaves all three SQL counters NULL on insertion. PDB keeps
        // its own revisions, including changes pending a desktop export.
        cueUpdateCount: one ? null : asset.cueCount,
        analysisDataUpdateCount: one ? null : asset.hasPhrase ? 2 : 1,
        informationUpdateCount: one ? null : 1
      }
      applyTags(row, meta)
      c.content.push(row)
      c.property[0].numberOfContents = c.content.length
      return row
    }
  }
}
