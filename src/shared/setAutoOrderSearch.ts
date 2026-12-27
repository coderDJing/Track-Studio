export type SetOrderCosts = {
  edge: (from: number, to: number, toSlot?: number) => number
  position: (track: number, slot: number) => number
  /**
   * Optional precompiled flat edge table (slotRegimeCount * count * count) and
   * per-slot regime index (length = count) for zero-overhead L2-cache local search.
   */
  slotRegimes?: Uint8Array
  slotRegimeCount?: number
  representativeSlotForRegime?: Int32Array
  precompiledEdgeByRegime?: Float64Array
}

export const totalSetOrderCost = (order: readonly number[], costs: SetOrderCosts) =>
  order.reduce(
    (total, track, slot) =>
      slot === 0
        ? total
        : total + costs.edge(order[slot - 1], track, slot) + costs.position(track, slot),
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
  // 方向和目标槽位都影响衔接，峰形、波浪等模式的同一对曲目代价会随曲线变化。
  const edges = new Float64Array(count * count * count)
  const positions = new Float64Array(count * count)
  for (let track = 1; track < count; track++) {
    for (let slot = 1; slot < count; slot++) {
      const index = track * count + slot
      positions[index] = costs.position(track, slot) * count + Number(track !== slot)
      for (let prev = 0; prev < count; prev++) {
        if (prev !== track) edges[index * count + prev] = costs.edge(prev, track, slot) * count
      }
    }
  }
  for (let mask = 1; mask < states; mask += 1) {
    const slot = sizes[mask >> 1] + (mask & 1)
    sizes[mask] = slot
    for (let end = 0; end < choices; end += 1) {
      if (!(mask & (1 << end))) continue
      const remaining = mask ^ (1 << end)
      const state = mask * choices + end
      const track = end + 1
      // Integer scores make the movement count a strict secondary objective.
      const index = track * count + slot
      const atSlot = positions[index]
      if (!remaining) {
        scores[state] = edges[index * count] + atSlot
        continue
      }
      for (let prev = 0; prev < choices; prev += 1) {
        if (!(remaining & (1 << prev))) continue
        const score = scores[remaining * choices + prev] + edges[index * count + prev + 1] + atSlot
        if (score < scores[state]) {
          scores[state] = score
          parent[state] = prev
        }
      }
    }
  }
  let mask = states - 1
  let end = 0
  for (let i = 1; i < choices; i += 1) {
    if (scores[mask * choices + i] < scores[mask * choices + end]) end = i
  }
  const order = new Array<number>(count)
  for (let slot = choices; slot > 0; slot -= 1) {
    order[slot] = end + 1
    const prev = parent[mask * choices + end]
    mask ^= 1 << end
    end = prev
  }
  order[0] = 0
  return order
}

type CompiledFastCosts = {
  n: number
  n2: number
  pos: Float64Array
  edgeByRegime: Float64Array
  regimes: Uint8Array
  uniformRegime: boolean
}

