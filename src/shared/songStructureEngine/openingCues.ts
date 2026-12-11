export function average(data: readonly number[]) {
  return data.length ? data.reduce((sum, value) => sum + value, 0) / data.length : 0
}
export function deviation(data: readonly number[], mean = average(data)) {
  return average(data.map((value) => Math.abs(value - mean)))
}
export function barMeans(peaks: readonly number[], position: number, count: number) {
  return Array.from({ length: count }, (_, i) => {
    if (i === count - 1) return 0
    const start = position - 1 + 4 * i
    return (peaks[start] + peaks[start + 1] + peaks[start + 2] + peaks[start + 3]) * 0.25
  })
}

export function sustainedBassRises(peaks: readonly number[], position: number) {
  const levels = barMeans(peaks, position, Math.trunc(peaks.length / 4))
  const change = levels.slice(1).map((v, i) => v - levels[i])
  const threshold = Math.max(0.15, 0.6 * Math.max(0, ...change))
  const bars: number[] = []
  for (let i = 1; i + 2 < levels.length; i++) {
    if (change[i - 1] <= threshold) continue
    const future = levels.slice(i + 1, i + 3)
    if (future.every((v) => v >= 0.7 * levels[i] && v <= 1.3 * levels[i])) bars.push(i)
  }
  return { bars, beats: bars.map((bar) => position + bar * 4) }
}

export function bassAttackCue(peaks: readonly number[], position: number) {
  const bars = barMeans(peaks, position, Math.trunc((peaks.length - position + 1) / 4))
  const maximum = Math.max(0, ...bars) || 0.003
  const levels = bars.map((v) => v / maximum)
  const rises: number[] = []
  for (let i = 1; i < Math.min(25, levels.length); i++) {
    const ratio = levels[i - 1] ? levels[i] / levels[i - 1] : levels[i] * (1000 / 3)
    if (ratio >= 2 && levels[i] > 0.095) rises.push(i + 1)
  }
  const fold = (a: number, b: number) => {
    const r = (b || 0.003) / (a || 0.003)
    return r < 1 ? 1 / r : r
  }
  const matches = rises.filter((i) => {
    const two = (levels[i] ?? 0) + (levels[i + 1] ?? 0)
    return (
      fold(levels[i - 1], two * 0.5) <= 1.2 &&
      fold(levels[i - 1], (two + (levels[i + 2] ?? 0)) / 3) <= 1.3
    )
  })
  // Reconsider unconfirmed transients with progressively wider contrast tolerances.
  for (const [near, far, prior] of [
    [0.1, 0.13, Infinity],
    [0.14, 0.16, 0.04],
    [0.18, 0.3, 0.01]
  ]) {
    if (matches.length >= rises.length) break
    for (const i of rises) {
      if (matches[matches.length - 1] === i) continue
      if (deviation(levels.slice(i, i + 3)) > near || deviation(levels.slice(i, i + 7)) > far)
        continue
      if (Number.isFinite(prior)) {
        const before = levels.slice(Math.max(0, i - 5), i - 1)
        if (deviation(before) > prior || levels[i - 1] / (average(before) || 0.003) < 3) continue
      }
      matches.push(i)
    }
  }
  matches.sort((a, b) => a - b)
  const first = matches[0] ?? 0
  return matches[1] === first + 1 ? first + 1 : first
}

export function spectralEntryCue(levels: readonly number[]) {
  if (levels.length < 112) return 0
  const positive = (a: readonly number[]) => a.filter((v) => v > 0).length
  const primary: number[] = []
  for (let i = 0; i < 96 && primary.length < 3; i++) {
    if (levels[i] < 0.5 || (i % 4 && levels[i + 1] + levels[i + 2] + levels[i + 3] === 0)) continue
    const win = levels.slice(i, i + 8),
      hits = positive(win)
    if (hits >= 4 && win.reduce((a, b) => a + b, 0) / hits >= (hits >= 5 ? 0.4 : 0.5))
      primary.push(i + 1)
  }
  let alternate = 0
  for (let i = 5; i <= 96; i++) {
    if (i >= 35 && levels.slice(0, i).some((v) => v !== 0)) break
    const window = levels.slice(i, i + 16),
      hits = positive(window),
      mean = average(window)
    if (
      window[0] > 0 &&
      (hits >= 8 ? mean > 0.1 : hits >= 6 && mean > 0.2) &&
      (window[0] * window[1] > 0 || window[0] * window[2] * window[3] > 0) &&
      average(levels.slice(4, i)) < 0.05
    ) {
      alternate = i + 1
      break
    }
  }
  for (let i = 8; !alternate && i < 34; i++) {
    let prior = 0,
      dense = false
    for (let j = 0; j + 4 <= i; j += 4) {
      const n = positive(levels.slice(j, j + 4))
      if (prior >= 3 && n >= 3) dense = true
      prior = n
    }
    if (dense) break
    const mean = average(levels.slice(i, i + 12))
    if (
      levels[i] > 0 &&
      [0, 4, 8].every((j) => positive(levels.slice(i + j, i + j + 4)) >= 3) &&
      mean > 0.4 &&
      average(levels.slice(0, i)) < mean * 0.5
    )
      alternate = i + 1
  }
  for (let i = 7; !alternate && i < 66; i++) {
    const win = levels.slice(i, i + 8),
      hits = positive(win)
    if (
      win[0] > 0 &&
      hits >= 3 &&
      average(levels.slice(i, i + 24)) >= 0.1 &&
      average(levels.slice(0, i)) < 0.04 &&
      (win.reduce((a, b) => a + b, 0) / hits >= 0.65 ||
        (win[0] > 0.7 && win[1] > 0.3 && win[2] > 0.3))
    )
      alternate = i + 1
  }
  const bar = (beat: number) => Math.trunc((beat - 1) * 0.25 + 1.5)
  const first = primary[0] ?? 0
  const main = bar(first),
    alt = bar(alternate)
  const neighbors = (a: number, b: number) => (a === 4 && b === 5) || (a === 8 && b === 9)
  const pick =
    !neighbors(alt, main) && (main === 1 || neighbors(main, alt) || (main > alt && alt !== 1))
      ? alternate
      : first
  const group = bar(pick),
    second = bar(primary[1] ?? 0)
  if (group > 1) {
    if ((pick >= 14 && pick <= 19) || (group === 4 && second === 5)) return 5
    if ((pick >= 30 && pick <= 35) || (group === 8 && second === 9)) return 9
  }
  return group
}
