import {
  type CatalogRow,
  type UsbCatalog,
  numberField as n,
  textField as s,
  catalogIndex,
  catalogColumns,
  validateCatalog,
  catalogDigest
} from './usbCatalog'
import { type UsbNode, UsbChoices, catalogTree, storeTree, same } from './usbSyncTree'
import { histories, storeHistories } from './usbReconcile'
import type { UsbSyncChoice } from '../../../shared/pioneerUsbSync'
import { localArtwork, related, relatedDifferences } from './usbSyncComparison'
import { usbPathKey } from './usbWritePlan'

function groupTree(nodes: UsbNode[]) {
  const groups = new Map<number, Map<string, UsbNode>>()
  for (const node of nodes) {
    const group = groups.get(node.parent) ?? new Map<string, UsbNode>()
    const key = identity(node)
    if (group.has(key)) throw new Error('同一路径包含同名歌单，不能唯一对应')
    group.set(key, node)
    groups.set(node.parent, group)
  }
  return groups
}
const identity = (node: UsbNode) => Number(node.folder) + ':' + node.name.toLowerCase()
function initialTree(a: UsbNode[], b: UsbNode[], choices: UsbChoices) {
  const left = groupTree(a),
    right = groupTree(b)
  let high = a.reduce((v, r) => Math.max(v, r.id), 0)
  const output: UsbNode[] = []
  function visit(ld: number | undefined, ro: number | undefined, parent: number, path: string) {
    const l = left.get(ld ?? -1),
      r = right.get(ro ?? -1)
    const names = new Set([...(l?.keys() ?? []), ...(r?.keys() ?? [])])
    let order = 0
    for (const [key, old] of l ?? []) {
      const peer = r?.get(key)
      const full = path + old.name
      let pick: UsbSyncChoice | undefined,
        copyName = ''
      if (peer && !old.folder && !same(old.members, peer.members)) {
        let suffix = 1
        do {
          copyName = old.name + ' (' + suffix++ + ')'
        } while (names.has(identity({ ...old, name: copyName })))
        pick =
          choices.pick({
            key: 'playlist:' + old.id,
            field: 'playlist',
            subjectId: old.id,
            peerId: peer.id,
            copyName,
            name: full,
            allowBoth: true,
            device: old.name,
            one: peer.name
          }) ?? 'both'
      }
      output.push({
        ...old,
        parent,
        order: order++,
        // PDB 不记录歌单封面。保留两份时，封面只属于 OneLibrary 副本。
        image: pick === 'both' ? old.image : old.image || peer?.image || 0,
        members: pick === 'one' ? peer!.members : old.members
      })
      if (old.folder) visit(old.id, peer?.id, old.id, full + ' / ')
      if (pick === 'both') {
        const copy = { ...peer!, id: ++high, parent, order: order++, name: copyName }
        names.add(identity(copy))
        output.push(copy)
      }
    }
    for (const [key, node] of r ?? []) {
      if (l?.has(key)) continue
      const id = ++high
      output.push({ ...node, id, parent, order: order++ })
      if (node.folder) visit(undefined, node.id, id, path + node.name + ' / ')
    }
  }
  visit(0, 0, 0, '')
  return output
}

function importRelated(c: UsbCatalog, source: UsbCatalog) {
  const indexes = new Map<string, Map<number, CatalogRow>>()
  const cache = new Map<string, number>()
  const highest = new Map<string, number>()
  const byValue = new Map<string, Map<string, number>>()
  function resolve(table: string, id: number): number {
    if (!id) return 0
    const key = table + ':' + id,
      field = table + '_id'
    if (cache.has(key)) return cache.get(key)!
    if (!indexes.has(table)) indexes.set(table, catalogIndex(source[table], field))
    const original = indexes.get(table)!.get(id)
    if (!original) throw new Error('找不到曲目的关联记录 ' + key)
    const row = { ...original }
    if (table === 'color') {
      if (
        id < 1 ||
        id > 8 ||
        c.color.some((entry) => {
          const cid = n(entry, 'color_id')
          return cid < 1 || cid > 8
        })
      ) {
        throw new Error('曲目颜色编号超出范围')
      }
      const existing = c.color.find((entry) => n(entry, 'color_id') === id)
      if (existing) {
        if (!s(existing, 'name').trim() && s(row, 'name').trim()) {
          existing.name = row.name
        }
      } else {
        c.color.push({ ...row, color_id: id })
      }
      cache.set(key, id)
      return id
    }
    if (table === 'album') {
      row.artist_id = resolve('artist', n(row, 'artist_id'))
      row.image_id = resolve('image', n(row, 'image_id'))
    }
    const signature = (entry: CatalogRow) =>
      JSON.stringify(catalogColumns[table].filter((k) => k !== field).map((k) => entry[k] ?? ''))
    let matches = byValue.get(table)
    if (!matches) {
      matches = new Map(c[table].map((entry) => [signature(entry), n(entry, field)]))
      byValue.set(table, matches)
    }
    const value = signature(row)
    const match = matches.get(value)
    let result: number
    if (match !== undefined) result = match
    else {
      result = (highest.get(table) ?? c[table].reduce((v, r) => Math.max(v, n(r, field)), 0)) + 1
      highest.set(table, result)
      matches.set(value, result)
      c[table].push({ ...row, [field]: result })
    }
    cache.set(key, result)
    return result
  }
  return resolve
}

