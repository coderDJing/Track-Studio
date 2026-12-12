import type { UsbCompareItem } from '@shared/pioneerUsbSync'

export type UsbDiffCell = {
  item: UsbCompareItem
  position: number
  occurrence: number
  repeated: boolean
  peer?: number
  status: 'same' | 'only' | 'moved' | 'changed'
}
type Indexed = UsbDiffCell & { token: string }
export type UsbDiffRow = { left?: UsbDiffCell; right?: UsbDiffCell; different: boolean }
function index(items: UsbCompareItem[]) {
  const seen = new Map<number, number>()
  const cells: Indexed[] = items.map((item, i) => {
    const occurrence = (seen.get(item.id) ?? 0) + 1
    seen.set(item.id, occurrence)
    return {
      item,
      position: i + 1,
      occurrence,
      repeated: false,
      token: item.id + ':' + occurrence,
      status: 'same'
    }
  })
  for (const cell of cells) cell.repeated = seen.get(cell.item.id)! > 1
  return cells
}

// Longest increasing subsequence of matched occurrences gives stable anchors
// in O(n log n). An insertion doesn't mark every following track as moved.
function anchors(left: Indexed[], right: Indexed[]) {
  const byToken = new Map(right.map((cell) => [cell.token, cell]))
  const tails: Indexed[] = []
  const previous = new Map<Indexed, Indexed>()
  for (const cell of left) {
    const match = byToken.get(cell.token)
    if (!match) {
      cell.status = 'only'
      continue
    }
    cell.peer = match.position
    match.peer = cell.position
    cell.repeated = match.repeated = cell.repeated || match.repeated
    let a = 0,
      b = tails.length
    while (a < b) {
      const mid = (a + b) >>> 1
      if (tails[mid].peer! < cell.peer) a = mid + 1
      else b = mid
    }
    if (a) previous.set(cell, tails[a - 1])
    tails[a] = cell
  }
  const fixed = new Set<string>()
  let last: Indexed | undefined = tails.at(-1)
  while (last) {
    fixed.add(last.token)
    last = previous.get(last)
  }
  return fixed
}
export function compareUsbLists(a: UsbCompareItem[], b: UsbCompareItem[]) {
  const left = index(a),
    right = index(b)
  // If one side is a subsequence, preserve its surrounding positions. Matching
  // the first A to A in [A,B,A] vs [B,A] would incorrectly move B.
  if (left.length !== right.length) {
    const [short, long] = left.length < right.length ? [left, right] : [right, left]
    const matches: Indexed[] = []
    for (const cell of long) {
      if (cell.item.id === short[matches.length]?.item.id) matches.push(cell)
    }
    if (matches.length === short.length)
      short.forEach((cell, i) => {
        cell.token = matches[i].token
      })
  }
  const fixed = anchors(left, right)
  let moved = 0,
    changed = 0
  for (const cell of left) {
    if (!cell.peer) continue
    const match = right[cell.peer - 1]
    if (!fixed.has(cell.token)) {
      cell.status = match.status = 'moved'
      moved++
    } else if (JSON.stringify(cell.item) !== JSON.stringify(match.item)) {
      cell.status = match.status = 'changed'
      changed++
    }
  }
  for (const cell of right) if (!cell.peer) cell.status = 'only'
  const rows: UsbDiffRow[] = []
  let i = 0,
    j = 0
  while (i < left.length || j < right.length) {
    const l = left[i],
      r = right[j]
    if (l && r && l.token === r.token) {
      rows.push({ left: l, right: r, different: l.status !== 'same' })
      i++
      j++
    } else {
      const first = l && !fixed.has(l.token) ? left[i++] : undefined
      const second = r && !fixed.has(r.token) ? right[j++] : undefined
      rows.push({ left: first, right: second, different: true })
    }
  }
  return {
    rows,
    moved,
    changed,
    leftOnly: left.length - fixed.size - moved,
    rightOnly: right.length - fixed.size - moved
  }
}
