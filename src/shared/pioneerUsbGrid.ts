import type { IRekordboxBeatGridEntry as Beat } from '../types/globals'

export type UsbGrid = { entries: Beat[]; marker: number; durationMs: number }
export type UsbGridSnapshot = UsbGrid & { revision: string }
export type UsbGridCommand = {
  positionMs: number
  rangeMs?: number
} & (
  | { type: 'align' | 'double' | 'half' | 'range' }
  | { type: 'shift' | 'spacing'; deltaMs: number }
  | { type: 'bpm' | 'tap'; bpm: number }
  /** 整份替换为给定的逐拍网格（把 FRKB 网格写回 U 盘）。 */
  | { type: 'replace'; entries: Beat[] }
)
export type UsbGridPlan = { revision: string; commands: UsbGridCommand[] }
const limit = 1000000
const checkSize = (size: number) => {
  if (size < 1 || size > limit) throw new Error('网格拍点数量无效')
}
const round = (n: number) => {
  const floor = Math.floor(n)
  return n - floor === 0.5 && floor % 2 === 0 ? floor : Math.round(n)
}

export function validateUsbGrid(grid: UsbGrid) {
  if (!Number.isInteger(grid.durationMs) || grid.durationMs <= 0 || grid.durationMs > 0xffffffff)
    throw new Error('网格时长无效')
  checkSize(grid.entries.length)
  let time = -1,
    tail = false
  for (const entry of grid.entries) {
    if (
      !Number.isInteger(entry.timeMs) ||
      entry.timeMs < 0 ||
      entry.timeMs > 0xffffffff ||
      entry.timeMs < time ||
      (tail && entry.timeMs !== time)
    )
      throw new Error('网格时间无效')
    if (
      !Number.isInteger(entry.beatNumber) ||
      entry.beatNumber < 0 ||
      entry.beatNumber > 4 ||
      !Number.isFinite(entry.bpm) ||
      round(entry.bpm * 100) < 1 ||
      round(entry.bpm * 100) > 65535
    )
      throw new Error('网格拍号或 BPM 无效')
    tail = entry.timeMs === time
    time = entry.timeMs
  }
}
export function nearestUsbBeat(rows: Beat[], time: number) {
  let low = 0,
    high = rows.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (rows[mid].timeMs <= time) low = mid + 1
    else high = mid
  }
  return low > 0 && (low === rows.length || time - rows[low - 1].timeMs <= rows[low].timeMs - time)
    ? low - 1
    : low
}
const bar = (n: number) => ((n - 1) & 3) + 1
const markerTime = (grid: UsbGrid) => grid.entries[grid.marker - 1]?.timeMs

// Device Move retains clamped tail tuples and only inserts one leading beat.
function move(grid: UsbGrid, start: number, delta: number) {
  const end = grid.durationMs
  if (!Number.isSafeInteger(delta) || Math.abs(delta) > 60000) throw new Error('网格平移超出范围')
  if (start && grid.entries[start].timeMs + delta <= grid.entries[start - 1].timeMs)
    throw new Error('局部网格不能覆盖前一拍')
  let head = 0,
    tail = grid.entries.length
  const next = grid.entries.map((entry, i) => {
    if (i < start) return entry
    const timeMs = entry.timeMs + delta
    if (timeMs < 0) head = i + 1
    if (timeMs > end) tail = i
    return { ...entry, timeMs: Math.min(end, Math.max(0, timeMs)) }
  })
  const rows = next.slice(head, tail)
  if (rows.length <= start) throw new Error('平移后没有可用拍点')
  const first = rows[0],
    step = (rows[1]?.timeMs ?? 0) - first.timeMs
  if (!start && step > 0 && first.timeMs >= step)
    rows.unshift({ ...first, timeMs: first.timeMs - step, beatNumber: bar(first.beatNumber - 1) })
  for (;;) {
    const last = rows[rows.length - 1],
      gap = last.timeMs - (rows[rows.length - 2]?.timeMs ?? 0)
    if (gap <= 0 || last.timeMs + gap > end) break
    checkSize(rows.length + 1)
    rows.push({ ...last, timeMs: last.timeMs + gap, beatNumber: bar(last.beatNumber + 1) })
  }
  const time = markerTime(grid)
  return { ...grid, entries: rows, marker: time === undefined ? 0 : nearestUsbBeat(rows, time) + 1 }
}

