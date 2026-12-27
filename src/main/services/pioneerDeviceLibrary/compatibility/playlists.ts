import { setImmediate } from 'node:timers/promises'
import type {
  Catalog,
  CatalogList,
  CatalogSource,
  CatalogTrack,
  ListDiff
} from '../../../../shared/usbCompatibilityCatalog'
import type { LibraryData } from './read'

type Indexed = { list: CatalogList; selected: boolean; ambiguous: boolean }
const keyOf = (list: CatalogList) =>
  JSON.stringify([...list.folders, list.name].map((part) => part.normalize('NFC')))

async function listsFor(data: LibraryData, source: CatalogSource, signal: AbortSignal) {
  const scoped = data.libraryType === source.libraryType && source.playlistId !== undefined
  if (scoped && !data.nodes.has(source.playlistId!))
    throw new Error('找不到选中的歌单，请刷新设备后重试')
  const lists = new Map<number, Indexed>()
  for (const node of data.nodes.values()) {
    if (node.isFolder) continue
    const folders: string[] = []
    let parent = node.parentId
    let selected = !scoped || node.id === source.playlistId
    while (parent) {
      const folder = data.nodes.get(parent)
      if (!folder?.isFolder || folders.length >= 256) throw new Error('歌单层级异常')
      folders.unshift(folder.name)
      selected ||= parent === source.playlistId
      parent = folder.parentId
    }
    lists.set(node.id, {
      list: { id: node.id, libraryType: data.libraryType, name: node.name, folders, trackIds: [] },
      selected,
      ambiguous: false
    })
  }
  const last = new Map<number, number>()
  if (data.libraryType === 'deviceLibrary') data.members.sort((a, b) => a.entryIndex - b.entryIndex)
  let i = 0
  for (const m of data.members) {
    if (!(++i % 4096)) await setImmediate(undefined, { signal })
    const item = lists.get(m.playlistId)
    const track = data.tracks.get(m.trackId)
    if (!item || !track) throw new Error('歌单成员引用已失效')
    if (
      !Number.isSafeInteger(m.entryIndex) ||
      m.entryIndex < 0 ||
      last.get(m.playlistId) === m.entryIndex
    )
      item.ambiguous = true
    last.set(m.playlistId, m.entryIndex)
    item.list.trackIds.push(track.id)
  }
  return [...lists.values()]
}

// Retain repeats. Compare the relative order of common occurrences only, so inserting
// one missing track doesn't turn every subsequent song into an order warning.
function partition(ids: string[], other: string[]) {
  const counts = new Map<string, number>()
  for (const id of other) counts.set(id, (counts.get(id) ?? 0) + 1)
  const common: string[] = [],
    missing: string[] = []
  for (const id of ids) {
    const left = counts.get(id) ?? 0
    if (left > 0) {
      common.push(id)
      counts.set(id, left - 1)
    } else missing.push(id)
  }
  return { common, missing }
}

export function compareLists(device?: CatalogList, one?: CatalogList, uncertain = false): ListDiff {
  const diff: ListDiff = {
    status: uncertain ? 'uncertain' : 'same',
    deviceLibrary: device?.id,
    oneLibrary: one?.id,
    missingFromDevice: [],
    missingFromOne: [],
    reordered: []
  }
  if (uncertain) return diff
  const a = partition(device?.trackIds ?? [], one?.trackIds ?? [])
  const b = partition(one?.trackIds ?? [], device?.trackIds ?? [])
  diff.missingFromDevice = b.missing
  diff.missingFromOne = a.missing
  diff.reordered = [...new Set(a.common.filter((id, i) => id !== b.common[i]))]
  if (!device || !one) diff.status = 'missing'
  else if (a.missing.length || b.missing.length) diff.status = 'content'
  else if (diff.reordered.length) diff.status = 'order'
  return diff
}

export async function projectCatalog(
  data: LibraryData[],
  source: CatalogSource,
  errors: string[],
  revision: string,
  signal: AbortSignal
): Promise<Catalog> {
  const catalog: Catalog = {
    tracks: [],
    playlists: [],
    differences: [],
    libraries: [],
    errors,
    revision,
    totals: {}
  }
  const groups = new Map<string, Indexed[]>()
  const tracks = new Map<string, CatalogTrack>()
  const scoped = source.playlistId !== undefined
  data.sort(
    (a, b) =>
      Number(b.libraryType === source.libraryType) - Number(a.libraryType === source.libraryType)
  )
  for (const db of data) {
    const { libraryType } = db
    let lists
    try {
      lists = await listsFor(db, source, signal)
    } catch (err) {
      signal.throwIfAborted()
      errors.push(
        (libraryType === 'deviceLibrary' ? 'Device Library' : 'OneLibrary') +
          ' · ' +
          (err instanceof Error ? err.message : String(err))
      )
      continue
    }
    catalog.libraries.push(libraryType)
    catalog.totals![libraryType] = { tracks: db.tracks.size, playlists: lists.length }
    for (const item of lists) {
      const key = keyOf(item.list)
      const peers = groups.get(key) ?? []
      peers.push(item)
      groups.set(key, peers)
    }
    let i = 0
    for (const { entry, ...row } of db.tracks.values()) {
      if (!(++i % 2048)) await setImmediate(undefined, { signal })
      const song: CatalogTrack = tracks.get(row.id) ?? { ...row, entries: {} }
      const previous = song.entries[libraryType]
      if (previous) previous.ambiguous = true
      else song.entries[libraryType] = entry
      tracks.set(row.id, song)
    }
  }
  if (scoped && !catalog.libraries.includes(source.libraryType))
    throw new Error(errors.join(' · ') || '选中歌单所属曲库已变化，请重新检查')
  const wanted = new Set<string>()
  let i = 0
  for (const peers of groups.values()) {
    if (!(++i % 128)) await setImmediate(undefined, { signal })
    if (scoped && !peers.some((p) => p.list.libraryType === source.libraryType && p.selected))
      continue
    const a = peers.filter((p) => p.list.libraryType === 'deviceLibrary')
    const b = peers.filter((p) => p.list.libraryType === 'oneLibrary')
    const duplicate = a.length > 1 || b.length > 1
    const selected = peers.filter(
      (p) => !scoped || (p.list.libraryType === source.libraryType ? p.selected : !duplicate)
    )
    for (const item of selected) {
      catalog.playlists.push(item.list)
      if (scoped) for (const id of item.list.trackIds) wanted.add(id)
    }
    if (catalog.libraries.length < 2) continue
    if (duplicate) {
      // Never identify a playlist by its local numeric ID across independent catalogs.
      for (const { list } of selected)
        catalog.differences.push(
          compareLists(
            list.libraryType === 'deviceLibrary' ? list : undefined,
            list.libraryType === 'oneLibrary' ? list : undefined,
            true
          )
        )
    } else {
      const unsafe = peers.some(
        (p) =>
          p.ambiguous ||
          !p.list.name.trim() ||
          p.list.trackIds.some((id) => tracks.get(id)?.entries[p.list.libraryType]?.ambiguous)
      )
      catalog.differences.push(compareLists(a[0]?.list, b[0]?.list, unsafe))
    }
  }
  catalog.tracks = [...tracks.values()].filter((row) => !scoped || wanted.has(row.id))
  return catalog
}
