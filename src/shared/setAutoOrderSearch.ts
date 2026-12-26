export type SetOrderCosts = {
  edge: (from: number, to: number) => number
  position: (track: number, slot: number) => number
}

const totalCost = (order: readonly number[], costs: SetOrderCosts) =>
  order.reduce(
    (total, track, slot) =>
      slot === 0 ? total : total + costs.edge(order[slot - 1], track) + costs.position(track, slot),
    0
  )

// Track zero is the opener. For each subset and final track, keep the cheapest
// prefix. Equal-cost paths keep the greatest number of entries in their slots.
function exactOrder(count: number, costs: SetOrderCosts): number[] {
  const choices = count - 1
  const states = 1 << choices
  const scores = new Float64Array(states * choices).fill(Infinity)
  const parent = new Int8Array(scores.length).fill(-1)
  const sizes = new Uint8Array(states)
  // 同一条有向衔接会落在许多子集里，避免在内层循环反复查曲目缓存和计算能量目标。
  const edges = new Float64Array(count * count)
  const positions = new Float64Array(count * count)
  for (let track = 1; track < count; track++) {
    for (let prev = 0; prev < count; prev++) {
      if (prev !== track) edges[track * count + prev] = costs.edge(prev, track) * count
    }
    for (let slot = 1; slot < count; slot++) {
      positions[track * count + slot] = costs.position(track, slot) * count + Number(track !== slot)
    }
  }
  for (let mask = 1; mask < states; mask++) {
    const slot = sizes[mask >> 1] + (mask & 1)
    sizes[mask] = slot
    for (let end = 0; end < choices; end++) {
      if (!(mask & (1 << end))) continue
      const remaining = mask ^ (1 << end)
      const state = mask * choices + end
      const track = end + 1
      // Integer scores make the movement count a strict secondary objective.
      const atSlot = positions[track * count + slot]
      if (!remaining) {
        scores[state] = edges[track * count] + atSlot
        continue
      }
      for (let prev = 0; prev < choices; prev++) {
        if (!(remaining & (1 << prev))) continue
        const score = scores[remaining * choices + prev] + edges[track * count + prev + 1] + atSlot
        if (score < scores[state]) {
          scores[state] = score
          parent[state] = prev
        }
      }
    }
  }
  let mask = states - 1
  let end = 0
  for (let i = 1; i < choices; i++) {
    if (scores[mask * choices + i] < scores[mask * choices + end]) end = i
  }
  const order = new Array<number>(count)
  for (let slot = choices; slot > 0; slot--) {
    order[slot] = end + 1
    const prev = parent[mask * choices + end]
    mask ^= 1 << end
    end = prev
  }
  order[0] = 0
  return order
}

function improveSeed(seed: readonly number[], { edge, position }: SetOrderCosts) {
  const order = [...seed]
  for (let pass = 0; pass < 4; pass++) {
    let changed = false
    for (let i = 1; i < order.length - 1; i++) {
      const a = order[i]
      const before = order[i - 1]
      const after = order[i + 1]
      let best = i
      let bestGain = 0
      for (let j = i + 1; j < Math.min(order.length, i + 25); j++) {
        const b = order[j]
        const next = order[j + 1]
        let gain = position(a, i) + position(b, j) - position(a, j) - position(b, i)
        gain += edge(before, a) - edge(before, b)
        if (next !== undefined) gain += edge(b, next) - edge(a, next)
        if (j === i + 1) {
          gain += edge(a, b) - edge(b, a)
        } else {
          const prev = order[j - 1]
          gain += edge(a, after) + edge(prev, b) - edge(b, after) - edge(prev, a)
        }
        if (gain > bestGain) {
          best = j
          bestGain = gain
        }
      }
      if (best !== i) {
        order[i] = order[best]
        order[best] = a
        changed = true
      }
    }
    if (!changed) break
  }
  return order
}

// For ordinary performance-length SETs, also build a path from the opener by
// considering every remaining song, including songs far apart in the seeds.
function greedyOrder(seed: readonly number[], costs: SetOrderCosts) {
  const remaining = seed.slice(1)
  const order = [0]
  while (remaining.length) {
    const slot = order.length
    const previous = order[slot - 1]
    let best = 0
    let bestCost = Infinity
    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i]
      const score = costs.edge(previous, candidate) + costs.position(candidate, slot)
      if (score < bestCost) {
        best = i
        bestCost = score
      }
    }
    order.push(remaining.splice(best, 1)[0])
  }
  return order
}

// 锁块和 Mixtape 保持原有上限。普通 SET 的固定开场和等宽槽位允许扩大精确搜索。
export const EXACT_SET_ORDER_LIMIT = 13
export const EXACT_TRACK_ORDER_LIMIT = 15

export function searchSetOrder(
  count: number,
  costs: SetOrderCosts,
  seeds: readonly number[][],
  exactLimit: typeof EXACT_SET_ORDER_LIMIT | typeof EXACT_TRACK_ORDER_LIMIT = EXACT_SET_ORDER_LIMIT
) {
  const original = Array.from({ length: count }, (_, i) => i)
  if (count < 3) return original
  if (count <= exactLimit) return exactOrder(count, costs)
  let best = original
  let bestScore = totalCost(best, costs)
  let moves = 0
  // Canonical seeds depend on the songs, not on the prior proposed order.
  // Including the original unchanged makes repeated application stable.
  const candidates = seeds.length && count <= 256 ? [...seeds, greedyOrder(seeds[0], costs)] : seeds
  for (const seed of candidates) {
    const candidate = improveSeed(seed, costs)
    const score = totalCost(candidate, costs)
    const moved = candidate.reduce((sum, track, slot) => sum + Number(track !== slot), 0)
    if (score < bestScore || (score === bestScore && moved < moves)) {
      best = candidate
      bestScore = score
      moves = moved
    }
  }
  return best
}