function density(grid: UsbGrid, start: number, double: boolean) {
  const old = grid.entries,
    rows = old.slice(0, start)
  const first = old[start].beatNumber
  const phase = start
    ? bar(old[start - 1].beatNumber + 1)
    : double
      ? first % 2
        ? 1
        : 3
      : first === 1 || first === 4
        ? 1
        : 4
  const add = (bpm: number, timeMs: number) => {
    checkSize(rows.length + 1)
    rows.push({ bpm, timeMs, beatNumber: bar(phase + rows.length - start) })
  }
  for (let i = start; i < old.length; i++) {
    const { bpm, timeMs } = old[i]
    if (double) {
      const gap = old[i + 1]
        ? old[i + 1].timeMs - timeMs
        : i
          ? timeMs - old[i - 1].timeMs
          : grid.durationMs - timeMs
      const tempo = (round(bpm * 100) * 2) / 100
      add(tempo, timeMs)
      add(tempo, timeMs + Math.floor(gap / 2))
    } else if ((i - start) % 2 === 1 - (first % 2))
      add(Math.floor(round(bpm * 100) / 2) / 100, timeMs)
  }
  const time = markerTime(grid)
  return move(
    { ...grid, entries: rows, marker: time === undefined ? 0 : nearestUsbBeat(rows, time) + 1 },
    start,
    0
  )
}

function tempo(
  grid: UsbGrid,
  start: number,
  cmd: Extract<UsbGridCommand, { bpm: number } | { deltaMs: number }>
) {
  const old = grid.entries,
    marked = markerTime(grid) !== undefined
  const anchor = marked ? grid.marker - 1 : start,
    origin = old[anchor].timeMs
  const spacing = cmd.type === 'spacing'
  let bpm: number, period: number
  if (spacing) {
    if (
      !Number.isInteger(cmd.deltaMs) ||
      !cmd.deltaMs ||
      Math.abs(cmd.deltaMs) > 120 ||
      old.length <= start + 1
    )
      throw new Error('调整间距至少需要两拍，增量不能超过 120 毫秒')
    let ref = Math.max(start + 1, nearestUsbBeat(old, cmd.positionMs))
    if (ref === anchor) ref = anchor + 1 < old.length ? anchor + 1 : anchor - 1
    period = (Math.abs(old[ref].timeMs - origin) + cmd.deltaMs) / Math.abs(ref - anchor)
    bpm = 60000 / period
  } else {
    if (!('bpm' in cmd)) throw new Error('未知网格操作')
    bpm = cmd.bpm
    period = 60000 / bpm
  }
  if (!Number.isFinite(bpm) || bpm < 40 || bpm >= 500 || (spacing && bpm > 499))
    throw new Error('BPM 需要在 40（含）到 500（不含）之间')
  const value = round(bpm * 100) / 100
  const rows = old.slice(0, start)
  const minimum = marked && spacing ? 0 : old[start].timeMs
  const bodyTempo = marked && !spacing ? Math.trunc(bpm * 100) / 100 : value
  let index = start
  if (marked && !spacing)
    while (origin + round((index - 1 - anchor) * period) >= minimum) {
      index--
      checkSize(old.length - index)
    }
  for (let i = index; i < old.length; i++) {
    const timeMs = origin + round((i - anchor) * period)
    if (timeMs >= minimum)
      rows.push({ beatNumber: old[i]?.beatNumber ?? 0, bpm: bodyTempo, timeMs })
  }
  if (rows.length === start) throw new Error('无法保留网格起点')
  if (spacing && !marked) return move({ ...grid, entries: rows }, start, 0)
  const last = rows[rows.length - 1]
  for (let k = 1; ; k++) {
    const timeMs = last.timeMs + (spacing ? k * round(period) : round(k * period))
    if (spacing ? timeMs >= grid.durationMs : timeMs > grid.durationMs) break
    checkSize(rows.length + 1)
    rows.push({ timeMs, bpm: value, beatNumber: bar(last.beatNumber + k) })
  }
  if (marked && spacing) {
    const front: Beat[] = []
    for (let timeMs = round(rows[0].timeMs - period); timeMs > 0; timeMs -= round(period)) {
      checkSize(front.length + rows.length + 1)
      front.push({ timeMs, bpm: value, beatNumber: bar(rows[0].beatNumber - 1 - front.length) })
    }
    rows.reverse().push(...front)
    rows.reverse()
    const ref = nearestUsbBeat(rows, origin)
    for (let i = ref - 1; i >= 0; i--) rows[i].beatNumber = bar(rows[i + 1].beatNumber - 1)
  }
  const entries = spacing ? rows : rows.filter((e) => e.timeMs <= grid.durationMs)
  if (entries.length <= start) throw new Error('曲目时长内没有可用的网格')
  return { ...grid, entries, marker: marked ? nearestUsbBeat(entries, origin) + 1 : grid.marker }
}