function mergeTags(
  c: UsbCatalog,
  one: UsbCatalog,
  mapId: (id: number) => number,
  choices: UsbChoices
) {
  if (!one.myTag.length && !one.myTag_content.length) return
  const imported: CatalogRow[] = one.myTag_content.map((row) => ({
    ...row,
    content_id: mapId(n(row, 'content_id'))
  }))
  if (!c.myTag.length) {
    c.myTag = one.myTag
    c.myTag_content = imported
    c.property[0].myTagMasterDBID = one.property[0].myTagMasterDBID
    return
  }
  if (
    c.property[0].myTagMasterDBID !== one.property[0].myTagMasterDBID ||
    catalogDigest(c, ['myTag']) !== catalogDigest(one, ['myTag'])
  ) {
    const pick = choices.pick({
      key: 'tags',
      field: 'tags',
      subjectId: 0,
      name: 'My Tag',
      device: String(c.property[0].myTagMasterDBID),
      one: String(one.property[0].myTagMasterDBID)
    })
    if (pick === 'one') {
      c.myTag = one.myTag
      c.myTag_content = imported
      c.property[0].myTagMasterDBID = one.property[0].myTagMasterDBID
    }
    return
  }
  const used = new Set(c.myTag_content.map((r) => r.myTag_id + ':' + r.content_id))
  for (const row of imported)
    if (!used.has(row.myTag_id + ':' + row.content_id)) c.myTag_content.push(row)
}

function mergeCues(
  c: UsbCatalog,
  one: UsbCatalog,
  mapId: (id: number) => number,
  choices: UsbChoices
) {
  const existing = catalogIndex(c.cue, 'cue_id')
  const incoming = catalogIndex(one.cue, 'cue_id')
  let high = c.cue.reduce((v, r) => Math.max(v, n(r, 'cue_id')), 0)
  const add = (row: CatalogRow) => {
    const srcId = n(row, 'cue_id')
    const id = existing.has(srcId) ? ++high : srcId
    high = Math.max(id, high)
    const added = { ...row, cue_id: id, content_id: mapId(n(row, 'content_id')) }
    c.cue.push(added)
    existing.set(id, added)
    return id
  }
  const cueKey = (id: unknown, row: CatalogRow) => [id, row.kind, row.inUsec].join('/')
  const ordinary = new Map(
    c.cue.filter((r) => r.kind !== 101).map((row) => [cueKey(row.content_id, row), row])
  )
  for (const row of one.cue.filter((r) => r.kind !== 101)) {
    const id = mapId(n(row, 'content_id'))
    const match = ordinary.get(cueKey(id, row))
    if (match) Object.assign(match, row, { cue_id: match.cue_id, content_id: id })
    else add(row)
  }
  const banks = catalogIndex(c.hotCueBankList, 'hotCueBankList_id')
  for (const bank of one.hotCueBankList) {
    const id = n(bank, 'hotCueBankList_id')
    const current = banks.get(id)
    const old = c.hotCueBankList_cue.filter((r) => r.hotCueBankList_id === id)
    const fresh = one.hotCueBankList_cue.filter((r) => r.hotCueBankList_id === id)
    const slots = (rows: CatalogRow[], cues: Map<number, CatalogRow>, importing: boolean) =>
      rows
        .map((r) => {
          const cue = cues.get(n(r, 'cue_id'))!
          return [
            r.sequenceNo,
            importing ? mapId(n(cue, 'content_id')) : cue.content_id,
            cue.inUsec,
            cue.outUsec
          ].join('/')
        })
        .sort()
    if (current) {
      const a = slots(old, existing, false),
        b = slots(fresh, incoming, true)
      if (current.name === bank.name && same(a, b)) continue
      if (
        choices.pick({
          key: 'bank:' + id,
          field: 'bank',
          subjectId: id,
          name: s(current, 'name'),
          device: s(current, 'name'),
          one: s(bank, 'name')
        }) !== 'one'
      )
        continue
      c.hotCueBankList_cue = c.hotCueBankList_cue.filter((r) => r.hotCueBankList_id !== id)
      c.cue = c.cue.filter(
        (row) =>
          !old.some((link) => link.cue_id === row.cue_id) ||
          c.hotCueBankList_cue.some((link) => link.cue_id === row.cue_id)
      )
      Object.assign(current, bank)
    } else c.hotCueBankList.push(bank)
    for (const link of fresh)
      c.hotCueBankList_cue.push({ ...link, cue_id: add(incoming.get(n(link, 'cue_id'))!) })
  }
}