const compileFastCosts = (n: number, costs: SetOrderCosts): CompiledFastCosts => {
  const n2 = n * n
  const pos = new Float64Array(n2)
  for (let track = 1; track < n; track += 1) {
    const row = track * n
    for (let slot = 1; slot < n; slot += 1) {
      pos[row + slot] = costs.position(track, slot)
    }
  }

  if (costs.precompiledEdgeByRegime && costs.slotRegimes) {
    const regimes = costs.slotRegimes
    const firstR = regimes[1] ?? 0
    let uniformRegime = true
    for (let s = 2; s < n; s += 1) {
      if (regimes[s] !== firstR) {
        uniformRegime = false
        break
      }
    }
    return {
      n,
      n2,
      pos,
      edgeByRegime: costs.precompiledEdgeByRegime,
      regimes,
      uniformRegime
    }
  }

  if (
    costs.slotRegimes &&
    costs.slotRegimeCount &&
    costs.slotRegimeCount <= 4 &&
    costs.representativeSlotForRegime
  ) {
    const rc = costs.slotRegimeCount
    const edgeByRegime = new Float64Array(rc * n2)
    for (let r = 0; r < rc; r += 1) {
      const repSlot = costs.representativeSlotForRegime[r]
      if (repSlot < 0) continue
      const base = r * n2
      for (let from = 0; from < n; from += 1) {
        const row = base + from * n
        for (let to = 1; to < n; to += 1) {
          if (from !== to) edgeByRegime[row + to] = costs.edge(from, to, repSlot)
        }
      }
    }
    const regimes = costs.slotRegimes
    const firstR = regimes[1] ?? 0
    let uniformRegime = true
    for (let s = 2; s < n; s += 1) {
      if (regimes[s] !== firstR) {
        uniformRegime = false
        break
      }
    }
    return { n, n2, pos, edgeByRegime, regimes, uniformRegime }
  }

  // Generic fallback: probe whether costs.edge depends on toSlot; if uniform, compile 1 flat matrix
  const edgeByRegime = new Float64Array(n2)
  let dependsOnSlot = false
  if (n >= 3) {
    outer: for (let a = 0; a < Math.min(n, 4); a += 1) {
      for (let b = 1; b < Math.min(n, 4); b += 1) {
        if (a === b) continue
        if (costs.edge(a, b, 1) !== costs.edge(a, b, n - 1)) {
          dependsOnSlot = true
          break outer
        }
      }
    }
  }
  if (!dependsOnSlot) {
    for (let from = 0; from < n; from += 1) {
      const row = from * n
      for (let to = 1; to < n; to += 1) {
        if (from !== to) edgeByRegime[row + to] = costs.edge(from, to, 1)
      }
    }
    return {
      n,
      n2,
      pos,
      edgeByRegime,
      regimes: new Uint8Array(n),
      uniformRegime: true
    }
  }

  // Slot-dependent generic fallback: one regime per slot
  const fullEdge = new Float64Array(n * n2)
  const regimes = new Uint8Array(n)
  for (let slot = 1; slot < n; slot += 1) {
    regimes[slot] = slot
    const base = slot * n2
    for (let from = 0; from < n; from += 1) {
      const row = base + from * n
      for (let to = 1; to < n; to += 1) {
        if (from !== to) fullEdge[row + to] = costs.edge(from, to, slot)
      }
    }
  }
  return { n, n2, pos, edgeByRegime: fullEdge, regimes, uniformRegime: false }
}

const fastTotalCost = (order: readonly number[], fast: CompiledFastCosts) => {
  const { n, n2, pos, edgeByRegime, regimes } = fast
  let total = 0
  for (let slot = 1; slot < n; slot += 1) {
    const track = order[slot]
    total += edgeByRegime[regimes[slot] * n2 + order[slot - 1] * n + track] + pos[track * n + slot]
  }
  return total
}

/**
 * Global Relocate / Or-opt (segment lengths 1..maxLen) in O(N^2) per pass.
 */