export function editUsbGrid(source: UsbGrid, cmd: UsbGridCommand): UsbGrid {
  validateUsbGrid(source)
  if (cmd.type === 'replace') {
    if (cmd.rangeMs !== undefined || cmd.positionMs !== 0)
      throw new Error('整份替换网格不能带局部范围')
    if (!Array.isArray(cmd.entries) || !cmd.entries.length) throw new Error('替换网格为空')
    const replaced: UsbGrid = {
      ...source,
      marker: 0,
      entries: cmd.entries.map((e) => ({ timeMs: e.timeMs, bpm: e.bpm, beatNumber: e.beatNumber }))
    }
    validateUsbGrid(replaced)
    if (replaced.entries.some((e) => e.timeMs > source.durationMs))
      throw new Error('网格位置超出歌曲范围')
    return replaced
  }
  const { rangeMs, positionMs } = cmd
  for (const pos of [positionMs, rangeMs ?? 0])
    if (!Number.isInteger(pos) || pos < 0 || pos > source.durationMs)
      throw new Error('网格位置超出歌曲范围')
  const local = rangeMs !== undefined
  const grid = local ? { ...source, marker: 0 } : source
  const rows = grid.entries
  const start = local ? nearestUsbBeat(rows, rangeMs) : 0
  const ref = Math.max(start, nearestUsbBeat(rows, positionMs))
  let next: UsbGrid
  switch (cmd.type) {
    case 'range':
      if (!local || rangeMs !== positionMs) throw new Error('局部网格起点无效')
      next = move(grid, start, positionMs - rows[start].timeMs)
      break
    case 'align': {
      const phase = rows[ref].beatNumber
      next = move(
        {
          ...grid,
          entries: rows.map((e, i) =>
            i < start || (!e.beatNumber && i !== ref)
              ? e
              : { ...e, beatNumber: bar(e.beatNumber - phase + 1) }
          )
        },
        start,
        positionMs - rows[ref].timeMs
      )
      break
    }
    case 'shift':
      next = move(grid, start, cmd.deltaMs)
      break
    case 'half':
    case 'double':
      next = density(grid, start, cmd.type === 'double')
      break
    case 'spacing':
    case 'bpm':
    case 'tap':
      next = tempo(grid, start, cmd)
      if (cmd.type === 'tap' && !local && markerTime(next) === undefined)
        next = editUsbGrid(next, { type: 'align', positionMs })
      break
    default:
      throw new Error('未知网格操作')
  }
  validateUsbGrid(next)
  if (start && rows.slice(0, start).some((e, i) => next.entries[i] !== e))
    throw new Error('局部操作影响前段网格')
  return next
}

export class UsbTapTempo {
  private first = 0
  private last = 0
  count = 0
  tap(now: number) {
    const gap = now - this.last
    const mean = (this.last - this.first) / (this.count - 1)
    if (
      !this.count ||
      gap <= 120 ||
      gap > 1500 ||
      (this.count > 1 && Math.abs(gap - mean) > mean * 0.16)
    ) {
      this.first = this.last = now
      this.count = 1
      return null
    }
    this.last = now
    return (60000 * this.count++) / (now - this.first)
  }
}