export function initialUsbMerge(
  device: UsbCatalog,
  one: UsbCatalog,
  selections: Record<string, UsbSyncChoice> = {}
) {
  const choices = new UsbChoices(selections)
  if (one.recommendedLike.length) throw new Error('暂不能合并推荐关联')
  const catalog = structuredClone(device)
  // The merged SQL catalog also serves as the common snapshot. Keep its own
  // device name when present, even if the two libraries were named differently.
  catalog.property[0].deviceName =
    s(one.property[0], 'deviceName') || s(device.property[0], 'deviceName')
  // Rebuild each library with its own menus and properties. The tag owner is
  // resolved separately below, since it describes actual relationships.
  for (const name of ['category', 'sort', 'menuItem']) catalog[name] = structuredClone(one[name])
  for (const key of ['backGroundColorType', 'createdDate', 'appName', 'appVersion'])
    catalog.property[0][key] = one.property[0][key]
  catalog.image = localArtwork(catalog.image, one.image)
  const changedReferences = relatedDifferences(catalog, one)
  const resolve = importRelated(catalog, one)
  // PDB has no search text. Keep OneLibrary's text on matching artists
  // and albums, without assigning it to an unrelated row with the same ID.
  for (const table of ['artist', 'album']) {
    const id = table + '_id'
    const peers = catalogIndex(one[table], id)
    for (const entry of catalog[table]) {
      const peer = peers.get(n(entry, id))
      if (peer && peer.name === entry.name && peer.artist_id === entry.artist_id) {
        entry.nameForSearch = peer.nameForSearch
        if (table === 'album') {
          entry.isComplation = peer.isComplation
          entry.image_id = resolve('image', n(peer, 'image_id'))
        }
      }
    }
  }
  const ids = new Map<number, number>(),
    paired = new Set<number>()
  const old = catalogIndex(catalog.content, 'content_id')
  const paths = new Map<string, CatalogRow[]>()
  for (const row of catalog.content) {
    const key = usbPathKey(s(row, 'path')),
      group = paths.get(key) ?? []
    group.push(row)
    paths.set(key, group)
  }
  let high = catalog.content.reduce((v, r) => Math.max(v, n(r, 'content_id')), 0)
  const start = high
  const describe = (r: CatalogRow) =>
    [s(r, 'title') || s(r, 'fileName'), n(r, 'masterDbId') + '/' + n(r, 'masterContentId')].join(
      ' · '
    )
  const metadata = [
    'title',
    'masterDbId',
    'masterContentId',
    'bpmx100',
    'length',
    'fileSize',
    'fileType',
    'samplingRate',
    ...Object.keys(related).filter((key) => key !== 'color_id')
  ]
  const annotated = new Set(one.cue.map((row) => row.content_id))
  for (const row of one.content) {
    const original = n(row, 'content_id')
    const matches = paths.get(usbPathKey(s(row, 'path'))) ?? []
    const available = matches.filter((r) => !paired.has(n(r, 'content_id')))
    const sameOrigin = available.filter(
      (r) => r.masterDbId === row.masterDbId && r.masterContentId === row.masterContentId
    )
    const match =
      available.length === 1
        ? available[0]
        : sameOrigin.length === 1
          ? sameOrigin[0]
          : available.find((r) => r.content_id === original)
    if (!match) {
      if (available.length) throw new Error('同一音频有多条记录，无法唯一配对')
      const imported: CatalogRow = { ...row, content_id: ++high }
      for (const [key, table] of Object.entries(related))
        imported[key] = resolve(table, n(row, key))
      ids.set(original, high)
      catalog.content.push(imported)
      continue
    }
    const id = n(match, 'content_id')
    const changedReference = (key: string) =>
      related[key] && row[key] === match[key]
        ? changedReferences.get(related[key] + ':' + row[key])
        : undefined
    const differences = metadata.filter(
      (key) => (row[key] ?? 0) !== (match[key] ?? 0) || changedReference(key)
    )
    const describeVersion = (r: CatalogRow) =>
      [
        describe(r),
        ...differences
          .filter((key) => key !== 'title' && !key.startsWith('master'))
          .map(
            (key) =>
              key + ' ' + (changedReference(key)?.[r === match ? 0 : 1] ?? String(r[key] ?? 0))
          )
      ].join(' · ')
    const useModern =
      differences.length > 0 &&
      choices.pick({
        key: 'metadata:' + id,
        subjectId: id,
        peerId: original,
        field: 'metadata',
        name: s(match, 'title'),
        device: describeVersion(match),
        one: describeVersion(row)
      }) === 'one'
    if (useModern) {
      for (const key of metadata)
        match[key] = related[key] ? resolve(related[key], n(row, key)) : row[key]
    }
    for (const key of [
      'djPlayCount',
      'titleForSearch',
      'isrc',
      'hasModified',
      'isKuvoDeliverStatusOn',
      'kuvoDeliveryComment',
      'cueUpdateCount',
      'analysisDataUpdateCount',
      'informationUpdateCount'
    ]) {
      match[key] = key === 'titleForSearch' && row.title !== match.title ? '' : row[key]
    }
    if (
      annotated.has(original) &&
      s(row, 'analysisDataFilePath').toLowerCase() !==
        s(match, 'analysisDataFilePath').toLowerCase()
    )
      throw new Error('标点对应的分析文件不同，不能安全合并')
    const oldPath = s(match, 'analysisDataFilePath'),
      onePath = s(row, 'analysisDataFilePath')
    if (oldPath.toLowerCase() !== onePath.toLowerCase() && onePath) {
      if (
        !oldPath ||
        choices.pick({
          key: 'analysis:' + id,
          field: 'analysis',
          subjectId: id,
          peerId: original,
          name: s(match, 'title'),
          device: oldPath,
          one: onePath
        }) === 'one'
      ) {
        match.analysisDataFilePath = onePath
        match.bpmx100 = row.bpmx100
        match.analysedBits = row.analysedBits
      }
    }
    ids.set(original, id)
    paired.add(id)
    for (const key of ['rating', 'color_id', 'djComment']) {
      if (key === 'color_id') {
        const existingColor = n(match, 'color_id')
        const incomingColor = n(row, 'color_id')
        if (existingColor < 0 || existingColor > 8 || incomingColor < 0 || incomingColor > 8) {
          throw new Error('曲目颜色编号超出范围')
        }
        if (!incomingColor || incomingColor === existingColor) continue
        const resolvedColor = resolve('color', incomingColor)
        if (
          !existingColor ||
          choices.pick({
            key: 'color_id:' + id,
            subjectId: id,
            peerId: original,
            field: 'color',
            name: s(match, 'title'),
            device: String(existingColor),
            one: String(resolvedColor)
          }) === 'one'
        ) {
          match.color_id = resolvedColor
        }
        continue
      }
      if (!row[key] || row[key] === match[key]) continue
      if (
        !match[key] ||
        choices.pick({
          key: key + ':' + id,
          subjectId: id,
          peerId: original,
          field: key === 'rating' ? 'rating' : 'comment',
          name: s(match, 'title'),
          device: String(match[key]),
          one: String(row[key])
        }) === 'one'
      )
        match[key] = row[key]
    }
  }
  function mapId(id: number) {
    const value = ids.get(id)
    if (!value) throw new Error('找不到合并曲目编号')
    return value
  }
  const modern = catalogTree(one).map((node) => ({
    ...node,
    image: resolve('image', node.image),
    members: node.members.map(mapId)
  }))
  storeTree(catalog, initialTree(catalogTree(device), modern, choices))
  const history = histories(device)
  let next = catalog.history.reduce((max, r) => Math.max(max, n(r, 'history_id')), 0)
  const signatures = new Set(
    [...history.values()].map((item) => JSON.stringify([item.row.name, item.members]))
  )
  for (const item of histories(one).values()) {
    const members = item.members.map(mapId)
    const signature = JSON.stringify([item.row.name, members])
    if (!signatures.has(signature)) {
      signatures.add(signature)
      history.set(++next, { row: { ...item.row, sequenceNo: history.size + 1 }, members })
    }
  }
  storeHistories(catalog, history)
  mergeTags(catalog, one, mapId, choices)
  mergeCues(catalog, one, mapId, choices)
  catalog.property[0].numberOfContents = catalog.content.length
  choices.finish()
  validateCatalog(catalog)
  return {
    catalog,
    conflicts: choices.conflicts,
    ids,
    deviceOnly: old.size - paired.size,
    oneOnly: high - start
  }
}
