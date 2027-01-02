import {
  catalogDigest,
  catalogIndex,
  catalogTables,
  numberField as n,
  textField as s,
  validateCatalog,
  type CatalogRow,
  type UsbCatalog
} from './usbCatalog'
import { synchronizedCatalogs } from './usbReconcile'
import { catalogTree, same, type UsbNode } from './usbSyncTree'
import { importNamespace } from './usbImportIdentity'

// On first mount 7.2.16 can populate an empty My Tag dictionary in both
// live libraries, leaving the on-device sync snapshot untouched. It can also
// select KEY as the OneLibrary subcolumn without changing the PDB sort table.
export function verifiedNativeTagInitialization(
  device: UsbCatalog,
  one: UsbCatalog,
  base: UsbCatalog
) {
  const owner = one.property[0].myTagMasterDBID
  if (
    !base.content.length ||
    one.property[0].appName !== 'rekordbox' ||
    one.property[0].appVersion !== '70300' ||
    one.property[0].dbVersion !== '1000' ||
    base.property[0].myTagMasterDBID !== 0 ||
    base.myTag.length ||
    base.myTag_content.length ||
    !one.myTag.length ||
    one.myTag_content.length ||
    typeof owner !== 'number' ||
    !Number.isSafeInteger(owner) ||
    owner <= 0 ||
    owner > 0xffffffff ||
    device.property[0].myTagMasterDBID !== owner ||
    catalogDigest(device, ['myTag']) !== catalogDigest(one, ['myTag']) ||
    catalogDigest(device, ['sort']) !== catalogDigest(base, ['sort'])
  )
    return false

  const selected = one.sort.filter((row) => row.isSelectedAsSubColumn === 1)
  const key = selected[0]
  const initializedKey =
    selected.length === 1 &&
    key.sort_id === 12 &&
    key.menuItem_id === 11 &&
    key.isVisible === 1 &&
    base.sort.every((row) => row.isSelectedAsSubColumn === 0)
  const projected = {
    ...one,
    property: one.property.map((row) => ({ ...row, myTagMasterDBID: 0 })),
    myTag: [],
    sort: one.sort.map((row) =>
      initializedKey && row === key ? { ...row, isSelectedAsSubColumn: 0 } : row
    )
  }
  if (catalogDigest(projected) !== catalogDigest(base)) return false
  validateCatalog(one)
  return synchronizedCatalogs(device, one)
}

const counters = ['informationUpdateCount', 'analysisDataUpdateCount', 'cueUpdateCount']
const refreshedFields = new Set([
  ...counters,
  'title',
  'titleForSearch',
  'album_id',
  'key_id',
  'bpmx100',
  'analysedBits',
  'contentLink'
])

// A second 7.2.16 signature occurs when the desktop replaces a playlist
// without replacing its analysis. The PDB keeps its original link. Only the
// SQL side materializes the counters and changes both analysis flags.
function sameAnalysisRefresh(row: CatalogRow, prior: CatalogRow, changes: string[]) {
  return (
    prior.analysedBits === 41 &&
    prior.contentLink === 0x0c0700 &&
    prior.cueUpdateCount === null &&
    prior.analysisDataUpdateCount === null &&
    row.cueUpdateCount != null &&
    n(row, 'analysisDataUpdateCount') > 0 &&
    n(row, 'informationUpdateCount') > 0 &&
    (row.title === prior.title
      ? prior.informationUpdateCount === null
      : n(prior, 'informationUpdateCount') > 0 && !!s(row, 'title')) &&
    (!changes.includes('titleForSearch') ||
      (prior.titleForSearch === null && row.titleForSearch === '')) &&
    !changes.some((field) => ['album_id', 'key_id', 'bpmx100'].includes(field))
  )
}

function sameAnalysisPlaylist(
  one: UsbCatalog,
  base: UsbCatalog,
  before: UsbNode[],
  after: UsbNode[],
  refreshed: Set<number>
) {
  if (
    one.property[0].dbVersion !== '1000' ||
    one.property[0].appVersion !== '70300' ||
    one.content.length !== base.content.length ||
    before.length !== after.length
  )
    return false
  // The entire changed set must be one existing playlist. A replacement
  // may restore its order, but cannot change the occurrence count of any
  // member, the position numbers, another list or any other table.
  const reordered = after.filter((node, i) => !same(node.members, before[i].members))
  if (reordered.length > 1) return false
  const target = reordered[0]
  if (target) {
    const old = before.find((node) => node.id === target.id)
    if (!old || !same([...old.members].sort(), [...target.members].sort())) return false
  }
  if (
    !(target ? [target] : after).some(
      (node) =>
        node.members.every((id) => refreshed.has(id)) &&
        new Set(node.members).size === refreshed.size
    )
  )
    return false
  const stable = catalogTables.filter((table) => table !== 'content')
  const signature = (c: UsbCatalog) =>
    catalogDigest(
      {
        ...c,
        playlist_content: c.playlist_content.map((row) =>
          row.playlist_id === target?.id ? { ...row, content_id: 0 } : row
        )
      },
      stable
    )
  return signature(one) === signature(base)
}

