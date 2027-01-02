import type { UsbSyncChoice, UsbSyncConflict, UsbTreeEdit } from '../../../shared/pioneerUsbSync'
import { type UsbCatalog, numberField as n, textField as s } from './usbCatalog'

export type UsbNode = {
  id: number
  parent: number
  order: number
  name: string
  folder: boolean
  members: number[]
  image: number
}
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export const orderedNodes = (nodes: UsbNode[]) =>
  nodes.slice().sort((a, b) => a.parent - b.parent || a.order - b.order || a.id - b.id)

export function validateTree(nodes: UsbNode[]) {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const positions = new Set<string>(),
    verified = new Set<number>()
  if (byId.size !== nodes.length) throw new Error('歌单编号重复')
  for (const node of nodes) {
    const key = node.parent + ':' + node.order
    if (
      node.id <= 0 ||
      node.id > 0x7fffffff ||
      node.order < 0 ||
      positions.has(key) ||
      (node.folder && node.members.length)
    )
      throw new Error('歌单编号、位置或成员无效')
    positions.add(key)
    const seen = new Set([node.id])
    let id = node.parent
    while (id) {
      const parent = byId.get(id)
      if (!parent?.folder || seen.has(id)) throw new Error('歌单目录循环或目标文件夹不存在')
      if (verified.has(id)) break
      seen.add(id)
      id = parent.parent
    }
    for (const entry of seen) verified.add(entry)
  }
}

export function catalogTree(c: UsbCatalog): UsbNode[] {
  const groups = new Map<number, number[]>()
  for (const row of c.playlist_content
    .slice()
    .sort((a, b) => n(a, 'sequenceNo') - n(b, 'sequenceNo'))) {
    const id = n(row, 'playlist_id'),
      members = groups.get(id) ?? []
    members.push(n(row, 'content_id'))
    groups.set(id, members)
  }
  const nodes = c.playlist.map((r) => {
    const id = n(r, 'playlist_id')
    return {
      id,
      parent: n(r, 'playlist_id_parent'),
      order: n(r, 'sequenceNo'),
      name: s(r, 'name'),
      folder: !!r.attribute,
      members: groups.get(id) ?? [],
      image: n(r, 'image_id')
    }
  })
  validateTree(nodes)
  return orderedNodes(nodes)
}
export function storeTree(c: UsbCatalog, nodes: UsbNode[]) {
  validateTree(nodes)
  const previous = new Map(c.playlist.map((row) => [n(row, 'playlist_id'), row]))
  const members = new Map<number, UsbCatalog[string]>()
  for (const row of c.playlist_content) {
    const id = n(row, 'playlist_id')
    const group = members.get(id) ?? []
    group.push(row)
    members.set(id, group)
  }
  c.playlist = nodes.map((node) => ({
    ...previous.get(node.id),
    playlist_id: node.id,
    playlist_id_parent: node.parent,
    name: node.name,
    sequenceNo: node.order,
    attribute: Number(node.folder),
    image_id: node.image || (previous.get(node.id)?.image_id === 0 ? 0 : null)
  }))
  c.playlist_content = nodes.flatMap((node) => {
    const slots = members.get(node.id) ?? []
    slots.sort((a, b) => n(a, 'sequenceNo') - n(b, 'sequenceNo'))
    if (
      slots.length === node.members.length &&
      slots.every((row, i) => row.content_id === node.members[i])
    )
      return slots
    return node.members.map((content_id, i) => ({
      playlist_id: node.id,
      content_id,
      sequenceNo: i + 1
    }))
  })
}

export function editUsbTree(source: UsbNode[], op: UsbTreeEdit) {
  const nodes = orderedNodes(source).map((node) => ({ ...node }))
  const node = op.type === 'create' ? undefined : nodes.find((node) => node.id === op.id)
  if (op.type !== 'create' && (!node || node.name !== op.expectedName))
    throw new Error('目标歌单已变化，请刷新后重试')
  const parent = op.type === 'rename' ? node!.parent : op.parentId
  if (parent !== 0 && !nodes.some((row) => row.id === parent && row.folder))
    throw new Error('目标文件夹不存在')
  const name = op.type === 'move' ? node!.name : op.name.trim()
  if (!name || name.length > 255 || /[\\/\x00-\x1f]/.test(name))
    throw new Error('请输入不含路径分隔符且不超过 255 字符的名称')
  if (
    nodes.some(
      (row) =>
        row.id !== node?.id &&
        row.parent === parent &&
        row.name.toLowerCase() === name.toLowerCase()
    )
  )
    throw new Error('此位置已有同名歌单或文件夹')
  if (op.type === 'rename') node!.name = name
  else {
    const siblings = nodes.filter((row) => row.parent === parent && row !== node)
    const at =
      op.type === 'create'
        ? 0
        : op.beforeId === undefined
          ? siblings.length
          : siblings.findIndex((row) => row.id === op.beforeId)
    if (at < 0) throw new Error('目标位置已变化')
    if (op.type === 'create') {
      const id = nodes.reduce((max, row) => Math.max(max, row.id), 0) + 1
      const created = { id, parent, name, order: 0, members: [], folder: op.isFolder, image: 0 }
      nodes.push(created)
      siblings.unshift(created)
    } else {
      const oldParent = node!.parent
      if (oldParent !== parent)
        nodes
          .filter((row) => row.parent === oldParent && row !== node)
          .forEach((row, i) => (row.order = i))
      node!.parent = parent
      siblings.splice(at, 0, node!)
    }
    siblings.forEach((row, i) => (row.order = i))
  }
  validateTree(nodes)
  return orderedNodes(nodes)
}

