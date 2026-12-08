import { EXACT_SET_ORDER_LIMIT } from './setAutoOrderSearch'

/** 自动排歌块：只锁内部顺序，整块仍可挪到别的位置。 */
export type SetOrderBlock = {
  id: string
  itemIds: string[]
}

export type SetOrderBlockSong = {
  setItemId?: string
  playlistTrackNumber?: number
  orderBlockId?: string
}

type BlockInput = { id?: string; itemIds?: readonly unknown[] }

const cleanId = (id: string | undefined) => (typeof id === 'string' ? id.trim() : '')

/**
 * 只保留当前歌单里真实存在、互不重叠、并且仍然连在一起的块。
 * 被拆开、只剩一首、或引用了已经不在的曲目时，这块就解散。
 */
export function normalizeSetOrderBlocks(
  orderedItemIds: readonly string[],
  blocks: readonly BlockInput[]
): SetOrderBlock[] {
  const index = new Map(orderedItemIds.map((id, position) => [id, position]))
  const used = new Set<string>()
  const normalized: SetOrderBlock[] = []
  for (const block of blocks) {
    if (!block || !Array.isArray(block.itemIds)) continue
    const unique: string[] = []
    for (const itemId of block.itemIds) {
      if (typeof itemId !== 'string' || !index.has(itemId) || unique.includes(itemId)) continue
      unique.push(itemId)
    }
    if (unique.length < 2 || unique.some((itemId) => used.has(itemId))) continue
    const positions = unique.map((itemId) => index.get(itemId)!).sort((a, b) => a - b)
    if (positions[positions.length - 1] - positions[0] + 1 !== positions.length) continue
    for (const itemId of unique) used.add(itemId)
    normalized.push({
      id: cleanId(block.id) || `block-${positions[0]}`,
      itemIds: positions.map((position) => orderedItemIds[position])
    })
  }
  return normalized
}

/** 锁定要求选中的是当前顺序里的一段连续曲目。解除只把选中的曲目移出块，剩下的仍成块。 */
export function applySetOrderBlockEdit(
  orderedItemIds: readonly string[],
  blocks: readonly SetOrderBlock[],
  op: 'lock' | 'unlock',
  itemIds: readonly string[]
): SetOrderBlock[] | null {
  const current = normalizeSetOrderBlocks(orderedItemIds, blocks)
  const selected = [...new Set(itemIds.filter((id) => orderedItemIds.includes(id)))]
  if (op === 'unlock') {
    const selectedSet = new Set(selected)
    const trimmed = current
      .map((block) => ({
        id: block.id,
        itemIds: block.itemIds.filter((id) => !selectedSet.has(id))
      }))
      .filter((block) => block.itemIds.length >= 2)
    // 剩下的成员如果被别的曲目隔开、凑不满两首，就没法再当成一块。
    return normalizeSetOrderBlocks(orderedItemIds, trimmed)
  }
  if (selected.length < 2) return null
  const index = new Map(orderedItemIds.map((id, position) => [id, position]))
  const positions = selected.map((id) => index.get(id)!).sort((a, b) => a - b)
  if (positions[positions.length - 1] - positions[0] + 1 !== selected.length) return null
  const itemIdsOrdered = positions.map((position) => orderedItemIds[position])
  const selectedSet = new Set(itemIdsOrdered)
  const kept = current.filter((block) => block.itemIds.every((id) => !selectedSet.has(id)))
  const exact = current.find(
    (block) =>
      block.itemIds.length === itemIdsOrdered.length &&
      block.itemIds.every((id, position) => id === itemIdsOrdered[position])
  )
  if (exact && kept.length === current.length - 1) return current
  return [...kept, { id: '', itemIds: itemIdsOrdered }]
}

/** 右键菜单：整段都属于同一块时解除，连续两首以上则锁定。 */
export function setOrderBlockMenuAction(
  songs: readonly SetOrderBlockSong[]
): 'lock' | 'unlock' | null {
  const rows = songs.filter((song) => !!song.setItemId)
  if (!rows.length) return null
  const blockId = rows[0]?.orderBlockId
  if (blockId && rows.every((song) => song.orderBlockId === blockId)) return 'unlock'
  if (rows.length < 2) return null
  const numbers = rows.map((song) => song.playlistTrackNumber)
  if (numbers.some((number) => !Number.isInteger(number))) return null
  const sorted = [...(numbers as number[])].sort((a, b) => a - b)
  if (new Set(sorted).size !== sorted.length) return null
  if (sorted[sorted.length - 1] - sorted[0] + 1 !== sorted.length) return null
  return 'lock'
}

