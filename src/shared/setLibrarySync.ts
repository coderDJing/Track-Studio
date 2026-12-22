import { normalizeSetOrderBlocks } from './setOrderBlocks'

export const SET_SYNC_ROOT = '00000000-0000-4000-8000-000000000001'
export const SET_SYNC_VERSION = 1

export type SetSyncAsset = { sha256: string; size: number }
export type SetSyncNode = {
  id: string
  parentId: string
  name: string
  type: 'dir' | 'setList'
  order: number | null
}
export type SetSyncItem = {
  id: string
  playlistId: string
  order: number
  createdAtMs: number
  fileName: string
  audio: SetSyncAsset
  analysis: SetSyncAsset
  waveform: SetSyncAsset | null
  blockId: string | null
  analysisLocked?: boolean
}
export type SetSyncSnapshot = {
  protocolVersion: number
  revision: number
  nodes: SetSyncNode[]
  items: SetSyncItem[]
}
export type SetSyncResolution = 'local' | 'cloud'
export type SetSyncEnableResult = {
  enabled: boolean
  error?: 'SET_SYNC_USER_KEY_REQUIRED'
}
export type SetSyncDecision = {
  resolution: SetSyncResolution
  conflictToken: string
  choices?: Record<string, SetSyncResolution>
}
export type SetSyncConflict = {
  id: string
  name: string
  field: string
  local: unknown
  cloud: unknown
}
export type SetSyncConflictValue =
  | { kind: 'text'; text: string }
  | { kind: 'number' | 'date'; value: number }
  | { kind: 'asset'; size: number; fingerprint: string }
  | { kind: 'folder' | 'playlist' | 'root' | 'removed' | 'absent' | 'empty' }
export type SetSyncConflictSide = { location: string; value: SetSyncConflictValue }
export type SetSyncConflictPreview = Pick<SetSyncConflict, 'id' | 'name' | 'field'> & {
  local: SetSyncConflictSide
  cloud: SetSyncConflictSide
}
export type SetSyncStatus = {
  running: boolean
  phase: 'idle' | 'queued' | 'scanning' | 'uploading' | 'downloading' | 'applying'
  done: number
  total: number
  result: 'idle' | 'success' | 'unchanged' | 'conflicts' | 'failed' | 'cancelled'
  error: string
  conflicts: SetSyncConflictPreview[]
  conflictToken: string | null
  lastSuccessAt: number
}

export const emptySetSnapshot = (): SetSyncSnapshot => ({
  protocolVersion: SET_SYNC_VERSION,
  revision: 0,
  nodes: [],
  items: []
})

