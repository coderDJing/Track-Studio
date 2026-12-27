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
  const seen = new Set(sourceIds)
  const blocks = new Set<string>()
  for (const song of songs) {
    if (song.blockId && seen.has(song.id)) blocks.add(song.blockId)
  }
  if (!blocks.size) return [...sourceIds]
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
  const index = Math.max(0, Math.min(songs.length, targetIndex))
  const left = songs[index - 1]
  const right = songs[index]
  if (!left?.blockId || left.blockId !== right?.blockId) return index
  const moving = new Set(expandBlockMemberIds(songs, sourceIds))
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
  slotRegimes?: Uint8Array
  slotRegimeCount?: number
  representativeSlotForRegime?: Int32Array
}

const evaluateUnitSequence = (
  order: readonly number[],
  widths: readonly number[],
  costs: UnitOrderCosts,
  count: number,
  pinFirst: boolean,
  pinLast: boolean,
  includeMovement: boolean
) => {
  const unitCount = widths.length
  if (order.length !== unitCount || new Set(order).size !== unitCount) return Infinity
  if (pinFirst && order[0] !== 0) return Infinity
  if (pinLast && order[unitCount - 1] !== unitCount - 1) return Infinity
  let slot = 0
  let total = 0
  for (let index = 0; index < unitCount; index += 1) {
    const unit = order[index]
    const width = widths[unit]
    if (!costs.fits(slot, width)) return Infinity
    const edgeCost = index > 0 ? costs.edge(order[index - 1], unit, slot) : 0
    const posCost = costs.position(unit, slot)
    if (includeMovement) {
      total += (edgeCost + posCost) * (count + 1) + costs.movement(unit, slot)
    } else {
      total += edgeCost + posCost
    }
    slot += width
  }
  return slot === count ? total : Infinity
}