// 7.2.16 can replace native metadata and dictionary IDs in BOTH live libraries
// without touching the 8-column snapshot. Require the same owners, assets and
// playlist positions plus native row flags and matching live revision counters.
export function verifiedNativeRefresh(device: UsbCatalog, one: UsbCatalog, base: UsbCatalog) {
  if (!base.content.length || base.content.length > one.content.length) return false
  const old = catalogIndex(base.content, 'content_id')
  if (
    !one.content.some((row) => {
      const prior = old.get(n(row, 'content_id'))
      return (
        prior &&
        row.analysedBits === 105 &&
        row.contentLink === 0x0d0700 &&
        n(row, 'informationUpdateCount') !== n(prior, 'informationUpdateCount')
      )
    })
  )
    return false
  validateCatalog(one)
  validateCatalog(base)
  const pdb = catalogIndex(device.content, 'content_id')
  const before = catalogTree(base)
  const after = catalogTree(one)
  const lists = new Set(before.map((node) => node.id))
  const kept = after.filter((node) => lists.has(node.id))
  const members = new Set(after.flatMap((node) => node.members))
  // Native insertion at the head shifts sibling positions, but never
  // reorders, renames or removes pre-existing nodes or repeated members.
  const retainedOrder = same(
    before,
    kept.map((node, i) => ({ ...node, order: before[i]?.order }))
  )
  const sameAnalysis = new Set<number>()
  let sameAnalysisDb: number | undefined
  const owners = new Set<string>()
  const paths = new Set<string>()
  const retainedAlbums = new Set<number>()
  const retainedKeys = new Set<number>()
  let refreshed = 0
  let retained = 0
  for (const row of one.content) {
    const id = n(row, 'content_id')
    const left = pdb.get(id)
    const prior = old.get(id)
    const db = n(row, 'masterDbId')
    const master = n(row, 'masterContentId')
    const owner = db + '/' + master
    if (!left || db <= 0 || master <= 0 || owners.has(owner)) return false
    owners.add(owner)
    for (const key of ['path', 'analysisDataFilePath']) {
      const file = s(row, key).toLowerCase()
      if (!file || paths.has(file)) return false
      paths.add(file)
    }
    if (!prior) {
      if (!members.has(id)) return false
      continue
    }
    retained++
    if (row.album_id === prior.album_id) retainedAlbums.add(n(row, 'album_id'))
    if (row.key_id === prior.key_id) retainedKeys.add(n(row, 'key_id'))
    const changes = Object.keys(row).filter((k) => prior[k] !== row[k])
    if (!changes.length) continue
    if (left.contentLink === 0x0c0700) {
      if (!sameAnalysisRefresh(row, prior, changes)) return false
      if (sameAnalysisDb !== undefined && sameAnalysisDb !== db) return false
      sameAnalysisDb = db
      sameAnalysis.add(id)
    }
    if (
      db === importNamespace ||
      !members.has(id) ||
      !changes.every((k) => refreshedFields.has(k)) ||
      row.analysedBits !== 105 ||
      row.contentLink !== 0x0d0700 ||
      left.analysedBits !== 41 ||
      (left.contentLink !== 0x0d0700 && !sameAnalysis.has(id)) ||
      !counters.every((k) => n(left, k) === n(row, k) && n(row, k) >= 0) ||
      n(row, 'informationUpdateCount') === n(prior, 'informationUpdateCount') ||
      (changes.some((k) => ['bpmx100', 'key_id'].includes(k)) &&
        n(row, 'analysisDataUpdateCount') === n(prior, 'analysisDataUpdateCount'))
    )
      return false
    refreshed++
  }
  if (!refreshed || retained !== old.size || !synchronizedCatalogs(device, one)) return false
  if (sameAnalysis.size)
    return (
      sameAnalysis.size === refreshed &&
      sameAnalysisPlaylist(one, base, before, after, sameAnalysis)
    )
  if (!retainedOrder) return false
  const tagsAdded =
    !base.myTag.length &&
    !base.myTag_content.length &&
    !n(base.property[0], 'myTagMasterDBID') &&
    one.myTag.length &&
    !one.myTag_content.length
  const stable = catalogTables.filter(
    (table) =>
      !['content', 'playlist', 'playlist_content', 'album', 'key'].includes(table) &&
      !(tagsAdded && table === 'myTag')
  )
  const projected: UsbCatalog = {
    ...one,
    property: one.property.map((row) => ({
      ...row,
      numberOfContents: base.content.length,
      deviceName: base.property[0].deviceName,
      myTagMasterDBID: tagsAdded ? base.property[0].myTagMasterDBID : row.myTagMasterDBID
    }))
  }
  for (const [table, retainedIds] of [
    ['album', retainedAlbums],
    ['key', retainedKeys]
  ] as const) {
    const keep = (c: UsbCatalog) => ({
      ...c,
      [table]: c[table].filter((row) => retainedIds.has(n(row, table + '_id')))
    })
    if (catalogDigest(keep(base), [table]) !== catalogDigest(keep(one), [table])) return false
  }
  if (one.content.length > base.content.length) {
    for (const table of ['artist', 'genre', 'label', 'image']) {
      const field = table + '_id'
      const ids = catalogIndex(base[table], field)
      projected[table] = one[table].filter((row) => ids.has(n(row, field)))
    }
  }
  return catalogDigest(projected, stable) === catalogDigest(base, stable)
}
