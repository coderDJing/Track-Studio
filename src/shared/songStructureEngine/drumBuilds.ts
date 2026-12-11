export interface PercussionBuild {
  /** The transition start, followed by three rhythmic landmarks. */
  beats: [number, number, number, number]
  pattern: 'accelerating' | 'rising'
}

function subdivisions(data: Uint8Array) {
  const n = Math.floor(data.length / 16)
  const widths: number[] = []
  const hits: number[] = []
  for (let i = 0; i < n; i++) {
    const bar = data.subarray(16 * i, 16 * i + 16)
    hits.push(bar.reduce((a, b) => a + b, 0))
    let width = 0
    if (bar.every((v, j) => v === Number(j % 2 === 0))) width = 8
    else if (
      i >= 2 &&
      widths[i - 1] === 8 &&
      (widths[i - 2] === 8 ? bar[2] && bar[3] : bar.slice(0, 4).every(Boolean))
    )
      width = 16
    else if (bar.every((v, j) => v === Number(j % 4 === 0))) width = 4
    widths.push(width)
  }
  return { widths, hits }
}

function doublingRun(start: number, widths: number[]): PercussionBuild | undefined {
  const i = widths.indexOf(8)
  if (i < 0 || i + 1 >= widths.length) return
  const run = widths[i + 1] !== 8 ? 1 : widths[i + 2] !== 8 ? 2 : 4
  const end = i + run
  if ((run === 1 || end + 1 < widths.length) && widths[end] === 16) {
    const entry = start + 4 * i
    const lead = entry - 8 * run
    const first = lead < start ? entry - 4 : lead
    return { pattern: 'accelerating', beats: [first, first, entry, start + 4 * end] }
  }
  if (run === 1 && i >= 1 && i === widths.length - 2 && widths.length > 8 && widths[i - 1] === 4) {
    const first = start + (i - 1) * 4
    return { pattern: 'accelerating', beats: [first, first, first + 4, first + 8] }
  }
}

function buildupDensity(end: number, hits: number[], intro: boolean): PercussionBuild | undefined {
  const n = hits.length
  if (n < 4 || (intro && n <= 8)) return
  const sum = (first: number, last: number) =>
    hits.slice(n - first, n - last).reduce((a, b) => a + b, 0)
  let length: number,
    marker: number,
    finish: number,
    ratio = 0.9
  let accelerate: boolean, rising: boolean
  if (n < 8) {
    const prior = sum(4, 2) * 0.5,
      now = hits[n - 2]
    accelerate = prior <= ratio * now
    rising = prior < now
    length = 16
    marker = 16
    finish = 8
  } else if (n < 16) {
    if (intro) ratio = 0.85
    const a = sum(8, 4) * 0.25,
      b = sum(4, 2) * 0.5,
      c = hits[n - 2]
    accelerate = a <= ratio * b && b <= ratio * c
    rising = a < (b + c) * 0.5
    length = 32
    marker = 16
    finish = 8
  } else {
    if (intro) ratio = 0.85
    const a = sum(16, 8) * 0.125,
      b = sum(8, 4) * 0.25,
      c = sum(4, 1) * 0.33333
    const interior = hits.slice(0, -1)
    accelerate = a <= ratio * b && b <= ratio * c
    rising = Math.max(...interior) - Math.min(...interior) <= 4 ? b <= ratio * c : a < (b + c) * 0.5
    length = 48
    marker = 32
    finish = 16
  }
  if (accelerate)
    return {
      pattern: 'accelerating',
      beats: [end - length, end - length, end - marker, end - finish]
    }
  if (rising) return { pattern: 'rising', beats: [end - Math.min(length, 32), 0, 0, 0] }
}

/** Inspect complete bars for a drum roll or sustained density increase approaching a chorus. */
export function rhythmicBuilds(starts: number[], original: number[], mask: Uint8Array) {
  const patterns = original.slice()
  const transitions: (PercussionBuild | undefined)[] = Array(starts.length)
  for (let i = 0; i + 1 < starts.length; i++) {
    const family = original[i] % 100
    const intro = family === 10 || family === 11
    if (!intro && ![30, 31, 50, 51].includes(family)) continue
    const start = starts[i],
      end = starts[i + 1],
      from = (start - 1) * 4
    const count = Math.trunc((end - start) / 4)
    if (count < 1 || from < 0 || from + count * 16 > mask.length) continue
    const { widths, hits } = subdivisions(mask.subarray(from, from + 16 * count))
    const pattern =
      doublingRun(start, widths) ??
      (original[i + 1] === 40 ? buildupDensity(end, hits, intro) : undefined)
    if (!pattern) continue
    transitions[i] = pattern
    if (!intro) patterns[i] = pattern.pattern === 'accelerating' ? 32 : 33
  }
  return { patterns, transitions }
}