function applyOrOptPass(order: number[], fast: CompiledFastCosts, maxLen = 3): boolean {
  const { n, n2, pos, edgeByRegime, regimes, uniformRegime } = fast
  let anyChanged = false

  for (let len = 1; len <= maxLen; len += 1) {
    if (n - 1 <= len) continue
    for (let i = 1; i + len <= n; i += 1) {
      const seg0 = order[i]
      const seg1 = len >= 2 ? order[i + 1] : 0
      const seg2 = len === 3 ? order[i + 2] : 0
      const segLast = len === 1 ? seg0 : len === 2 ? seg1 : seg2
      const beforeSeg = order[i - 1]
      const afterSeg = i + len < n ? order[i + len] : -1

      let removedCost = edgeByRegime[regimes[i] * n2 + beforeSeg * n + seg0] + pos[seg0 * n + i]
      if (len >= 2) {
        removedCost += edgeByRegime[regimes[i + 1] * n2 + seg0 * n + seg1] + pos[seg1 * n + i + 1]
      }
      if (len === 3) {
        removedCost += edgeByRegime[regimes[i + 2] * n2 + seg1 * n + seg2] + pos[seg2 * n + i + 2]
      }
      if (afterSeg >= 0) {
        removedCost += edgeByRegime[regimes[i + len] * n2 + segLast * n + afterSeg]
      }

      let bestTarget = -1
      let bestGain = 0

      // 1. Move right: insert segment AFTER order[j] (j >= i + len)
      if (afterSeg >= 0) {
        const healEdge = edgeByRegime[regimes[i] * n2 + beforeSeg * n + afterSeg]
        let shiftCostDelta = 0
        for (let j = i + len; j < n; j += 1) {
          const x = order[j]
          const xRow = x * n
          shiftCostDelta += pos[xRow + (j - len)] - pos[xRow + j]
          if (!uniformRegime && j > i + len) {
            const rNew = regimes[j - len]
            const rOld = regimes[j]
            if (rNew !== rOld) {
              const pairIdx = order[j - 1] * n + x
              shiftCostDelta +=
                edgeByRegime[rNew * n2 + pairIdx] - edgeByRegime[rOld * n2 + pairIdx]
            }
          }
          const destStart = j - len + 1
          let insertedSegCost =
            edgeByRegime[regimes[destStart] * n2 + xRow + seg0] + pos[seg0 * n + destStart]
          if (len >= 2) {
            insertedSegCost +=
              edgeByRegime[regimes[destStart + 1] * n2 + seg0 * n + seg1] +
              pos[seg1 * n + destStart + 1]
          }
          if (len === 3) {
            insertedSegCost +=
              edgeByRegime[regimes[destStart + 2] * n2 + seg1 * n + seg2] +
              pos[seg2 * n + destStart + 2]
          }
          const nextAfterJ = j + 1 < n ? order[j + 1] : -1
          let exitDelta = 0
          if (nextAfterJ >= 0) {
            const rExit = regimes[j + 1] * n2 + nextAfterJ
            exitDelta = edgeByRegime[rExit + xRow] - edgeByRegime[rExit + segLast * n]
          }
          const gain = removedCost + exitDelta - (healEdge + shiftCostDelta + insertedSegCost)
          if (gain > bestGain) {
            bestGain = gain
            bestTarget = destStart
          }
        }
      }

      // 2. Move left: insert segment BEFORE order[j] (1 <= j < i)
      if (i > 1) {
        const healEdge =
          afterSeg >= 0 ? edgeByRegime[regimes[i + len] * n2 + beforeSeg * n + afterSeg] : 0
        let shiftCostDelta = 0
        for (let j = i - 1; j >= 1; j -= 1) {
          const x = order[j]
          const xRow = x * n
          shiftCostDelta += pos[xRow + (j + len)] - pos[xRow + j]
          if (!uniformRegime && j < i - 1) {
            const rNew = regimes[j + 1 + len]
            const rOld = regimes[j + 1]
            if (rNew !== rOld) {
              const pairIdx = xRow + order[j + 1]
              shiftCostDelta +=
                edgeByRegime[rNew * n2 + pairIdx] - edgeByRegime[rOld * n2 + pairIdx]
            }
          }
          const destStart = j
          const prevRow = order[j - 1] * n
          const rEntry = regimes[j] * n2
          const oldEntry = edgeByRegime[rEntry + prevRow + x]
          let insertedSegCost = edgeByRegime[rEntry + prevRow + seg0] + pos[seg0 * n + destStart]
          if (len >= 2) {
            insertedSegCost +=
              edgeByRegime[regimes[destStart + 1] * n2 + seg0 * n + seg1] +
              pos[seg1 * n + destStart + 1]
          }
          if (len === 3) {
            insertedSegCost +=
              edgeByRegime[regimes[destStart + 2] * n2 + seg1 * n + seg2] +
              pos[seg2 * n + destStart + 2]
          }
          insertedSegCost += edgeByRegime[regimes[destStart + len] * n2 + segLast * n + x]

          const gain = removedCost + oldEntry - (healEdge + shiftCostDelta + insertedSegCost)
          if (gain > bestGain) {
            bestGain = gain
            bestTarget = destStart
          }
        }
      }

      if (bestTarget >= 1 && bestTarget !== i) {
        const moved = order.splice(i, len)
        order.splice(bestTarget, 0, ...moved)
        anyChanged = true
      }
    }
  }
  return anyChanged
}

