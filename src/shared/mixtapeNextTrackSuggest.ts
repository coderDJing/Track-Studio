import { harmonyMove, type HarmonyMode, type HarmonyMove } from './mixtapeHarmony'
import { normalizeCamelotKey } from './keyDisplay'

export type NextTrackSuggestReference = {
  bpm: number
  key: string
  energy?: number
  harmonyMode?: HarmonyMode
  excludeFilePaths?: string[]
  limit?: number
}

export type NextTrackCandidateInput = {
  filePath: string
  title: string
  artist?: string
  bpm?: number
  key?: string
  duration?: string
  energyScore?: number
}

export type NextTrackSuggestion = {
  filePath: string
  title: string
  artist: string
  bpm: number
  key: string
  duration: string
  energyScore?: number
  score: number
  move: HarmonyMove | 'unknown'
  bpmDiff: number
  bpmPercent: number
  halfOrDouble: boolean
}

const MOVE_SCORE: Record<HarmonyMove, number> = {
  same: 55,
  boost: 49,
  drop: 48,
  relative: 47,
  energy: 40,
  diagonal: 38,
  semitone: 30,
  parallel: 28,
  distant: 6
}

export function rankNextTrackCandidates(
  ref: NextTrackSuggestReference,
  candidates: readonly NextTrackCandidateInput[]
): NextTrackSuggestion[] {
  const refBpm = Number(ref.bpm)
  if (!Number.isFinite(refBpm) || refBpm <= 0) return []
  const refKey = normalizeCamelotKey(ref.key) || ''
  const harmony: HarmonyMode = ref.harmonyMode ?? 'fuzzy'
  const limit = Math.max(1, Math.min(100, ref.limit ?? 30))

  const results: NextTrackSuggestion[] = []
  for (const candidate of candidates) {
    const bpm = Number(candidate.bpm)
    if (!Number.isFinite(bpm) || bpm <= 0 || !candidate.filePath) continue

    const ratios = [
      { effective: bpm, halfOrDouble: false },
      { effective: bpm * 2, halfOrDouble: true },
      { effective: bpm / 2, halfOrDouble: true }
    ]
    let best = ratios[0]
    let bestRelDiff = Math.abs(best.effective - refBpm) / refBpm
    for (let i = 1; i < ratios.length; i += 1) {
      const rel = Math.abs(ratios[i].effective - refBpm) / refBpm
      if (rel < bestRelDiff) {
        best = ratios[i]
        bestRelDiff = rel
      }
    }
    if (bestRelDiff > 0.14) continue

    const bpmScore =
      bestRelDiff <= 0.08
        ? 35 - (bestRelDiff / 0.08) * 18
        : Math.max(0, 17 - ((bestRelDiff - 0.08) / 0.06) * 17)
    const halfPenalty = best.halfOrDouble ? 4 : 0

    const candKey = normalizeCamelotKey(candidate.key ?? '') || ''
    const move: HarmonyMove | 'unknown' =
      refKey && candKey ? (harmonyMove(refKey, candKey, harmony) ?? 'unknown') : 'unknown'
    const keyScore = move === 'unknown' ? 18 : MOVE_SCORE[move]

    let energyScorePart = 5
    if (
      typeof ref.energy === 'number' &&
      Number.isFinite(ref.energy) &&
      typeof candidate.energyScore === 'number' &&
      Number.isFinite(candidate.energyScore)
    ) {
      const diff = Math.abs(candidate.energyScore - ref.energy)
      energyScorePart = Math.max(0, 10 - diff * 14)
    }

    const totalScore = Math.max(
      1,
      Math.min(100, Math.round(keyScore + bpmScore + energyScorePart - halfPenalty))
    )

    results.push({
      filePath: candidate.filePath,
      title: candidate.title,
      artist: candidate.artist?.trim() || '',
      bpm: Number(bpm.toFixed(1)),
      key: candKey || candidate.key || '',
      duration: candidate.duration || '',
      energyScore: candidate.energyScore,
      score: totalScore,
      move,
      bpmDiff: Number((best.effective - refBpm).toFixed(1)),
      bpmPercent: Number((((best.effective - refBpm) / refBpm) * 100).toFixed(1)),
      halfOrDouble: best.halfOrDouble
    })
  }

  results.sort(
    (a, b) =>
      b.score - a.score ||
      Math.abs(a.bpmPercent) - Math.abs(b.bpmPercent) ||
      a.title.localeCompare(b.title)
  )
  return results.slice(0, limit)
}