/** 按眼前顺序判断：同块可解除；当前列表里连续两首以上可锁定。 */
export function setOrderBlockActionForOrderedIds(
  orderedItemIds: readonly string[],
  selectedIds: readonly string[],
  blocks: readonly SetOrderBlock[]
): 'lock' | 'unlock' | null {
  const index = new Map(orderedItemIds.map((id, position) => [id, position]))
  const selected = [...new Set(selectedIds.filter((id) => index.has(id)))]
  if (!selected.length) return null
  const blockByItem = new Map<string, string>()
  for (const block of blocks) {
    for (const id of block.itemIds) blockByItem.set(id, block.id)
  }
  const blockId = blockByItem.get(selected[0]!)
  if (blockId && selected.every((id) => blockByItem.get(id) === blockId)) return 'unlock'
  if (selected.length < 2) return null
  const positions = selected.map((id) => index.get(id)!).sort((a, b) => a - b)
  if (positions[positions.length - 1]! - positions[0]! + 1 !== selected.length) return null
  return 'lock'
}

type BlockRow = { id: string; blockId?: string }

/** 拖动块里任意一首时，把整块带上，内部相对顺序仍由列表本身决定。 */
export function expandBlockMemberIds(
  songs: readonly BlockRow[],
  sourceIds: readonly string[]
): string[] {
  const blockById = new Map(songs.map((song) => [song.id, song.blockId]))
  const blocks = new Set<string>()
  for (const id of sourceIds) {
    const blockId = blockById.get(id)
    if (blockId) blocks.add(blockId)
  }
  if (!blocks.size) return [...sourceIds]
  const seen = new Set(sourceIds)
  const extra = songs
    .filter((song) => song.blockId && blocks.has(song.blockId) && !seen.has(song.id))
    .map((song) => song.id)
  return [...sourceIds, ...extra]
}

/**
 * 插入点如果落在另一块中间，就吸到这块的外侧，避免把别的曲目插进块里。
 * 正在被整块拖走的那一块不吸边。
 */
export function snapBlockInsertIndex(
  songs: readonly BlockRow[],
  sourceIds: readonly string[],
  targetIndex: number
): number {
  const moving = new Set(expandBlockMemberIds(songs, sourceIds))
  const index = Math.max(0, Math.min(songs.length, targetIndex))
  const left = songs[index - 1]
  const right = songs[index]
  if (!left?.blockId || left.blockId !== right?.blockId) return index
  if (moving.has(left.id) && moving.has(right.id)) return index
  let start = index - 1
  while (start > 0 && songs[start - 1]?.blockId === left.blockId) start -= 1
  let end = index
  while (end < songs.length && songs[end]?.blockId === left.blockId) end += 1
  return index - start <= end - index ? start : end
}

export type UnitOrderCosts = {
  edge: (from: number, to: number) => number
  position: (unit: number, start: number) => number
  movement: (unit: number, start: number) => number
  fits: (start: number, width: number) => boolean
}

const sequenceScore = (
  order: readonly number[],
  widths: readonly number[],
  costs: UnitOrderCosts,
  count: number,
  pinFirst: boolean
) => {
  if (order.length !== widths.length || new Set(order).size !== order.length) return Infinity
  if (pinFirst && order[0] !== 0) return Infinity
  let slot = 0
  let total = 0
  for (let index = 0; index < order.length; index += 1) {
    const unit = order[index]
    const width = widths[unit]
    if (!costs.fits(slot, width)) return Infinity
    if (index > 0) total += costs.edge(order[index - 1], unit) * count
    total += costs.position(unit, slot) * count + costs.movement(unit, slot)
    slot += width
  }
  return slot === count ? total : Infinity
}