/**
 * Controlled Global 2-opt Interval Reversal in exact O(N^2) per pass.
 */
function applyTwoOptPass(order: number[], fast: CompiledFastCosts): boolean {
  const { n, n2, pos, edgeByRegime, regimes } = fast
  if (n < 4) return false
  let bestI = -1
  let bestJ = -1
  let bestGain = 0

  for (let centerSum = 3; centerSum <= 2 * n - 3; centerSum += 1) {
    let i = Math.floor((centerSum - 1) / 2)
    let j = centerSum - i
    let oldPosAndInternal: number
    let newPosAndInternal: number

    if (j - i === 1) {
      const a = order[i]
      const b = order[j]
      const rj = regimes[j] * n2
      oldPosAndInternal = pos[a * n + i] + pos[b * n + j] + edgeByRegime[rj + a * n + b]
      newPosAndInternal = pos[a * n + j] + pos[b * n + i] + edgeByRegime[rj + b * n + a]
    } else {
      const c = i + 1
      const mid = order[c]
      const a = order[i]
      const b = order[j]
      const rc = regimes[c] * n2
      const rj = regimes[j] * n2
      oldPosAndInternal =
        pos[a * n + i] +
        pos[b * n + j] +
        edgeByRegime[rc + a * n + mid] +
        edgeByRegime[rj + mid * n + b]
      newPosAndInternal =
        pos[a * n + j] +
        pos[b * n + i] +
        edgeByRegime[rc + b * n + mid] +
        edgeByRegime[rj + mid * n + a]
    }

    while (i >= 1 && j < n) {
      const beforeRow = order[i - 1] * n
      const ri = regimes[i] * n2
      const after = j + 1 < n ? order[j + 1] : -1
      const oi = order[i]
      const oj = order[j]
      let boundsDelta = edgeByRegime[ri + beforeRow + oi] - edgeByRegime[ri + beforeRow + oj]
      if (after >= 0) {
        const rNext = regimes[j + 1] * n2 + after
        boundsDelta += edgeByRegime[rNext + oj * n] - edgeByRegime[rNext + oi * n]
      }
      const gain = oldPosAndInternal - newPosAndInternal + boundsDelta
      if (gain > bestGain) {
        bestGain = gain
        bestI = i
        bestJ = j
      }
      i -= 1
      j += 1
      if (i >= 1 && j < n) {
        const left = order[i]
        const innerLeft = order[i + 1]
        const innerRight = order[j - 1]
        const right = order[j]
        const rLeft = regimes[i + 1] * n2
        const rRight = regimes[j] * n2
        oldPosAndInternal +=
          pos[left * n + i] +
          pos[right * n + j] +
          edgeByRegime[rLeft + left * n + innerLeft] +
          edgeByRegime[rRight + innerRight * n + right]
        newPosAndInternal +=
          pos[left * n + j] +
          pos[right * n + i] +
          edgeByRegime[rLeft + right * n + innerRight] +
          edgeByRegime[rRight + innerLeft * n + left]
      }
    }
  }

  if (bestI >= 1 && bestJ > bestI) {
    let left = bestI
    let right = bestJ
    while (left < right) {
      const tmp = order[left]
      order[left] = order[right]
      order[right] = tmp
      left += 1
      right -= 1
    }
    return true
  }
  return false
}

