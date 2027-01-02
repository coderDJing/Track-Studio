import {
  related,
  relatedDifferences,
  localTrackFields,
  orderedMembers,
  syncContent
} from './usbSyncComparison'
import type { UsbSyncChoice } from '../../../shared/pioneerUsbSync'
import {
  catalogDigest,
  catalogIndex,
  catalogTables,
  numberField as n,
  textField as s,
  validateCatalog,
  type UsbCatalog,
  type CatalogRow
} from './usbCatalog'
import { catalogTree, storeTree, same, UsbChoices, reconcileTree } from './usbSyncTree'
import { deviceReferenceView } from './usbReferenceProjection'

function sortedRows(c: UsbCatalog, table: string, fields: string[]) {
  return c[table].map((row) => JSON.stringify(fields.map((key) => row[key] ?? 0))).sort()
}
export function compatibleRecords(a: UsbCatalog, b: UsbCatalog, table: string, fields: string[]) {
  return same(sortedRows(a, table, fields), sortedRows(b, table, fields))
}
const trackFields = [
  'content_id',
  'path',
  'title',
  'bpmx100',
  'masterDbId',
  'masterContentId',
  'fileSize',
  'length',
  'fileType',
  'samplingRate',
  'fileName',
  'artist_id_artist',
  'artist_id_remixer',
  'artist_id_originalArtist',
  'artist_id_composer',
  'album_id',
  'genre_id',
  'label_id',
  'image_id',
  'key_id',
  'djComment'
]
function sameTags(a: UsbCatalog, b: UsbCatalog) {
  return (
    n(a.property[0], 'myTagMasterDBID') === n(b.property[0], 'myTagMasterDBID') &&
    compatibleRecords(a, b, 'myTag', [
      'myTag_id',
      'myTag_id_parent',
      'sequenceNo',
      'attribute',
      'name'
    ]) &&
    compatibleRecords(a, b, 'myTag_content', ['content_id', 'myTag_id'])
  )
}
const playlistFields = ['playlist_id', 'name', 'sequenceNo', 'attribute', 'playlist_id_parent']
const historyFields = ['history_id', 'name']
const bankFields = [
  'hotCueBankList_id',
  'sequenceNo',
  'name',
  'attribute',
  'hotCueBankList_id_parent'
]
const cueFields = ['cue_id', 'content_id', 'kind', 'inUsec', 'outUsec']
export const sameBankRecords = (a: UsbCatalog, b: UsbCatalog) =>
  compatibleRecords(a, b, 'hotCueBankList', bankFields) &&
  compatibleRecords(a, b, 'hotCueBankList_cue', ['hotCueBankList_id', 'cue_id', 'sequenceNo']) &&
  compatibleRecords(
    { ...a, cue: a.cue.filter((r) => r.kind === 101) },
    { ...b, cue: b.cue.filter((r) => r.kind === 101) },
    'cue',
    cueFields
  )

function differentReference(a: UsbCatalog, b: UsbCatalog) {
  const differences = relatedDifferences(a, b)
  if (!differences.size) return
  const fields = Object.entries(related)
  for (const row of a.content) {
    for (const [key, table] of fields) {
      if (differences.has(table + ':' + row[key])) return key
    }
  }
}

export function synchronizedCatalogs(a: UsbCatalog, b: UsbCatalog) {
  const view = deviceReferenceView(a, b)
  return (
    compatibleRecords(a, view, 'content', [
      ...trackFields,
      'analysisDataFilePath',
      'rating',
      'color_id'
    ]) &&
    !differentReference(a, view) &&
    compatibleRecords(a, b, 'playlist', playlistFields) &&
    compatibleRecords(a, b, 'history', historyFields) &&
    sameBankRecords(a, b) &&
    sameTags(a, b) &&
    compatibleDeviceCues(a, b) &&
    same(
      orderedMembers(a.playlist_content, 'playlist_id'),
      orderedMembers(b.playlist_content, 'playlist_id')
    ) &&
    same(
      orderedMembers(a.history_content, 'history_id'),
      orderedMembers(b.history_content, 'history_id')
    )
  )
}

export function histories(c: UsbCatalog) {
  const output = new Map<number, { row: CatalogRow; members: number[] }>()
  for (const row of c.history) output.set(n(row, 'history_id'), { row, members: [] })
  for (const row of [...c.history_content].sort((a, b) => n(a, 'sequenceNo') - n(b, 'sequenceNo')))
    output.get(n(row, 'history_id'))!.members.push(n(row, 'content_id'))
  return output
}
export function storeHistories(c: UsbCatalog, entries: ReturnType<typeof histories>) {
  c.history = []
  c.history_content = []
  for (const [id, { row, members }] of entries) {
    c.history.push({ ...row, history_id: id })
    members.forEach((content_id, i) =>
      c.history_content.push({ history_id: id, content_id, sequenceNo: i + 1 })
    )
  }
}

