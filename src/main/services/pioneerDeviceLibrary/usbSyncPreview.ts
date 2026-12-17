import {
  normalizeCustomTrackColorName,
  toOptionalTrackColorId
} from '../../../shared/trackAttributes'
import type { UsbCompareItem, UsbSyncReport, UsbSyncConflict } from '../../../shared/pioneerUsbSync'
import { catalogIndex, numberField as n, textField as s, type UsbCatalog } from './usbCatalog'
import { catalogTree, type UsbConflictPlan } from './usbSyncTree'
import { histories } from './usbReconcile'

// Each side supplies its own display metadata. Only matching uses the projected
// IDs, as a newly imported OneLibrary track can share an ID with a different file.
function indexSide(c: UsbCatalog, ids?: Map<number, number>) {
  const tracks = catalogIndex(c.content, 'content_id')
  const albums = catalogIndex(c.album, 'album_id')
  const artists = catalogIndex(c.artist, 'artist_id')
  const keys = catalogIndex(c.key, 'key_id')
  const colors = catalogIndex(c.color, 'color_id')
  const nodes = catalogTree(c)
  const lists = new Map(nodes.map((row) => [row.id, row]))
  const cache = new Map<number, UsbCompareItem>()
  const history = histories(c)
  const cues = catalogIndex(c.cue, 'cue_id')
  function track(id: number) {
    const cached = cache.get(id)
    if (cached) return cached
    const row = tracks.get(id)
    if (!row) throw new Error('无法核对冲突中的曲目')
    const album = albums.get(n(row, 'album_id'))
    const artist = artists.get(n(row, 'artist_id_artist'))
    const key = keys.get(n(row, 'key_id'))
    const rawColorId = n(row, 'color_id')
    const colorRow = colors.get(rawColorId)
    const colorId = toOptionalTrackColorId(rawColorId)
    const colorName = normalizeCustomTrackColorName(rawColorId, colorRow ? s(colorRow, 'name') : '')
    const item: UsbCompareItem = {
      id: ids?.get(id) ?? id,
      title: s(row, 'title') || s(row, 'fileName') || s(row, 'path').split('/').pop() || String(id),
      path: s(row, 'path'),
      artist: artist ? s(artist, 'name') : '',
      album: album ? s(album, 'name') : '',
      plays: n(row, 'djPlayCount'),
      added: s(row, 'dateAdded'),
      rating: n(row, 'rating'),
      ...(colorId ? { colorId } : {}),
      ...(colorName ? { colorName } : {}),
      comment: s(row, 'djComment'),
      seconds: n(row, 'length'),
      bpm: n(row, 'bpmx100') / 100,
      key: key ? s(key, 'name') : ''
    }
    cache.set(id, item)
    return item
  }
  function path(id: number) {
    const segments: string[] = []
    let node = lists.get(id)
    while (node) {
      segments.push(node.name)
      node = lists.get(node.parent)
    }
    return segments.reverse().join(' / ') || '/'
  }
  function nodeItem(id: number): UsbCompareItem {
    const node = lists.get(id)!
    return {
      id,
      title: node.name,
      path: path(id),
      count: node.folder ? undefined : node.members.length
    }
  }
  function tags() {
    const labels = catalogIndex(c.myTag, 'myTag_id')
    const counts = new Map<number, number>()
    for (const row of c.myTag_content) {
      const id = n(row, 'myTag_id')
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    return [...labels].map(([id, row]) => {
      const names = [s(row, 'name')]
      let parent = labels.get(n(row, 'myTag_id_parent'))
      while (parent) {
        names.push(s(parent, 'name'))
        parent = labels.get(n(parent, 'myTag_id_parent'))
      }
      return {
        id,
        title: names.reverse().join(' / '),
        count: row.attribute ? undefined : (counts.get(id) ?? 0)
      }
    })
  }
  function bank(id: number): UsbCompareItem[] {
    return c.hotCueBankList_cue
      .filter((row) => row.hotCueBankList_id === id)
      .sort((a, b) => n(a, 'sequenceNo') - n(b, 'sequenceNo'))
      .map((link) => {
        const cue = cues.get(n(link, 'cue_id'))!
        return {
          ...track(n(cue, 'content_id')),
          slot: n(link, 'sequenceNo'),
          start: n(cue, 'inUsec') / 1000000,
          end: n(cue, 'outUsec') / 1000000
        }
      })
  }
  function rows(id: number, field: UsbSyncConflict['field'], order?: number[]): UsbCompareItem[] {
    if (order) return order.map(nodeItem)
    if (field === 'history') return (history.get(id)?.members ?? []).map(track)
    if (field === 'bank') return bank(id)
    if (field === 'tags') return tags()
    const node = lists.get(id)
    return node?.folder
      ? nodes.filter((row) => row.parent === id).map((row) => nodeItem(row.id))
      : (node?.members ?? []).map(track)
  }
  return { track, tracks, path, rows }
}

export function buildUsbComparison(
  report: UsbSyncReport,
  conflicts: UsbConflictPlan[],
  device: UsbCatalog,
  one: UsbCatalog,
  base?: UsbCatalog,
  ids?: Map<number, number>
) {
  const d = indexSide(device),
    o = indexSide(one, ids),
    b = base && indexSide(base)
  if (ids && (report.oneOnly || report.deviceOnly)) {
    const imported = new Set(ids.values())
    report.exclusive = {
      device: [...d.tracks.keys()].filter((id) => !imported.has(id)).map(d.track),
      one: [...o.tracks.keys()].filter((id) => !d.tracks.has(ids.get(id)!)).map(o.track)
    }
  }
  report.conflicts = conflicts.map(({ subjectId: id, peerId = id, orderIds, ...row }) => {
    if (
      row.field === 'rating' ||
      row.field === 'color' ||
      row.field === 'analysis' ||
      row.field === 'comment' ||
      row.field === 'metadata'
    ) {
      row.track = d.track(id)
      row.name = row.track.title
      row.context = row.track.artist
      row.versions = { device: row.track, one: o.track(peerId) }
      return row
    }
    if (row.field === 'parent') {
      row.device = d.path(Number(row.device))
      row.one = o.path(Number(row.one))
      row.baseline = b?.path(Number(row.baseline))
    }
    if (
      row.field === 'members' ||
      row.field === 'order' ||
      row.field === 'existence' ||
      row.field === 'name' ||
      row.field === 'parent'
    ) {
      row.context = b?.path(id)
      if (row.field === 'members') {
        row.device = d.path(id)
        row.one = o.path(peerId)
        row.baseline = b?.path(id)
      }
    }
    row.lists = {
      device: d.rows(id, row.field, orderIds?.device),
      one: o.rows(peerId, row.field, orderIds?.one),
      base: b?.rows(id, row.field, orderIds?.base)
    }
    return row
  })
}
