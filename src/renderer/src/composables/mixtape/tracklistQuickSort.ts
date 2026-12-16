import { normalizeCamelotKey } from '@shared/keyDisplay'

export type TracklistQuickSortMode =
  'bpmAsc' | 'bpmDesc' | 'keyAsc' | 'keyDesc' | 'energyAsc' | 'energyDesc' | 'energyArc' | 'reverse'

export type QuickSortRow = {
  id: string
  group: string
  bpm?: number | null
  key?: string | null
  energy?: number | null
}

function camelotRank(raw: string | null | undefined): number {
  const norm = normalizeCamelotKey(raw || '')
  if (!norm) return Number.POSITIVE_INFINITY
  const num = parseInt(norm, 10)
  const letter = norm.endsWith('B') ? 1 : 0
  if (!Number.isFinite(num) || num < 1 || num > 12) return Number.POSITIVE_INFINITY
  return (num - 1) * 2 + letter
}

function validBpm(bpm: number | null | undefined): number | null {
  const n = Number(bpm)
  return Number.isFinite(n) && n > 0 ? n : null
}

function groupEnergy(group: readonly QuickSortRow[]): number | null {
  let sum = 0
  let count = 0
  for (const row of group) {
    if (typeof row.energy === 'number' && Number.isFinite(row.energy)) {
      sum += row.energy
      count += 1
    }
  }
  return count > 0 ? sum / count : null
}

function buildEnergyArcOrder(groups: QuickSortRow[][]): QuickSortRow[][] {
  const withEnergy: { group: QuickSortRow[]; energy: number }[] = []
  const withoutEnergy: QuickSortRow[][] = []
  for (const group of groups) {
    const energy = groupEnergy(group)
    if (energy === null) withoutEnergy.push(group)
    else withEnergy.push({ group, energy })
  }
  if (withEnergy.length < 2) return [...withEnergy.map((item) => item.group), ...withoutEnergy]
  withEnergy.sort((a, b) => a.energy - b.energy)

  const n = withEnergy.length
  const peakIdx = Math.max(1, Math.min(n - 1, Math.round((n - 1) * 0.65)))
  const slotTargets = Array.from({ length: n }, (_, index) => {
    if (index <= peakIdx) return index / peakIdx
    const tailSpan = Math.max(1, n - 1 - peakIdx)
    return 1 - 0.55 * ((index - peakIdx) / tailSpan)
  })
  const rankedSlots = slotTargets
    .map((target, index) => ({ index, target }))
    .sort((a, b) => a.target - b.target || a.index - b.index)

  const placed = new Array<QuickSortRow[]>(n)
  for (let rank = 0; rank < n; rank++) {
    placed[rankedSlots[rank].index] = withEnergy[rank].group
  }
  return [...placed, ...withoutEnergy]
}

export function planTracklistQuickSort(
  rows: readonly QuickSortRow[],
  mode: TracklistQuickSortMode
): string[] | null {
  if (rows.length < 2) return null
  const groups: QuickSortRow[][] = []
  const byGroup = new Map<string, QuickSortRow[]>()
  for (const row of rows) {
    let bucket = byGroup.get(row.group)
    if (!bucket) {
      bucket = []
      byGroup.set(row.group, bucket)
      groups.push(bucket)
    }
    bucket.push(row)
  }
  if (groups.length < 2) return null

  let sorted = [...groups]
  if (mode === 'reverse') {
    sorted.reverse()
  } else if (mode === 'bpmAsc' || mode === 'bpmDesc') {
    const dir = mode === 'bpmAsc' ? 1 : -1
    sorted.sort((a, b) => {
      const ba = validBpm(a[0].bpm)
      const bb = validBpm(b[0].bpm)
      if (ba === null && bb === null) return 0
      if (ba === null) return 1
      if (bb === null) return -1
      return (ba - bb) * dir
    })
  } else if (mode === 'keyAsc' || mode === 'keyDesc') {
    const dir = mode === 'keyAsc' ? 1 : -1
    sorted.sort((a, b) => {
      const ka = camelotRank(a[0].key)
      const kb = camelotRank(b[0].key)
      if (ka === Number.POSITIVE_INFINITY && kb === Number.POSITIVE_INFINITY) return 0
      if (ka === Number.POSITIVE_INFINITY) return 1
      if (kb === Number.POSITIVE_INFINITY) return -1
      return (ka - kb) * dir
    })
  } else if (mode === 'energyAsc' || mode === 'energyDesc') {
    const dir = mode === 'energyAsc' ? 1 : -1
    sorted.sort((a, b) => {
      const ea = groupEnergy(a)
      const eb = groupEnergy(b)
      if (ea === null && eb === null) return 0
      if (ea === null) return 1
      if (eb === null) return -1
      return (ea - eb) * dir
    })
  } else if (mode === 'energyArc') {
    sorted = buildEnergyArcOrder(groups)
  }

  const nextIds = sorted.flatMap((group) => group.map((row) => row.id))
  const unchanged = nextIds.every((id, index) => id === rows[index].id)
  return unchanged ? null : nextIds
}