function mergeHistory(c: UsbCatalog, device: UsbCatalog, base: UsbCatalog, choices: UsbChoices) {
  const d = histories(device),
    o = histories(c),
    b = histories(base)
  const signature = (item: ReturnType<typeof d.get>) => (item ? [item.row.name, item.members] : [])
  let high = c.history.reduce((max, r) => Math.max(max, n(r, 'history_id')), 0)
  let sequence = c.history.reduce((max, r) => Math.max(max, n(r, 'sequenceNo')), 0)
  let changed = false
  for (const id of new Set([...b.keys(), ...d.keys()])) {
    const l = d.get(id),
      r = o.get(id),
      prior = b.get(id)
    const left = signature(l),
      right = signature(r),
      start = signature(prior)
    if (same(left, right) || same(left, start)) continue
    if (!prior && l && r) {
      do {
        high++
      } while (o.has(high) || d.has(high))
      o.set(high, { ...l, row: { ...l.row, sequenceNo: ++sequence } })
      changed = true
      continue
    }
    if (!same(right, start)) {
      const pick = choices.pick({
        key: 'history:' + id,
        field: 'history',
        subjectId: id,
        baseline: String(prior?.row.name ?? ''),
        name: String(prior?.row.name ?? id),
        device: String(l?.row.name ?? ''),
        one: String(r?.row.name ?? '')
      })
      if (pick !== 'device') continue
    }
    changed = true
    if (!l) o.delete(id)
    else o.set(id, { ...l, row: { ...l.row, sequenceNo: r?.row.sequenceNo ?? ++sequence } })
  }
  if (changed) storeHistories(c, o)
}

// SQL may also contain precise cues stored in ANLZ. Check ordinary PDB rows
// against their SQL counterparts without treating SQL-only cue fields as PDB data.
function compatibleDeviceCues(device: UsbCatalog, one: UsbCatalog) {
  const byId = catalogIndex(one.cue, 'cue_id')
  const deviceIds = new Set(device.cue.map((row) => row.cue_id))
  if (
    one.cue.some(
      (row) => row.kind !== 101 && row.inUsec === row.outUsec && !deviceIds.has(row.cue_id)
    )
  )
    return false
  return device.cue.every((row) => {
    if (row.kind === 101) return true
    const peer = byId.get(n(row, 'cue_id'))
    return peer && cueFields.every((key) => row[key] === peer[key])
  })
}

// On a 7.2.16 playlist replacement the SQL side alone can mark the same
// analysis as re-exported. Accept the observed pair together, never arbitrary
// flag changes. Preserve both live values and compare all other fields normally.
function nativeReexport(device: CatalogRow, one: CatalogRow, prior: CatalogRow) {
  return (
    prior.analysedBits === 41 &&
    prior.contentLink === 0x0c0700 &&
    device.analysedBits === prior.analysedBits &&
    device.contentLink === prior.contentLink &&
    one.analysedBits === 105 &&
    one.contentLink === 0x0d0700 &&
    n(one, 'masterDbId') > 0 &&
    n(one, 'masterContentId') > 0 &&
    !!s(one, 'analysisDataFilePath') &&
    one.analysisDataFilePath === prior.analysisDataFilePath &&
    one.analysisDataFilePath === device.analysisDataFilePath &&
    ['cueUpdateCount', 'analysisDataUpdateCount', 'informationUpdateCount'].every(
      (field) => n(one, field) === n(device, field)
    )
  )
}

