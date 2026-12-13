import { normalizeCamelotKey } from '@shared/keyDisplay'

export type TracklistQuickSortMode = 'bpmAsc' | 'bpmDesc' | 'keyAsc' | 'reverse'

export type QuickSortRow = {
  id: string
  group: string
  bpm?: number | null
  key?: string | null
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

  const sorted = [...groups]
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
  } else if (mode === 'keyAsc') {
    sorted.sort((a, b) => camelotRank(a[0].key) - camelotRank(b[0].key))
  }

  const nextIds = sorted.flatMap((group) => group.map((row) => row.id))
  const unchanged = nextIds.every((id, index) => id === rows[index].id)
  return unchanged ? null : nextIds
}
