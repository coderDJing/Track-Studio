// Run: pnpm exec tsx scripts/benchmark_set_auto_order.ts
// 合成元数据回归，不读取音频、数据库或人工标签。数字只描述规则行为。
import assert from 'node:assert/strict'
import {
  buildSetAutoOrder,
  buildSetAutoOrderPlans,
  compareOrderPair,
  readOrderTrack,
  SET_AUTO_ORDER_MODES,
  type SetAutoOrderSong
} from '../src/shared/setAutoOrder'
import { isHarmonicMixCompatible } from '../src/shared/keyDisplay'

function random(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed
  }
}

function fixture(size: number, seed: number): SetAutoOrderSong[] {
  const next = random(seed)
  const pick = (n: number) => Math.floor((next() / 4294967296) * n)
  return Array.from({ length: size }, (_, i) => {
    const energyScore = 40 + pick(51)
    return {
      setItemId: 's' + i,
      title: undefined,
      artist: 'a' + pick(10),
      bpm: 124 + pick(17),
      key: String(5 + pick(7)) + (pick(5) ? 'A' : 'B'),
      genre: pick(4) ? 'Techno' : 'Deep Techno',
      energyAlgorithmVersion: 16,
      energyScore,
      energyAnalysis: {
        drivingScore: energyScore - 10 + pick(21),
        highEnergyCoverageScore: energyScore - 20 + pick(26)
      }
    }
  })
}

function adjacentCosts(songs: SetAutoOrderSong[]) {
  const tracks = songs.map(readOrderTrack)
  return tracks.map((a) =>
    tracks.map((b) => {
      const { base, variation } = compareOrderPair(a, b)
      return base + variation
    })
  )
}

// 独立计算平稳模式的最小代价，只固定第一首。覆盖旧、新精确搜索分界。
function bestSteadyCost(costs: number[][]) {
  const n = costs.length
  assert(n <= 16)
  const states = 1 << n
  const dp = new Float64Array(n * states).fill(Infinity)
  dp[n] = 0
  for (let mask = 1; mask < states; mask += 2) {
    for (let i = 0; i < n; i++) {
      const score = dp[mask * n + i]
      if (score === Infinity) continue
      for (let j = 1; j < n; j++) {
        if (mask & (1 << j)) continue
        const dest = (mask | (1 << j)) * n + j
        dp[dest] = Math.min(dp[dest], score + costs[i][j])
      }
    }
  }
  return Math.min(...dp.subarray(-n))
}

const measurements = () => ({
  pairs: 0,
  tempoJumps: 0,
  keyChanges: 0,
  energySteps: 0,
  artistRepeats: 0,
  energySpread: 0
})
function measure(songs: SetAutoOrderSong[], stats: ReturnType<typeof measurements>) {
  for (let i = 1; i < songs.length; i++) {
    const a = songs[i - 1],
      b = songs[i]
    stats.pairs++
    if (Math.max(a.bpm!, b.bpm!) >= 1.08 * Math.min(a.bpm!, b.bpm!)) stats.tempoJumps++
    if (!isHarmonicMixCompatible(a.key!, b.key!)) stats.keyChanges++
    if (Math.abs(a.energyScore! - b.energyScore!) >= 20) stats.energySteps++
    if (a.artist === b.artist) stats.artistRepeats++
  }
  // 跳过固定开场，衡量末四分之一与首四分之一的能量均值差。
  const n = Math.floor(songs.length / 4)
  for (let i = 0; i < n; i++)
    stats.energySpread += (songs[songs.length - 1 - i].energyScore! - songs[1 + i].energyScore!) / n
}

function run(size: number, count: number) {
  const stats = {
    original: measurements(),
    steady: measurements(),
    raise: measurements(),
    lower: measurements(),
    peak: measurements(),
    wave: measurements()
  }
  let steadyCost = 0
  let minimum = 0
  let optimal = 0
  let reorderedAgain = 0
  for (let k = 0; k < count; k++) {
    const songs = fixture(size, 137 + k * 8713)
    const indexes = new Map(songs.map((s, i) => [s.setItemId, i]))
    const { modes } = buildSetAutoOrderPlans(songs, [], { keepFirst: true })
    measure(songs, stats.original)
    for (const mode of SET_AUTO_ORDER_MODES) {
      const ids = modes[mode].orderedIds
      assert.equal(ids.length, size)
      assert.equal(new Set(ids).size, size)
      assert.equal(ids[0], songs[0].setItemId)
      const ordered = ids.map((id) => songs[indexes.get(id)!])
      if (buildSetAutoOrder(ordered, mode, [], { keepFirst: true }).some((id, i) => id !== ids[i]))
        reorderedAgain++
      measure(ordered, stats[mode])
    }
    const matrix = adjacentCosts(songs)
    const order = modes.steady.orderedIds.map((id) => indexes.get(id)!)
    const score = order.reduce((sum, id, i) => (i ? sum + matrix[order[i - 1]][id] : 0), 0)
    steadyCost += score
    if (size <= 16) {
      const best = bestSteadyCost(matrix)
      assert(score >= best)
      minimum += best
      if (score === best) optimal++
    }
  }
  for (const entry of Object.values(stats))
    entry.energySpread = Number((entry.energySpread / count).toFixed(2))
  return {
    size,
    count,
    steadyCost,
    oracle: size <= 16 ? { minimum, optimal } : undefined,
    reorderedAgain,
    stats
  }
}

function lockedReplay() {
  const next = random(1)
  const blocks = [{ id: 'pair', itemIds: ['B', 'C'] }]
  let reorderedAgain = 0
  const count = 275
  for (let k = 0; k < count; k++) {
    const songs = Array.from({ length: 15 }, (_, i) => ({
      setItemId: String.fromCharCode(65 + i),
      title: undefined,
      artist: undefined,
      genre: undefined,
      bpm: 112 + (next() % 34),
      key: '8A'
    }))
    const ids = buildSetAutoOrder(songs, 'steady', blocks, { keepFirst: true })
    assert.equal(new Set(ids).size, 15)
    assert.equal(ids[0], 'A')
    assert.equal(ids.indexOf('C'), ids.indexOf('B') + 1)
    const second = buildSetAutoOrder(
      ids.map((id) => songs[id.charCodeAt(0) - 65]),
      'steady',
      blocks,
      { keepFirst: true }
    )
    if (ids.some((id, i) => second[i] !== id)) reorderedAgain++
  }
  return { count, reorderedAgain }
}

process.stdout.write(
  JSON.stringify(
    { locked: lockedReplay(), unlocked: [13, 14, 15, 16, 32, 64].map((n) => run(n, 24)) },
    null,
    2
  ) + '\n'
)
