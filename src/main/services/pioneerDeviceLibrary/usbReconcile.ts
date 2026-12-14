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

export function synchronizedCatalogs(a: UsbCatalog, b: UsbCatalog) {
  return (
    compatibleRecords(a, b, 'content', [...trackFields, 'analysisDataFilePath', 'rating']) &&
    compatibleRecords(a, b, 'playlist', playlistFields) &&
    compatibleRecords(a, b, 'history', historyFields) &&
    sameBankRecords(a, b) &&
    sameTags(a, b) &&
    catalogDigest(a, ['playlist_content', 'history_content']) ===
      catalogDigest(b, ['playlist_content', 'history_content'])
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

// 设备显示偏好由各库独立保存。只在同步比较中排除显示字段，保留菜单项身份、
// 曲库来源和版本。写入与读回仍校验完整记录。
function syncContent(c: UsbCatalog): UsbCatalog {
  return {
    ...c,
    property: c.property.map((row) => ({ ...row, deviceName: undefined })),
    category: c.category.map((row) => ({ ...row, sequenceNo: undefined, isVisible: undefined })),
    sort: c.sort.map((row) => ({
      ...row,
      sequenceNo: undefined,
      isVisible: undefined,
      isSelectedAsSubColumn: undefined
    }))
  }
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
  if (!one.content.length && !one.playlist.length && !same(current.property, baseline.property))
    throw new Error('空曲库没有共同来源')
  if (
    !compatibleRecords(device, one, 'content', trackFields) ||
    !compatibleRecords(one, base, 'content', trackFields) ||
    !sameBankRecords(device, one) ||
    !sameTags(device, one) ||
    catalogDigest(current, stable) !== catalogDigest(baseline, stable)
  )
    throw new Error('快照与主库的曲目、标点或关联记录不匹配')
  const catalog = structuredClone(one)
  const tree = reconcileTree(catalogTree(device), catalogTree(one), catalogTree(base), choices)
  if (!same(catalogTree(one), tree)) storeTree(catalog, tree)
  const d = catalogIndex(device.content, 'content_id'),
    b = catalogIndex(base.content, 'content_id')
  const owners = new Map<string, string>()
  for (const row of [...device.content, ...one.content, ...base.content]) {
    const path = s(row, 'analysisDataFilePath').toLowerCase(),
      audio = s(row, 'path').toLowerCase()
    if (path) owners.set(path, owners.has(path) && owners.get(path) !== audio ? '' : audio)
  }
  for (const row of catalog.content) {
    const id = n(row, 'content_id'),
      left = d.get(id)!,
      prior = b.get(id)!
    for (const key of Object.keys(row)) {
      const l = left[key],
        r = row[key],
        before = prior[key]
      if (key !== 'rating' && key !== 'analysisDataFilePath') {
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
      if (l === before) continue
      if (
        r === before ||
        choices.pick({
          key: key + ':' + id,
          subjectId: id,
          baseline: String(before ?? ''),
          field: key === 'rating' ? 'rating' : 'analysis',
          name: s(row, 'title'),
          device: String(l),
          one: String(r)
        }) === 'device'
      )
        row[key] = l
    }
  }
  mergeHistory(catalog, device, base, choices)
  choices.finish()
  validateCatalog(catalog)
  const baseDigest = catalogDigest(baseline)
  const changed =
    !synchronizedCatalogs(device, catalog) ||
    catalogDigest(syncContent(catalog)) !== baseDigest ||
    catalogDigest(current) !== baseDigest
  return { catalog, changed, conflicts: choices.conflicts }
}