export function reconcileUsbCatalog(
  device: UsbCatalog,
  one: UsbCatalog,
  base: UsbCatalog,
  selections: Record<string, UsbSyncChoice> = {}
) {
  const choices = new UsbChoices(selections)
  const stable = catalogTables.filter(
    (t) => !['content', 'playlist', 'playlist_content', 'history', 'history_content'].includes(t)
  )
  const current = syncContent(one)
  const baseline = syncContent(base)
  const projected = deviceReferenceView(device, one)
  if (!one.content.length && !one.playlist.length && !same(current.property, baseline.property))
    throw new Error('空曲库没有共同来源')
  if (
    !compatibleRecords(device, projected, 'content', trackFields) ||
    !compatibleRecords(one, base, 'content', trackFields)
  ) {
    const field = trackFields.find(
      (key) =>
        !compatibleRecords(device, projected, 'content', ['content_id', key]) ||
        !compatibleRecords(one, base, 'content', ['content_id', key])
    )
    throw new Error('曲目或来源不匹配 ' + (field ?? 'content'))
  }
  const reference = differentReference(device, projected)
  if (reference) throw new Error('曲目关联记录不匹配 ' + reference)
  if (!sameBankRecords(device, one) || !compatibleDeviceCues(device, one))
    throw new Error('设备标点或 Hot Cue Bank 不匹配')
  if (!sameTags(device, one)) throw new Error('My Tag 目录或关联不匹配')
  for (const table of stable)
    if (catalogDigest(current, [table]) !== catalogDigest(baseline, [table]))
      throw new Error('OneLibrary 与快照记录不匹配 ' + table)
  const catalog = structuredClone(one)
  const originalTree = catalogTree(one)
  const tree = reconcileTree(catalogTree(device), originalTree, catalogTree(base), choices)
  if (!same(originalTree, tree)) storeTree(catalog, tree)
  const d = catalogIndex(device.content, 'content_id'),
    b = catalogIndex(base.content, 'content_id')
  const owners = new Map<string, string>()
  for (const row of [...device.content, ...one.content, ...base.content]) {
    const path = s(row, 'analysisDataFilePath').toLowerCase(),
      audio = s(row, 'path').toLowerCase()
    if (path) owners.set(path, owners.has(path) && owners.get(path) !== audio ? '' : audio)
  }
  const validColorIds = new Set(
    catalog.color.map((item) => n(item, 'color_id')).filter((id) => id >= 1 && id <= 8)
  )
  for (const row of catalog.content) {
    const id = n(row, 'content_id'),
      left = d.get(id)!,
      prior = b.get(id)!
    const reexported = nativeReexport(left, row, prior)
    for (const key of Object.keys(row)) {
      const l = key === 'color_id' ? (left[key] ?? 0) : left[key],
        r = key === 'color_id' ? (row[key] ?? 0) : row[key],
        before = key === 'color_id' ? (prior[key] ?? 0) : prior[key]
      if (localTrackFields.has(key)) continue
      if (reexported && (key === 'analysedBits' || key === 'contentLink')) continue
      if (key !== 'rating' && key !== 'color_id' && key !== 'analysisDataFilePath') {
        if (r !== before) throw new Error('快照与 OneLibrary 曲目字段不一致 ' + key)
        continue
      }
      if (l === r) continue
      if (
        key === 'analysisDataFilePath' &&
        [l, r].some(
          (value) =>
            !/^\/PIONEER\/USBANLZ\/.+\.DAT$/i.test(String(value)) ||
            !owners.get(String(value).toLowerCase())
        )
      )
        throw new Error('分析文件归属不明确')
      if (
        key === 'rating' &&
        [l, r].some((value) => !Number.isInteger(value) || Number(value) < 0 || Number(value) > 5)
      )
        throw new Error('曲目评分无效')
      if (key === 'color_id') {
        if (
          [l, r, before].some(
            (value) => !Number.isInteger(value) || Number(value) < 0 || Number(value) > 8
          )
        ) {
          throw new Error('曲目颜色标签无效')
        }
      }
      if (l === before) {
        if (
          key === 'color_id' &&
          Number(r) > 0 &&
          validColorIds.size > 0 &&
          !validColorIds.has(Number(r))
        ) {
          throw new Error('曲库缺少对应的颜色标签定义')
        }
        continue
      }
      if (
        r === before ||
        choices.pick({
          key: key + ':' + id,
          subjectId: id,
          baseline: String(before ?? ''),
          field: key === 'rating' ? 'rating' : key === 'color_id' ? 'color' : 'analysis',
          name: s(row, 'title'),
          device: String(l),
          one: String(r)
        }) === 'device'
      ) {
        if (
          key === 'color_id' &&
          Number(l) > 0 &&
          validColorIds.size > 0 &&
          !validColorIds.has(Number(l))
        ) {
          throw new Error('曲库缺少对应的颜色标签定义')
        }
        row[key] = l
      }
    }
  }
  mergeHistory(catalog, device, base, choices)
  choices.finish()
  validateCatalog(catalog)
  const mutable = ['content', 'playlist', 'playlist_content', 'history', 'history_content']
  const changed =
    !synchronizedCatalogs(device, catalog) ||
    !synchronizedCatalogs(device, one) ||
    catalogDigest(current, mutable) !== catalogDigest(baseline, mutable)
  return { catalog, changed, conflicts: choices.conflicts }
}
