import { harmonyMove, type HarmonyMode } from '@shared/mixtapeHarmony'

export type OrderComparisonRow = {
  key?: string | null
  bpm?: number | null
}

export type OrderQualityMetrics = {
  pairCount: number
  harmonicMatches: number
  keyConflicts: number
  avgBpmDelta: number | null
}

export type OrderComparisonSummary = {
  before: OrderQualityMetrics
  after: OrderQualityMetrics
}

export function measureOrderQuality(
  rows: readonly OrderComparisonRow[],
  harmony: HarmonyMode
): OrderQualityMetrics {
  const pairCount = Math.max(0, rows.length - 1)
  if (pairCount === 0) {
    return { pairCount: 0, harmonicMatches: 0, keyConflicts: 0, avgBpmDelta: null }
  }
  let harmonicMatches = 0
  let keyConflicts = 0
  let bpmDeltaSum = 0
  let bpmDeltaCount = 0
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1]
    const curr = rows[i]
    const move = harmonyMove(prev.key || '', curr.key || '', harmony)
    if (move === 'distant') keyConflicts += 1
    else if (move) harmonicMatches += 1
    const a = Number(prev.bpm)
    const b = Number(curr.bpm)
    if (Number.isFinite(a) && a > 0 && Number.isFinite(b) && b > 0) {
      bpmDeltaSum += Math.abs(b - a)
      bpmDeltaCount += 1
    }
  }
  return {
    pairCount,
    harmonicMatches,
    keyConflicts,
    avgBpmDelta: bpmDeltaCount > 0 ? Number((bpmDeltaSum / bpmDeltaCount).toFixed(1)) : null
  }
}

export function summarizeOrderComparison(
  beforeRows: readonly OrderComparisonRow[],
  afterRows: readonly OrderComparisonRow[],
  harmony: HarmonyMode
): OrderComparisonSummary {
  return {
    before: measureOrderQuality(beforeRows, harmony),
    after: measureOrderQuality(afterRows, harmony)
  }
}
