import type { MixtapeOrderOptions } from '@shared/mixtapeHarmonicOrder'

// Consider complete groups only. Bound the number of full pitch searches on long sets.
export function studioOrderVariations(
  order: number[],
  options: MixtapeOrderOptions,
  score: (seq: number[]) => number
) {
  const first = Number(options.keepFirst)
  const end = order.length - Number(options.keepLast)
  const count = end - first
  if (count < 2) return []
  const pool = new Map<string, { seq: number[]; cost: number }>()
  const budget = Math.max(8, Math.min(180, Math.floor(8000 / order.length)))
  const moves = Math.min(count - 1, budget)
  for (let distance = 1; distance < count && pool.size < budget; distance++) {
    const starts = Math.min(count - distance, moves)
    for (let slot = 0; slot < starts && pool.size < budget; slot++) {
      const a = first + Math.floor((slot * (count - distance)) / starts)
      const b = a + distance
      for (const [from, to] of [
        [a, b],
        [b, a]
      ]) {
        const seq = order.slice()
        seq.splice(to, 0, ...seq.splice(from, 1))
        const key = seq.join(',')
        if (!pool.has(key)) pool.set(key, { seq, cost: score(seq) })
      }
    }
  }
  return [...pool.values()].sort((a, b) => a.cost - b.cost).map((item) => item.seq)
}