export type UsbConflictPlan = UsbSyncConflict & {
  subjectId: number
  peerId?: number
  orderIds?: { device: number[]; one: number[]; base: number[] }
}

export class UsbChoices {
  readonly conflicts: UsbConflictPlan[] = []
  private used = new Set<string>()
  constructor(private selections: Record<string, UsbSyncChoice> = {}) {}
  pick(conflict: UsbConflictPlan) {
    const choice = this.selections[conflict.key]
    if (!choice) {
      this.conflicts.push(conflict)
      return undefined
    }
    if (choice !== 'device' && choice !== 'one' && !(choice === 'both' && conflict.allowBoth))
      throw new Error('无效的冲突选择')
    this.used.add(conflict.key)
    return choice
  }
  finish() {
    if (Object.keys(this.selections).some((key) => !this.used.has(key)))
      throw new Error('冲突已变化，请重新核对')
  }
}

const counts = (ids: number[]) => {
  const map = new Map<number, number>()
  for (const id of ids) map.set(id, (map.get(id) ?? 0) + 1)
  return map
}
export function combineMembers(d: number[], o: number[], b: number[]) {
  const dc = counts(d),
    oc = counts(o),
    bc = counts(b)
  if (dc.size === oc.size && [...dc].every(([id, count]) => oc.get(id) === count)) return undefined
  // Counts alone cannot identify which occurrence disappeared. When a repeated
  // track changes, combine only disjoint edits anchored in the original order.
  const changesRepeatedTrack = [...new Set([...dc.keys(), ...oc.keys(), ...bc.keys()])].some(
    (id) => {
      const old = bc.get(id) ?? 0,
        left = dc.get(id) ?? 0,
        right = oc.get(id) ?? 0
      return Math.max(old, left, right) > 1 && (left !== old || right !== old)
    }
  )
  if (changesRepeatedTrack) {
    const splice = (rows: number[]) => {
      let start = 0,
        end = b.length,
        tail = rows.length
      while (start < end && b[start] === rows[start]) start++
      while (end > start && tail > start && b[end - 1] === rows[tail - 1]) {
        end--
        tail--
      }
      return { start, end, insert: rows.slice(start, tail) }
    }
    const [first, last] = [splice(d), splice(o)].sort((a, b) => a.start - b.start || a.end - b.end)
    if (first.end > last.start || first.start === last.start) return undefined
    const affected = new Set([...b.slice(first.start, first.end), ...first.insert])
    if ([...b.slice(last.start, last.end), ...last.insert].some((id) => affected.has(id)))
      return undefined
    return [
      ...b.slice(0, first.start),
      ...first.insert,
      ...b.slice(first.end, last.start),
      ...last.insert,
      ...b.slice(last.end)
    ]
  }
  const remove = new Map<number, number>()
  for (const [id, count] of bc)
    remove.set(id, Math.max(0, Math.min(count, oc.get(id) ?? 0) - (dc.get(id) ?? 0)))
  const result = o.filter((id) => {
    const left = remove.get(id) ?? 0
    if (!left) return true
    remove.set(id, left - 1)
    return false
  })
  const seen = new Map<number, number>()
  for (const id of d) {
    const times = (seen.get(id) ?? 0) + 1
    seen.set(id, times)
    if (times > Math.max(bc.get(id) ?? 0, oc.get(id) ?? 0)) result.push(id)
  }
  return result
}