function exactUnitOrder(
  widths: readonly number[],
  costs: UnitOrderCosts,
  pinFirst: boolean,
  count: number
) {
  const unitCount = widths.length
  const free = pinFirst ? unitCount - 1 : unitCount
  const original = Array.from({ length: unitCount }, (_, index) => index)
  if (!free) return original
  if (pinFirst && !costs.fits(0, widths[0])) return original
  const unitOfBit = (bit: number) => (pinFirst ? bit + 1 : bit)
  const states = 1 << free
  const widthByMask = new Uint16Array(states)
  for (let mask = 1; mask < states; mask += 1) {
    const bit = Math.trunc(Math.log2(mask & -mask))
    widthByMask[mask] = widthByMask[mask ^ (1 << bit)] + widths[unitOfBit(bit)]
  }
  const scores = new Float64Array(states * free).fill(Infinity)
  const parent = new Int16Array(scores.length).fill(-1)
  const openerWidth = pinFirst ? widths[0] : 0
  for (let mask = 1; mask < states; mask += 1) {
    for (let bit = 0; bit < free; bit += 1) {
      if (!(mask & (1 << bit))) continue
      const unit = unitOfBit(bit)
      const remaining = mask ^ (1 << bit)
      const start = openerWidth + widthByMask[remaining]
      if (!costs.fits(start, widths[unit])) continue
      const state = mask * free + bit
      const placed = costs.position(unit, start) * count + costs.movement(unit, start)
      if (!remaining) {
        scores[state] = (pinFirst ? costs.edge(0, unit) * count : 0) + placed
        continue
      }
      for (let prevBit = 0; prevBit < free; prevBit += 1) {
        if (!(remaining & (1 << prevBit))) continue
        const prevScore = scores[remaining * free + prevBit]
        if (prevScore === Infinity) continue
        const next = prevScore + costs.edge(unitOfBit(prevBit), unit) * count + placed
        if (next < scores[state]) {
          scores[state] = next
          parent[state] = prevBit
        }
      }
    }
  }
  let bit = 0
  let best = Infinity
  const full = states - 1
  for (let index = 0; index < free; index += 1) {
    if (scores[full * free + index] < best) {
      best = scores[full * free + index]
      bit = index
    }
  }
  if (best === Infinity) return original
  const order: number[] = []
  let mask = full
  while (mask) {
    order.push(unitOfBit(bit))
    const prev = parent[mask * free + bit]
    mask ^= 1 << bit
    if (prev < 0) break
    bit = prev
  }
  order.reverse()
  if (pinFirst) order.unshift(0)
  return order.length === unitCount ? order : original
}

function improveUnitOrder(
  seed: readonly number[],
  score: (order: readonly number[]) => number,
  pinFirst: boolean
) {
  if (score(seed) === Infinity) return [...seed]
  let order = [...seed]
  const start = pinFirst ? 1 : 0
  for (let pass = 0; pass < 3; pass += 1) {
    let changed = false
    for (let index = start; index < order.length; index += 1) {
      const unit = order[index]
      let bestOrder = order
      let bestScore = score(order)
      for (let dest = start; dest < order.length; dest += 1) {
        if (dest === index || Math.abs(dest - index) > 24) continue
        const trial = order.slice()
        trial.splice(index, 1)
        trial.splice(dest > index ? dest - 1 : dest, 0, unit)
        const next = score(trial)
        if (next < bestScore) {
          bestScore = next
          bestOrder = trial
        }
      }
      if (bestOrder !== order) {
        order = bestOrder
        changed = true
      }
    }
    if (!changed) break
  }
  return order
}

function greedyUnitOrder(
  seed: readonly number[],
  widths: readonly number[],
  costs: UnitOrderCosts,
  pinFirst: boolean
) {
  const remaining = pinFirst ? seed.filter((unit) => unit !== 0) : [...seed]
  const seen = new Set(remaining)
  if (pinFirst) seen.add(0)
  for (let unit = 0; unit < widths.length; unit += 1) {
    if (!seen.has(unit)) remaining.push(unit)
  }
  const order = pinFirst ? [0] : []
  let slot = pinFirst ? widths[0] : 0
  while (remaining.length) {
    const prev = order.at(-1)
    let best = -1
    let bestCost = Infinity
    for (let index = 0; index < remaining.length; index += 1) {
      const unit = remaining[index]
      if (!costs.fits(slot, widths[unit])) continue
      const value = (prev === undefined ? 0 : costs.edge(prev, unit)) + costs.position(unit, slot)
      if (value < bestCost) {
        best = index
        bestCost = value
      }
    }
    if (best < 0) return [...order, ...remaining]
    const [unit] = remaining.splice(best, 1)
    order.push(unit)
    slot += widths[unit]
  }
  return order
}

/** 把每一块当成一个宽度大于 1 的单位来搜索。分数相同则保留原来的顺序。 */
export function searchUnitOrder(
  widths: readonly number[],
  costs: UnitOrderCosts,
  seeds: readonly number[][],
  pinFirst: boolean
) {
  const count = widths.reduce((sum, width) => sum + width, 0)
  const original = Array.from({ length: widths.length }, (_, index) => index)
  if (widths.length < 2) return original
  const score = (order: readonly number[]) => sequenceScore(order, widths, costs, count, pinFirst)
  let best = original
  let bestScore = score(original)
  const consider = (order: readonly number[]) => {
    const next = score(order)
    if (next < bestScore) {
      best = [...order]
      bestScore = next
    }
  }
  if (widths.length <= EXACT_SET_ORDER_LIMIT) {
    consider(exactUnitOrder(widths, costs, pinFirst, count))
    return best
  }
  for (const seed of [original, ...seeds]) {
    consider(seed)
    consider(improveUnitOrder(seed, score, pinFirst))
    consider(greedyUnitOrder(seed, widths, costs, pinFirst))
  }
  return best
}
