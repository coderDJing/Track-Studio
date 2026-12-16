export const CUE_OVERLAP_QUICK_BPMS = [120, 124, 128, 132, 140] as const

export function clampCueOverlapBpm(value: number): number {
  return Number(Math.min(999, Math.max(1.01, value)).toFixed(2))
}

export function nudgeCueOverlapBpm(
  currentBpm: number,
  initialBpm: number,
  direction: 1 | -1,
  mode: 'fine' | 'normal' | 'coarse' = 'normal'
): number {
  const numeric = Number(currentBpm)
  const base = Number.isFinite(numeric) && numeric > 0 ? numeric : initialBpm
  const step = mode === 'fine' ? 0.1 : mode === 'coarse' ? 5 : 1
  return clampCueOverlapBpm(base + direction * step)
}

export function stepCueOverlapQuickBpm(
  currentBpm: number,
  initialBpm: number,
  direction: 1 | -1
): number {
  const cur = Number(currentBpm) || initialBpm
  let bestIdx = 0
  let bestDist = Infinity
  for (let i = 0; i < CUE_OVERLAP_QUICK_BPMS.length; i++) {
    const dist = Math.abs(CUE_OVERLAP_QUICK_BPMS[i] - cur)
    if (dist < bestDist) {
      bestDist = dist
      bestIdx = i
    }
  }
  const nextIdx = Math.max(0, Math.min(CUE_OVERLAP_QUICK_BPMS.length - 1, bestIdx + direction))
  return CUE_OVERLAP_QUICK_BPMS[nextIdx]
}

export function resolveCueOverlapQuickBpmShortcut(key: string): number | null {
  if (!/^[1-5]$/.test(key)) return null
  return CUE_OVERLAP_QUICK_BPMS[Number(key) - 1] ?? null
}

export function listCueOverlapErrorRowIndices(
  rows: ReadonlyArray<{ error: string | null | undefined }>
): number[] {
  const indices: number[] = []
  for (let i = 0; i < rows.length; i++) {
    if (rows[i]?.error) indices.push(i)
  }
  return indices
}

export function stepCueOverlapErrorRowIndex(
  rows: ReadonlyArray<{ error: string | null | undefined }>,
  currentRowIndex: number,
  direction: 1 | -1
): number {
  const errorIndices = listCueOverlapErrorRowIndices(rows)
  if (!errorIndices.length) return -1
  const existingPos = errorIndices.indexOf(currentRowIndex)
  if (existingPos >= 0) {
    const nextPos = (existingPos + direction + errorIndices.length) % errorIndices.length
    return errorIndices[nextPos]
  }
  if (direction > 0) {
    return errorIndices.find((idx) => idx > currentRowIndex) ?? errorIndices[0]
  }
  for (let i = errorIndices.length - 1; i >= 0; i--) {
    if (errorIndices[i] < currentRowIndex) return errorIndices[i]
  }
  return errorIndices[errorIndices.length - 1]
}