export function reconcileTree(
  device: UsbNode[],
  one: UsbNode[],
  base: UsbNode[],
  choices: UsbChoices
) {
  const [old, modern, original] = [device, one, base].map(
    (nodes) => new Map(nodes.map((row) => [row.id, row]))
  )
  const merged = new Map<number, UsbNode>()
  const display = (v: unknown) => (Array.isArray(v) ? '' : String(v))
  for (const b of base) {
    const l = old.get(b.id),
      r = modern.get(b.id)
    if (!l || !r) {
      const survivor = l ?? r
      if (!survivor || same({ ...survivor, order: b.order, image: b.image }, b)) continue
      const pick = choices.pick({
        key: b.id + ':existence',
        subjectId: b.id,
        baseline: b.name,
        field: 'existence',
        name: b.name,
        device: l?.name ?? '',
        one: r?.name ?? ''
      })
      if (!pick || (pick === 'device' ? l : r)) merged.set(b.id, { ...survivor })
      continue
    }
    if (l.folder !== b.folder || r.folder !== b.folder) throw new Error('歌单类型已变化')
    function resolve<T>(
      field: UsbSyncConflict['field'],
      a: T,
      d: T,
      o: T,
      auto?: () => T | undefined
    ) {
      if (same(d, o) || same(a, d)) return o
      if (same(a, o)) return d
      const combined = auto?.()
      if (combined !== undefined) return combined
      const pick = choices.pick({
        key: b.id + ':' + field,
        subjectId: b.id,
        baseline: display(a),
        field,
        name: b.name,
        device: display(d),
        one: display(o)
      })
      return pick === 'one' ? o : pick === 'device' ? d : a
    }
    merged.set(b.id, {
      ...r,
      name: resolve('name', b.name, l.name, r.name),
      parent: resolve('parent', b.parent, l.parent, r.parent),
      members: resolve('members', b.members, l.members, r.members, () =>
        combineMembers(l.members, r.members, b.members)
      )
    })
  }
  for (const row of one) if (!original.has(row.id)) merged.set(row.id, { ...row })
  let highest = one.reduce((v, row) => Math.max(v, row.id), 0)
  const remap = new Map<number, number>()
  const pending = device.filter((row) => !original.has(row.id) && !same(row, modern.get(row.id)))
  for (const row of pending) {
    if (!merged.has(row.id)) {
      remap.set(row.id, row.id)
      continue
    }
    while (merged.has(++highest) || old.has(highest) || original.has(highest)) continue
    remap.set(row.id, highest)
  }
  for (const row of pending) {
    const id = remap.get(row.id)!
    merged.set(id, { ...row, id, parent: remap.get(row.parent) ?? row.parent })
  }
  for (const row of base) {
    const node = merged.get(row.id)
    if (
      node &&
      node.parent !== row.parent &&
      old.get(row.id)?.parent === node.parent &&
      remap.has(node.parent)
    ) {
      node.parent = remap.get(node.parent)!
    }
  }
  const nodes = [...merged.values()]
  for (const node of nodes) if (node.parent && !merged.has(node.parent)) node.parent = 0
  const groups = (rows: UsbNode[], legacy = false) => {
    const result = new Map<number, number[]>()
    for (const row of rows) {
      const id = legacy ? (remap.get(row.id) ?? row.id) : row.id
      const parent = legacy ? (remap.get(row.parent) ?? row.parent) : row.parent
      if (merged.get(id)?.parent !== parent) continue
      const list = result.get(parent) ?? []
      list.push(id)
      result.set(parent, list)
    }
    return result
  }
  const [d, o, b, all] = [
    groups(device, true),
    groups(one),
    groups(base),
    groups(orderedNodes(nodes))
  ]
  for (const [parent, ids] of all) {
    const left = d.get(parent) ?? [],
      right = o.get(parent) ?? [],
      prior = b.get(parent) ?? []
    const ls = new Set(left),
      rs = new Set(right),
      bs = new Set(prior)
    const common = (id: number) => ls.has(id) && rs.has(id) && bs.has(id)
    const dl = left.filter(common),
      ol = right.filter(common),
      bl = prior.filter(common)
    let preferOld = (!same(dl, bl) || left.some((id) => !rs.has(id))) && same(ol, bl)
    if (!same(dl, ol) && !same(dl, bl) && !same(ol, bl)) {
      preferOld =
        choices.pick({
          key: parent + ':order',
          field: 'order',
          subjectId: parent,
          orderIds: { device: dl, one: ol, base: bl },
          name: merged.get(parent)?.name ?? '/',
          device: display(dl),
          one: display(ol)
        }) === 'device'
    }
    const list = [
      ...new Set([...(preferOld ? left : right), ...(preferOld ? right : left), ...ids])
    ]
    const source = preferOld ? old : modern
    const preserve =
      same(list, preferOld ? left : right) && list.every((id) => source.get(id)?.parent === parent)
    list.forEach((id, index) => (merged.get(id)!.order = preserve ? source.get(id)!.order : index))
  }
  validateTree(nodes)
  return orderedNodes(nodes)
}