export function stableSetJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableSetJson).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableSetJson(record[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export const sameSetValue = (a: unknown, b: unknown): boolean =>
  stableSetJson(a) === stableSetJson(b)

/** Three-way field merge. A conflict leaves both machines untouched until explicitly resolved. */
export function mergeSetSnapshots(
  base: SetSyncSnapshot,
  local: SetSyncSnapshot,
  cloud: SetSyncSnapshot,
  resolution?: SetSyncResolution
): { snapshot: SetSyncSnapshot; conflicts: SetSyncConflict[] } {
  const conflicts: SetSyncConflict[] = []
  const mergeEntities = <T extends { id: string }>(
    before: T[],
    ours: T[],
    theirs: T[],
    relatedFields?: (left: T, right: T) => readonly (keyof T)[]
  ): T[] => {
    const b = new Map(before.map((item) => [item.id, item]))
    const l = new Map(ours.map((item) => [item.id, item]))
    const r = new Map(theirs.map((item) => [item.id, item]))
    const merged: T[] = []
    for (const id of new Set([...b.keys(), ...l.keys(), ...r.keys()])) {
      const previous = b.get(id)
      const left = l.get(id)
      const right = r.get(id)
      const choose = (field: string, lv: unknown, rv: unknown): unknown => {
        const entity = left || right
        const name =
          entity && 'name' in entity
            ? String(entity.name)
            : entity && 'fileName' in entity
              ? String(entity.fileName)
              : id
        conflicts.push({
          id,
          name,
          field,
          local: lv ?? null,
          cloud: rv ?? null
        })
        return resolution === 'local' ? lv : rv
      }
      if (sameSetValue(left, right)) {
        if (left) merged.push(left)
      } else if (sameSetValue(previous, left)) {
        if (right) merged.push(right)
      } else if (sameSetValue(previous, right)) {
        if (left) merged.push(left)
      } else if (!left || !right || !previous) {
        const selected = choose('entity', left, right) as T | undefined
        if (selected) merged.push(selected)
      } else {
        const next = { ...right }
        const mergeValue = <V>(field: string, pv: V, lv: V, rv: V): V => {
          if (sameSetValue(lv, rv) || sameSetValue(pv, rv)) return lv
          if (sameSetValue(pv, lv)) return rv
          return choose(field, lv, rv) as V
        }
        const related = relatedFields?.(left, right) || []
        if (related.length) {
          const bundle = (entity: T) => Object.fromEntries(related.map((key) => [key, entity[key]]))
          Object.assign(
            next,
            mergeValue(String(related[0]), bundle(previous), bundle(left), bundle(right))
          )
        }
        for (const field of Object.keys(left) as (keyof T)[]) {
          if (field === 'id' || related.includes(field)) continue
          next[field] = mergeValue(String(field), previous[field], left[field], right[field])
        }
        merged.push(next)
      }
    }
    return merged.sort((a, b) => a.id.localeCompare(b.id))
  }
  const normalizeItems = (items: SetSyncItem[]): SetSyncItem[] =>
    items.map((item) => ({
      ...item,
      blockId: item.blockId ?? null,
      analysisLocked: item.analysisLocked ?? false
    }))
  const snapshot: SetSyncSnapshot = {
    protocolVersion: SET_SYNC_VERSION,
    revision: cloud.revision,
    nodes: mergeEntities(base.nodes, local.nodes, cloud.nodes),
    items: mergeEntities(
      normalizeItems(base.items),
      normalizeItems(local.items),
      normalizeItems(cloud.items),
      (left, right) =>
        sameSetValue(left.audio, right.audio)
          ? []
          : ['audio', 'fileName', 'analysis', 'waveform', 'analysisLocked']
    )
  }
  reconcileSetTopology(snapshot, local, cloud, conflicts, resolution)
  normalizeSetSnapshotBlocks(snapshot)
  snapshot.nodes = resolveSetSiblingNames(snapshot.nodes)
  return { snapshot, conflicts }
}

/**
 * 按合并后的歌单曲目顺序归整排歌块：被跨端改序拆散、或删剩不足两首的块自动解散，
 * 保证写回云端与本机落库后的块状态完全一致。
 */
export function normalizeSetSnapshotBlocks(snapshot: SetSyncSnapshot): void {
  const byPlaylist = new Map<string, SetSyncItem[]>()
  for (const item of snapshot.items) {
    const list = byPlaylist.get(item.playlistId)
    if (list) list.push(item)
    else byPlaylist.set(item.playlistId, [item])
  }
  const normalizedBlockByItem = new Map<string, string>()
  for (const playlistItems of byPlaylist.values()) {
    const ordered = [...playlistItems].sort(
      (a, b) => a.order - b.order || a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id)
    )
    const grouped = new Map<string, string[]>()
    for (const item of ordered) {
      if (!item.blockId) continue
      const memberIds = grouped.get(item.blockId)
      if (memberIds) memberIds.push(item.id)
      else grouped.set(item.blockId, [item.id])
    }
    if (!grouped.size) continue
    const blocks = normalizeSetOrderBlocks(
      ordered.map((item) => item.id),
      [...grouped].map(([id, itemIds]) => ({ id, itemIds }))
    )
    for (const block of blocks) {
      for (const itemId of block.itemIds) normalizedBlockByItem.set(itemId, block.id)
    }
  }
  snapshot.items = snapshot.items.map((item) => ({
    ...item,
    blockId: normalizedBlockByItem.get(item.id) ?? null
  }))
}

type SetNodeType = SetSyncNode['type']
type SetNodeMap = Map<string, SetSyncNode>

function reconcileSetTopology(
  snapshot: SetSyncSnapshot,
  local: SetSyncSnapshot,
  cloud: SetSyncSnapshot,
  conflicts: SetSyncConflict[],
  resolution?: SetSyncResolution
): void {
  const localNodes = new Map(local.nodes.map((node) => [node.id, node]))
  const cloudNodes = new Map(cloud.nodes.map((node) => [node.id, node]))
  const [preferred, other] =
    resolution === 'local' ? [localNodes, cloudNodes] : [cloudNodes, localNodes]
  const preferredItems = new Map(
    (resolution === 'local' ? local : cloud).items.map((item) => [item.id, item])
  )
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]))
  const items = new Map(snapshot.items.map((item) => [item.id, item]))
  const reported = new Set(conflicts.map(({ field, id }) => field + '/' + id))
  const report = (conflict: SetSyncConflict) => {
    const key = conflict.field + '/' + conflict.id
    if (reported.has(key)) return
    reported.add(key)
    conflicts.push(conflict)
  }
  const parentFrom = (source: SetNodeMap, id: string, type: SetNodeType) => {
    const parent = source.get(id)
    return parent?.type === type ? parent : undefined
  }
  const parentExists = (id: string, type: SetNodeType) =>
    (id === SET_SYNC_ROOT && type === 'dir') || nodes.get(id)?.type === type
  let changed: boolean
  const restorePreferredAncestors = (start: SetSyncNode) => {
    let parent: SetSyncNode | undefined = start
    while (parent && !parentExists(parent.id, parent.type)) {
      nodes.set(parent.id, parent)
      changed = true
      parent = preferred.get(parent.parentId)
    }
  }
  const requireParent = (
    id: string,
    type: SetNodeType,
    preferredLocation: string | undefined
  ): string | undefined => {
    if (parentExists(id, type)) return id

    const chosen = parentFrom(preferred, id, type)
    const alternate = parentFrom(other, id, type)
    const parent = chosen ?? alternate
    if (!parent) return undefined
    report({
      id,
      name: parent.name,
      field: 'children',
      local: localNodes.get(id) ?? null,
      cloud: cloudNodes.get(id) ?? null
    })
    if (chosen) {
      restorePreferredAncestors(chosen)
      return id
    }

    // The selected side may still contain the child in its previous location.
    if (preferredLocation) {
      const previous = parentFrom(preferred, preferredLocation, type)
      if (previous) restorePreferredAncestors(previous)
    }
    return preferredLocation
  }

  const findCycles = () => {
    const visited = new Set<string>()
    const cycles: string[] = []
    for (const node of nodes.values()) {
      const chain = new Map<string, number>()
      let current: SetSyncNode | undefined = node
      while (current && !visited.has(current.id)) {
        visited.add(current.id)
        chain.set(current.id, chain.size)
        current = nodes.get(current.parentId)
      }
      if (!current) continue
      const start = chain.get(current.id)
      if (start !== undefined) cycles.push(...[...chain.keys()].slice(start))
    }
    return cycles
  }

  // A reparented node can expose another missing ancestor or a cycle formed by independent moves.
  do {
    changed = false
    for (const node of nodes.values()) {
      const parentId = requireParent(node.parentId, 'dir', preferred.get(node.id)?.parentId)
      if (parentId === node.parentId) continue
      if (parentId) nodes.set(node.id, { ...node, parentId })
      else nodes.delete(node.id)
      changed = true
    }
    for (const item of items.values()) {
      const playlistId = requireParent(
        item.playlistId,
        'setList',
        preferredItems.get(item.id)?.playlistId
      )
      if (playlistId === item.playlistId) continue
      if (playlistId) items.set(item.id, { ...item, playlistId })
      else items.delete(item.id)
      changed = true
    }
    for (const id of findCycles()) {
      const node = nodes.get(id)!
      const chosen = preferred.get(id)
      report({
        id,
        name: node.name,
        field: 'parentId',
        local: localNodes.get(id)?.parentId ?? null,
        cloud: cloudNodes.get(id)?.parentId ?? null
      })
      if (!chosen || chosen.parentId === node.parentId) continue
      nodes.set(id, { ...node, parentId: chosen.parentId })
      const parent = preferred.get(chosen.parentId)
      if (parent) restorePreferredAncestors(parent)
      changed = true
    }
  } while (changed)

  snapshot.nodes = [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id))
  snapshot.items = [...items.values()].sort((a, b) => a.id.localeCompare(b.id))
}

const setSyncSiblingNameKey = (parentId: string, name: string): string =>
  parentId + '/' + name.normalize('NFC').toLowerCase()

function resolveSetSiblingNames(nodes: SetSyncNode[]): SetSyncNode[] {
  const originalNames = new Set(
    nodes.map(({ parentId, name }) => setSyncSiblingNameKey(parentId, name))
  )
  const usedNames = new Set<string>()
  const encoder = new TextEncoder()
  return nodes.map((node) => {
    const key = setSyncSiblingNameKey(node.parentId, node.name)
    if (!usedNames.has(key)) {
      usedNames.add(key)
      return node
    }

    for (let index = 1; ; index++) {
      const suffix = index === 1 ? ` (${node.id})` : ` (${node.id}-${index})`
      let bytes = encoder.encode(suffix).length
      let prefix = ''
      for (const character of node.name) {
        bytes += encoder.encode(character).length
        if (bytes > 255) break
        prefix += character
      }
      const name = prefix + suffix
      const candidate = setSyncSiblingNameKey(node.parentId, name)
      if (originalNames.has(candidate) || usedNames.has(candidate)) continue
      usedNames.add(candidate)
      return { ...node, name }
    }
  })
}
