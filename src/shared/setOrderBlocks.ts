import { v4 as uuidV4 } from 'uuid'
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
  // 预览里尚未保存的块也要能整块拖动、解锁。位置会随排歌变化，不能用行号作标识。
  return [...kept, { id: uuidV4(), itemIds: itemIdsOrdered }]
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
  /** start 为目标单元在可排槽位中的起点。固定块两侧的交接随槽位变化。 */
  edge: (from: number, to: number, start: number) => number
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
    if (index > 0) total += costs.edge(order[index - 1], unit, slot) * (count + 1)
    total += costs.position(unit, slot) * (count + 1) + costs.movement(unit, slot)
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
      const placed = costs.position(unit, start) * (count + 1) + costs.movement(unit, start)
      if (!remaining) {
        scores[state] = (pinFirst ? costs.edge(0, unit, start) * (count + 1) : 0) + placed
        continue
      }
      for (let prevBit = 0; prevBit < free; prevBit += 1) {
        if (!(remaining & (1 << prevBit))) continue
        const prevScore = scores[remaining * free + prevBit]
        if (prevScore === Infinity) continue
        const next = prevScore + costs.edge(unitOfBit(prevBit), unit, start) * (count + 1) + placed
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

/** 从符合宽度约束的候选顺序出发，搜索前后 24 个位置内能降低交接及位置代价的插入。 */
export function improveUnitOrder(
  seed: readonly number[],
  widths: readonly number[],
  costs: Pick<UnitOrderCosts, 'fits' | 'position' | 'edge'>,
  pinFirst: boolean
) {
  const order = [...seed]
  const start = pinFirst ? 1 : 0
  const starts = [0]
  const values: number[] = []
  // 每个单元承担自身位置和入场交接的代价。移动一块只影响途经单元和紧接着的一个单元。
  const cost = (prev: number | undefined, unit: number | undefined, slot: number) => {
    if (unit === undefined) return 0
    if (!costs.fits(slot, widths[unit])) return Infinity
    return costs.position(unit, slot) + (prev === undefined ? 0 : costs.edge(prev, unit, slot))
  }
  const refresh = (first: number, last: number) => {
    for (let i = first; i <= last && i < order.length; i++) {
      values[i] = cost(order[i - 1], order[i], starts[i])
      starts[i + 1] = starts[i] + widths[order[i]]
    }
  }
  refresh(0, order.length - 1)
  values.push(0)
  // 只接受主代价严格下降的移动。移动数依赖初始曲序，只能在完整候选之间打破平局。
  while (true) {
    let changed = false
    for (let index = start; index < order.length; index += 1) {
      const unit = order[index]
      const width = widths[unit]
      const before = order[index - 1]
      const after = order[index + 1]
      let best = index
      let bestDelta = 0

      // 向前插入：被跨过的单元整体后移 width 格，只有其中第一块的前驱改变。
      let delta = cost(before, after, starts[index + 1]) - values[index + 1] - values[index]
      for (let dest = index - 1; dest >= Math.max(start, index - 24); dest--) {
        const shifted = starts[dest] + width
        const first = cost(unit, order[dest], shifted)
        if (first === Infinity) break
        delta -= values[dest]
        const trial = delta + cost(order[dest - 1], unit, starts[dest]) + first
        if (trial < bestDelta) {
          best = dest
          bestDelta = trial
        }
        delta += cost(order[dest - 1], order[dest], shifted)
      }

      // 向后插入：逐一累加前移单元的差值，dest 始终是移除源单元后的目标索引。
      delta = -values[index]
      for (let dest = index + 1; dest <= Math.min(order.length - 1, index + 24); dest++) {
        const prev = dest === index + 1 ? before : order[dest - 1]
        const shifted = cost(prev, order[dest], starts[dest] - width)
        if (shifted === Infinity) break
        delta += shifted - values[dest]
        const next = starts[dest + 1]
        const trial =
          delta +
          cost(order[dest], unit, next - width) +
          cost(unit, order[dest + 1], next) -
          values[dest + 1]
        if (trial < bestDelta) {
          best = dest
          bestDelta = trial
        }
      }
      if (best !== index) {
        order.splice(index, 1)
        order.splice(best, 0, unit)
        refresh(Math.min(index, best), Math.max(index, best) + 1)
        changed = true
      }
    }
    if (!changed) return order
  }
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
      const value =
        (prev === undefined ? 0 : costs.edge(prev, unit, slot)) + costs.position(unit, slot)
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
  const improve = (seed: readonly number[]) => {
    if (score(seed) !== Infinity) consider(improveUnitOrder(seed, widths, costs, pinFirst))
  }
  improve(original)
  // 贪心同分时取种子更靠前的单元，只以稳定种子起步，避免前一轮结果改变下一轮候选。
  for (const seed of seeds) {
    improve(seed)
    improve(greedyUnitOrder(seed, widths, costs, pinFirst))
  }
  return best
}