function applyGlobalSwapPass(order: number[], fast: CompiledFastCosts): boolean {
  const { n, n2, pos, edgeByRegime, regimes } = fast
  let changed = false
  for (let i = 1; i < n - 1; i += 1) {
    const a = order[i]
    const aRow = a * n
    const beforeRow = order[i - 1] * n
    const after = order[i + 1]
    const ri = regimes[i] * n2
    const ri1 = regimes[i + 1] * n2
    const posAi = pos[aRow + i]
    const edgeBeforeA = edgeByRegime[ri + beforeRow + a]
    const edgeAAfter = edgeByRegime[ri1 + aRow + after]
    let best = i
    let bestGain = 0
    for (let j = i + 1; j < n; j += 1) {
      const b = order[j]
      const bRow = b * n
      const next = j + 1 < n ? order[j + 1] : -1
      let gain = posAi + pos[bRow + j] - pos[aRow + j] - pos[bRow + i]
      gain += edgeBeforeA - edgeByRegime[ri + beforeRow + b]
      if (next >= 0) {
        const rNext = regimes[j + 1] * n2 + next
        gain += edgeByRegime[rNext + bRow] - edgeByRegime[rNext + aRow]
      }
      if (j === i + 1) {
        gain += edgeByRegime[ri1 + aRow + b] - edgeByRegime[ri1 + bRow + a]
      } else {
        const prevRow = order[j - 1] * n
        const rj = regimes[j] * n2
        gain +=
          edgeAAfter +
          edgeByRegime[rj + prevRow + b] -
          edgeByRegime[ri1 + bRow + after] -
          edgeByRegime[rj + prevRow + a]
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
  return changed
}

function quickScreenSeed(seed: readonly number[], fast: CompiledFastCosts) {
  const order = [...seed]
  applyOrOptPass(order, fast, 1)
  applyTwoOptPass(order, fast)
  return { order, score: fastTotalCost(order, fast) }
}

function polishSeed(orderInput: readonly number[], fast: CompiledFastCosts, maxPasses: number) {
  const order = [...orderInput]
  for (let pass = 0; pass < maxPasses; pass += 1) {
    const relocated = applyOrOptPass(order, fast, 3)
    const swapped = applyGlobalSwapPass(order, fast)
    const reversed = applyTwoOptPass(order, fast)
    if (!relocated && !swapped && !reversed) break
  }
  return order
}

// For ordinary performance-length SETs, also build a path from the opener by
// considering every remaining song, including songs far apart in the seeds.
function greedyOrder(seed: readonly number[], fast: CompiledFastCosts) {
  const { n, n2, pos, edgeByRegime, regimes } = fast
  const remaining = seed.slice(1)
  const order = [0]
  while (remaining.length) {
    const slot = order.length
    const prevRow = order[slot - 1] * n
    const rSlot = regimes[slot] * n2
    let best = 0
    let bestCost = Infinity
    for (let i = 0; i < remaining.length; i += 1) {
      const candidate = remaining[i]
      const score = edgeByRegime[rSlot + prevRow + candidate] + pos[candidate * n + slot]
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

  const fast = compileFastCosts(count, costs)
  let best = original
  let bestScore = fastTotalCost(best, fast)
  let moves = 0
  // Canonical seeds depend on the songs, not on the prior proposed order.
  // Including the original unchanged makes repeated application stable.
  const greedySeeds =
    seeds.length && count <= 256
      ? seeds.slice(0, Math.min(2, seeds.length)).map((seed) => greedyOrder(seed, fast))
      : []
  const candidates = [...seeds, ...greedySeeds]

  if (count > 64 && candidates.length > 2) {
    // Canonical tournament: quick 1-pass relocate + 2-opt screen on all seeds, then full polish on top 2
    const screened = candidates
      .map((seed, idx) => ({ ...quickScreenSeed(seed, fast), idx }))
      .sort((a, b) => a.score - b.score || a.idx - b.idx)
    const finalists = screened.slice(0, 2)
    for (const finalist of finalists) {
      const candidate = polishSeed(finalist.order, fast, 2)
      const score = fastTotalCost(candidate, fast)
      const moved = candidate.reduce((sum, track, slot) => sum + Number(track !== slot), 0)
      if (score < bestScore || (score === bestScore && moved < moves)) {
        best = candidate
        bestScore = score
        moves = moved
      }
    }
    return best
  }

  for (const seed of candidates) {
    const candidate = polishSeed(seed, fast, 3)
    const score = fastTotalCost(candidate, fast)
    const moved = candidate.reduce((sum, track, slot) => sum + Number(track !== slot), 0)
    if (score < bestScore || (score === bestScore && moved < moves)) {
      best = candidate
      bestScore = score
      moves = moved
    }
  }
  return best
}