function exactUnitOrder(
  widths: readonly number[],
  costs: UnitOrderCosts,
  pinFirst: boolean,
  pinLast: boolean,
  count: number
) {
  const unitCount = widths.length
  const firstFree = pinFirst ? 1 : 0
  const lastFreeExclusive = pinLast ? Math.max(firstFree, unitCount - 1) : unitCount
  const free = lastFreeExclusive - firstFree
  const original = Array.from({ length: unitCount }, (_, index) => index)
  if (free <= 0) return original
  if (pinFirst && !costs.fits(0, widths[0])) return original
  const lastUnit = unitCount - 1
  const closerSlot = count - widths[lastUnit]
  if (pinLast && !costs.fits(closerSlot, widths[lastUnit])) return original

  const unitOfBit = (bit: number) => firstFree + bit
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
  const closerFixedCost = pinLast
    ? costs.position(lastUnit, closerSlot) * (count + 1) + costs.movement(lastUnit, closerSlot)
    : 0
  for (let index = 0; index < free; index += 1) {
    const base = scores[full * free + index]
    if (base === Infinity) continue
    const total =
      base +
      (pinLast
        ? costs.edge(unitOfBit(index), lastUnit, closerSlot) * (count + 1) + closerFixedCost
        : 0)
    if (total < best) {
      best = total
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
  if (pinLast) order.push(lastUnit)
  return order.length === unitCount ? order : original
}

/**
 * 块级局部搜索：在不拆散任何排歌块、不违反首尾锁定的前提下，
 * 组合 O(N^2) 全局 Or-opt（1~3 个连续单元重定位）、全局两两对调与受控单元区间 2-opt 翻转。
 */
function improveUnitOrder(
  seed: readonly number[],
  widths: readonly number[],
  costs: UnitOrderCosts,
  count: number,
  musicalScore: (order: readonly number[]) => number,
  pinFirst: boolean,
  pinLast: boolean,
  maxPassesOverride?: number
) {
  let currentScore = musicalScore(seed)
  if (currentScore === Infinity) return [...seed]
  const order = [...seed]
  const unitCount = widths.length
  const start = pinFirst ? 1 : 0
  const end = pinLast ? unitCount - 1 : unitCount
  if (end - start < 2) return order

  const stride = count + 1
  const posTable = new Float64Array(unitCount * stride)
  const fitsTable = new Uint8Array(unitCount * stride)
  for (let u = 0; u < unitCount; u += 1) {
    const w = widths[u]
    const row = u * stride
    for (let slot = 0; slot + w <= count; slot += 1) {
      if (costs.fits(slot, w)) {
        fitsTable[row + slot] = 1
        posTable[row + slot] = costs.position(u, slot)
      }
    }
  }

  const u2 = unitCount * unitCount
  let edgeByRegime: Float64Array
  let regimes: Uint8Array
  if (
    costs.slotRegimes &&
    costs.slotRegimeCount &&
    costs.slotRegimeCount <= 4 &&
    costs.representativeSlotForRegime &&
    costs.slotRegimes.length >= stride
  ) {
    const rc = costs.slotRegimeCount
    edgeByRegime = new Float64Array(rc * u2)
    for (let r = 0; r < rc; r += 1) {
      const repSlot = costs.representativeSlotForRegime[r]
      if (repSlot < 0) continue
      const base = r * u2
      for (let from = 0; from < unitCount; from += 1) {
        const row = base + from * unitCount
        for (let to = 0; to < unitCount; to += 1) {
          if (from !== to) edgeByRegime[row + to] = costs.edge(from, to, repSlot)
        }
      }
    }
    regimes = costs.slotRegimes
  } else {
    let dependsOnSlot = false
    if (unitCount >= 3 && count >= 2) {
      outer: for (let a = 0; a < Math.min(unitCount, 4); a += 1) {
        for (let b = 0; b < Math.min(unitCount, 4); b += 1) {
          if (a === b) continue
          if (costs.edge(a, b, 1) !== costs.edge(a, b, count - 1)) {
            dependsOnSlot = true
            break outer
          }
        }
      }
    }
    if (!dependsOnSlot) {
      edgeByRegime = new Float64Array(u2)
      for (let from = 0; from < unitCount; from += 1) {
        const row = from * unitCount
        for (let to = 0; to < unitCount; to += 1) {
          if (from !== to) edgeByRegime[row + to] = costs.edge(from, to, 1)
        }
      }
      regimes = new Uint8Array(stride)
    } else {
      edgeByRegime = new Float64Array(stride * u2)
      regimes = new Uint8Array(stride)
      for (let slot = 0; slot <= count; slot += 1) {
        regimes[slot] = slot
        const base = slot * u2
        for (let from = 0; from < unitCount; from += 1) {
          const row = base + from * unitCount
          for (let to = 0; to < unitCount; to += 1) {
            if (from !== to) edgeByRegime[row + to] = costs.edge(from, to, slot)
          }
        }
      }
    }
  }

  const prefixSlot = new Int32Array(unitCount + 1)
  const prefixCost = new Float64Array(unitCount)
  const rebuildPrefix = () => {
    let slot = 0
    let acc = 0
    for (let idx = 0; idx < unitCount; idx += 1) {
      prefixSlot[idx] = slot
      const u = order[idx]
      const e = idx > 0 ? edgeByRegime[regimes[slot] * u2 + order[idx - 1] * unitCount + u] : 0
      acc += e + posTable[u * stride + slot]
      prefixCost[idx] = acc
      slot += widths[u]
    }
    prefixSlot[unitCount] = slot
    currentScore = acc
  }
  rebuildPrefix()

  const evalReversedInner = (leftIdx: number, rightIdx: number, startSlot: number) => {
    let curSlot = startSlot
    let cost = 0
    for (let p = rightIdx; p >= leftIdx; p -= 1) {
      const u = order[p]
      const row = u * stride + curSlot
      if (!fitsTable[row]) return -1
      cost += posTable[row]
      if (p < rightIdx) {
        cost += edgeByRegime[regimes[curSlot] * u2 + order[p + 1] * unitCount + u]
      }
      curSlot += widths[u]
    }
    return cost
  }

  const segmentBuf = [0, 0, 0]
  const maxPasses = maxPassesOverride ?? (unitCount > 60 ? 2 : 3)
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let changed = false

    // 1. Global Relocate / Or-opt for segment lengths 1, 2, 3 units in O(N^2)
    for (let segLen = 1; segLen <= 3; segLen += 1) {
      if (end - start <= segLen) continue
      for (let index = start; index + segLen <= end; index += 1) {
        for (let q = 0; q < segLen; q += 1) segmentBuf[q] = order[index + q]
        const segW = prefixSlot[index + segLen] - prefixSlot[index]
        let bestDest = -1
        let bestScore = currentScore

        // 1a. Sweep right: dest = index + 1 .. end - segLen
        const beforeRight = index > 0 ? prefixCost[index - 1] : 0
        let midCost = 0
        for (let dest = index + 1; dest <= end - segLen; dest += 1) {
          const hi = dest + segLen - 1
          const u = order[hi]
          const uSlot = prefixSlot[hi] - segW
          const uRow = u * stride + uSlot
          if (!fitsTable[uRow]) break
          const prevU = dest === index + 1 ? (index > 0 ? order[index - 1] : -1) : order[hi - 1]
          midCost +=
            posTable[uRow] +
            (prevU >= 0 ? edgeByRegime[regimes[uSlot] * u2 + prevU * unitCount + u] : 0)

          let curSlot = prefixSlot[hi + 1] - segW
          let prev = u
          let segCost = 0
          let ok = true
          for (let q = 0; q < segLen; q += 1) {
            const su = segmentBuf[q]
            const sRow = su * stride + curSlot
            if (!fitsTable[sRow]) {
              ok = false
              break
            }
            segCost += posTable[sRow] + edgeByRegime[regimes[curSlot] * u2 + prev * unitCount + su]
            prev = su
            curSlot += widths[su]
          }
          if (!ok) continue

          const afterSlot = prefixSlot[hi + 1]
          const oldOut =
            hi + 1 < unitCount
              ? edgeByRegime[regimes[afterSlot] * u2 + u * unitCount + order[hi + 1]]
              : 0
          const newOut =
            hi + 1 < unitCount
              ? edgeByRegime[
                  regimes[afterSlot] * u2 + segmentBuf[segLen - 1] * unitCount + order[hi + 1]
                ]
              : 0
          const next =
            beforeRight + midCost + segCost + newOut + (currentScore - prefixCost[hi] - oldOut)
          if (next < bestScore) {
            bestScore = next
            bestDest = dest
          }
        }

        // 1b. Sweep left: dest = index - 1 down to start
        const hiLeft = index + segLen - 1
        const afterLeftSlot = prefixSlot[hiLeft + 1]
        const oldLeftOut =
          hiLeft + 1 < unitCount
            ? edgeByRegime[
                regimes[afterLeftSlot] * u2 + order[hiLeft] * unitCount + order[hiLeft + 1]
              ]
            : 0
        const newLeftOut =
          index > 0 && hiLeft + 1 < unitCount
            ? edgeByRegime[
                regimes[afterLeftSlot] * u2 + order[index - 1] * unitCount + order[hiLeft + 1]
              ]
            : 0
        const tailFixed = currentScore - prefixCost[hiLeft] - oldLeftOut + newLeftOut
        let shiftedTail = 0
        for (let dest = index - 1; dest >= start; dest -= 1) {
          const u = order[dest]
          const uSlot = prefixSlot[dest] + segW
          const uRow = u * stride + uSlot
          if (!fitsTable[uRow]) break
          if (dest === index - 1) {
            shiftedTail = posTable[uRow]
          } else {
            const uNext = order[dest + 1]
            const uNextSlot = prefixSlot[dest + 1] + segW
            shiftedTail +=
              posTable[uRow] + edgeByRegime[regimes[uNextSlot] * u2 + u * unitCount + uNext]
          }

          let curSlot = prefixSlot[dest]
          let prev = dest > 0 ? order[dest - 1] : -1
          let segCost = 0
          let ok = true
          for (let q = 0; q < segLen; q += 1) {
            const su = segmentBuf[q]
            const sRow = su * stride + curSlot
            if (!fitsTable[sRow]) {
              ok = false
              break
            }
            segCost +=
              posTable[sRow] +
              (prev >= 0 ? edgeByRegime[regimes[curSlot] * u2 + prev * unitCount + su] : 0)
            prev = su
            curSlot += widths[su]
          }
          if (!ok) continue

          const joinEdge =
            edgeByRegime[regimes[uSlot] * u2 + segmentBuf[segLen - 1] * unitCount + u]
          const beforeLeft = dest > 0 ? prefixCost[dest - 1] : 0
          const next = beforeLeft + segCost + joinEdge + shiftedTail + tailFixed
          if (next < bestScore) {
            bestScore = next
            bestDest = dest
          }
        }

        if (bestDest >= 0) {
          const moved = order.splice(index, segLen)
          order.splice(bestDest, 0, ...moved)
          rebuildPrefix()
          changed = true
        }
      }
    }

    // 2. Global Unit 2-Swap (j >= i + 2; j === i + 1 is covered by Or-opt len=1)
    for (let i = start; i < end - 2; i += 1) {
      const ui = order[i]
      const wi = widths[ui]
      const slotI = prefixSlot[i]
      const slotI1 = prefixSlot[i + 1]
      const prevI = i > 0 ? order[i - 1] : -1
      const nextI = order[i + 1]
      const beforeI = i > 0 ? prefixCost[i - 1] : 0
      const oldIContrib =
        posTable[ui * stride + slotI] +
        (prevI >= 0 ? edgeByRegime[regimes[slotI] * u2 + prevI * unitCount + ui] : 0) +
        edgeByRegime[regimes[slotI1] * u2 + ui * unitCount + nextI]

      let bestJ = i
      let bestScore = currentScore
      for (let j = i + 2; j < end; j += 1) {
        const uj = order[j]
        const wj = widths[uj]
        if (wi === wj) {
          const slotJ = prefixSlot[j]
          const rowJi = uj * stride + slotI
          const rowIj = ui * stride + slotJ
          if (!fitsTable[rowJi] || !fitsTable[rowIj]) continue

          const prevJ = order[j - 1]
          const slotJ1 = prefixSlot[j + 1]
          const oldJContrib =
            posTable[uj * stride + slotJ] +
            edgeByRegime[regimes[slotJ] * u2 + prevJ * unitCount + uj] +
            (j + 1 < unitCount
              ? edgeByRegime[regimes[slotJ1] * u2 + uj * unitCount + order[j + 1]]
              : 0)
          const newIContrib =
            posTable[rowJi] +
            (prevI >= 0 ? edgeByRegime[regimes[slotI] * u2 + prevI * unitCount + uj] : 0) +
            edgeByRegime[regimes[slotI1] * u2 + uj * unitCount + nextI]
          const newJContrib =
            posTable[rowIj] +
            edgeByRegime[regimes[slotJ] * u2 + prevJ * unitCount + ui] +
            (j + 1 < unitCount
              ? edgeByRegime[regimes[slotJ1] * u2 + ui * unitCount + order[j + 1]]
              : 0)
          const next = currentScore - oldIContrib - oldJContrib + newIContrib + newJContrib
          if (next < bestScore) {
            bestScore = next
            bestJ = j
          }
        } else {
          // Unequal block width swap: scan [i..j] only
          let curSlot = slotI
          let prev = prevI
          let spanCost = 0
          let ok = true
          for (let p = i; p <= j; p += 1) {
            const u = p === i ? uj : p === j ? ui : order[p]
            const row = u * stride + curSlot
            if (!fitsTable[row]) {
              ok = false
              break
            }
            spanCost +=
              posTable[row] +
              (prev >= 0 ? edgeByRegime[regimes[curSlot] * u2 + prev * unitCount + u] : 0)
            prev = u
            curSlot += widths[u]
          }
          if (!ok) continue
          const afterSlot = prefixSlot[j + 1]
          const oldOut =
            j + 1 < unitCount
              ? edgeByRegime[regimes[afterSlot] * u2 + uj * unitCount + order[j + 1]]
              : 0
          const newOut =
            j + 1 < unitCount
              ? edgeByRegime[regimes[afterSlot] * u2 + ui * unitCount + order[j + 1]]
              : 0
          const next = beforeI + spanCost + newOut + (currentScore - prefixCost[j] - oldOut)
          if (next < bestScore) {
            bestScore = next
            bestJ = j
          }
        }
      }
      if (bestJ !== i) {
        const tmp = order[i]
        order[i] = order[bestJ]
        order[bestJ] = tmp
        rebuildPrefix()
        changed = true
      }
    }

    // 3. Controlled Unit-Level 2-opt Reversal via center expansion (never reverses inside blocks)
    let revBestI = -1
    let revBestJ = -1
    let revBestScore = currentScore
    const considerReversed = (i: number, j: number, innerCost: number) => {
      if (innerCost < 0) return
      const slotI = prefixSlot[i]
      const inEdge =
        i > 0 ? edgeByRegime[regimes[slotI] * u2 + order[i - 1] * unitCount + order[j]] : 0
      const afterSlot = prefixSlot[j + 1]
      const oldOut =
        j + 1 < unitCount
          ? edgeByRegime[regimes[afterSlot] * u2 + order[j] * unitCount + order[j + 1]]
          : 0
      const newOut =
        j + 1 < unitCount
          ? edgeByRegime[regimes[afterSlot] * u2 + order[i] * unitCount + order[j + 1]]
          : 0
      const beforeI = i > 0 ? prefixCost[i - 1] : 0
      const next = beforeI + inEdge + innerCost + newOut + (currentScore - prefixCost[j] - oldOut)
      if (next < revBestScore) {
        revBestScore = next
        revBestI = i
        revBestJ = j
      }
    }

    // 3a. Even-length reversed intervals around (c, c + 1)
    for (let c = start; c < end - 1; c += 1) {
      let i = c
      let j = c + 1
      let innerCost = evalReversedInner(i, j, prefixSlot[i])
      considerReversed(i, j, innerCost)
      while (i > start && j + 1 < end) {
        const nextI = i - 1
        const nextJ = j + 1
        const uFirst = order[nextJ]
        const uLast = order[nextI]
        if (innerCost >= 0 && widths[uFirst] === widths[uLast]) {
          const sFirst = prefixSlot[nextI]
          const sLast = prefixSlot[j + 1]
          const rFirst = uFirst * stride + sFirst
          const rLast = uLast * stride + sLast
          if (fitsTable[rFirst] && fitsTable[rLast]) {
            innerCost +=
              posTable[rFirst] +
              edgeByRegime[regimes[prefixSlot[i]] * u2 + uFirst * unitCount + order[j]] +
              posTable[rLast] +
              edgeByRegime[regimes[sLast] * u2 + order[i] * unitCount + uLast]
          } else {
            innerCost = -1
          }
        } else {
          innerCost = evalReversedInner(nextI, nextJ, prefixSlot[nextI])
        }
        i = nextI
        j = nextJ
        considerReversed(i, j, innerCost)
      }
    }

    // 3b. Odd-length reversed intervals around center c
    for (let c = start + 1; c < end - 1; c += 1) {
      let i = c - 1
      let j = c + 1
      let innerCost = evalReversedInner(i, j, prefixSlot[i])
      considerReversed(i, j, innerCost)
      while (i > start && j + 1 < end) {
        const nextI = i - 1
        const nextJ = j + 1
        const uFirst = order[nextJ]
        const uLast = order[nextI]
        if (innerCost >= 0 && widths[uFirst] === widths[uLast]) {
          const sFirst = prefixSlot[nextI]
          const sLast = prefixSlot[j + 1]
          const rFirst = uFirst * stride + sFirst
          const rLast = uLast * stride + sLast
          if (fitsTable[rFirst] && fitsTable[rLast]) {
            innerCost +=
              posTable[rFirst] +
              edgeByRegime[regimes[prefixSlot[i]] * u2 + uFirst * unitCount + order[j]] +
              posTable[rLast] +
              edgeByRegime[regimes[sLast] * u2 + order[i] * unitCount + uLast]
          } else {
            innerCost = -1
          }
        } else {
          innerCost = evalReversedInner(nextI, nextJ, prefixSlot[nextI])
        }
        i = nextI
        j = nextJ
        considerReversed(i, j, innerCost)
      }
    }

    if (revBestI >= start && revBestJ > revBestI) {
      let left = revBestI
      let right = revBestJ
      while (left < right) {
        const tmp = order[left]
        order[left] = order[right]
        order[right] = tmp
        left += 1
        right -= 1
      }
      rebuildPrefix()
      changed = true
    }

    if (!changed) break
  }
  return order
}

/** 对选出的候选持续尝试前后各 24 个位置的插入，直到主代价无法进一步降低。 */
export function settleUnitOrder(
  seed: readonly number[],
  widths: readonly number[],
  costs: Pick<UnitOrderCosts, 'fits' | 'position' | 'edge'>,
  pinFirst: boolean,
  pinLast = false
) {
  const order = [...seed]
  const start = pinFirst ? 1 : 0
  const end = order.length - Number(pinLast)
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
    for (let index = start; index < end; index += 1) {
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
      for (let dest = index + 1; dest <= Math.min(end - 1, index + 24); dest++) {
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
  pinFirst: boolean,
  pinLast: boolean
) {
  const lastUnit = widths.length - 1
  const remaining = seed.filter(
    (unit) => (!pinFirst || unit !== 0) && (!pinLast || unit !== lastUnit)
  )
  const seen = new Set(remaining)
  if (pinFirst) seen.add(0)
  if (pinLast) seen.add(lastUnit)
  for (let unit = 0; unit < widths.length; unit += 1) {
    if (!seen.has(unit)) remaining.push(unit)
  }
  const order = pinFirst ? [0] : []
  let slot = pinFirst ? widths[0] : 0
  while (remaining.length) {
    const prev = order.at(-1)
    const isLastFree = pinLast && remaining.length === 1
    let best = -1
    let bestCost = Infinity
    for (let index = 0; index < remaining.length; index += 1) {
      const unit = remaining[index]
      if (!costs.fits(slot, widths[unit])) continue
      const closerJoin = isLastFree ? costs.edge(unit, lastUnit, slot + widths[unit]) : 0
      const value =
        (prev === undefined ? 0 : costs.edge(prev, unit, slot)) +
        costs.position(unit, slot) +
        closerJoin
      if (value < bestCost) {
        best = index
        bestCost = value
      }
    }
    if (best < 0) {
      order.push(...remaining)
      break
    }
    const [unit] = remaining.splice(best, 1)
    order.push(unit)
    slot += widths[unit]
  }
  if (pinLast) order.push(lastUnit)
  return order
}

/** 把每一块当成一个宽度大于 1 的单位来搜索。分数相同则保留最少移动的顺序。 */
export function searchUnitOrder(
  widths: readonly number[],
  costs: UnitOrderCosts,
  seeds: readonly number[][],
  pinFirst: boolean,
  pinLast = false
) {
  const count = widths.reduce((sum, width) => sum + width, 0)
  const original = Array.from({ length: widths.length }, (_, index) => index)
  const freeCount = widths.length - Number(pinFirst) - Number(pinLast && widths.length > 1)
  if (widths.length < 2 || freeCount <= 0) return original

  const fullScore = (order: readonly number[]) =>
    evaluateUnitSequence(order, widths, costs, count, pinFirst, pinLast, true)
  const musicalScore = (order: readonly number[]) =>
    evaluateUnitSequence(order, widths, costs, count, pinFirst, pinLast, false)

  let best = original
  let bestScore = fullScore(original)
  const consider = (order: readonly number[]) => {
    const next = fullScore(order)
    if (next < bestScore) {
      best = [...order]
      bestScore = next
    }
  }
  if (freeCount <= EXACT_SET_ORDER_LIMIT) {
    consider(exactUnitOrder(widths, costs, pinFirst, pinLast, count))
    return best
  }
  const candidates: number[][] = []
  for (const seed of seeds) {
    candidates.push(seed)
    consider(seed)
    const greedy = greedyUnitOrder(seed, widths, costs, pinFirst, pinLast)
    candidates.push(greedy)
    consider(greedy)
  }
  if (!candidates.length) candidates.push(original)
  if (widths.length > 64 && candidates.length > 2) {
    const unique: { order: number[]; cost: number }[] = []
    const seen = new Set<string>()
    for (const c of candidates) {
      const key = `${c[1] ?? -1}:${c[Math.floor(c.length / 2)] ?? -1}:${c[c.length - 1] ?? -1}:${c.join(',')}`
      if (seen.has(key)) continue
      seen.add(key)
      unique.push({ order: c, cost: musicalScore(c) })
    }
    unique.sort((a, b) => a.cost - b.cost)
    const finalists = unique.slice(0, 2)
    for (const f of finalists) {
      consider(improveUnitOrder(f.order, widths, costs, count, musicalScore, pinFirst, pinLast, 2))
    }
    return settleUnitOrder(best, widths, costs, pinFirst, pinLast)
  }
  for (const candidate of candidates) {
    consider(improveUnitOrder(candidate, widths, costs, count, musicalScore, pinFirst, pinLast))
  }
  return settleUnitOrder(best, widths, costs, pinFirst, pinLast)
}
