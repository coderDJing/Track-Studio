import { average, deviation } from './openingCues'

function prominentBars(ratios: number[]) {
  const ranked = Array.from({ length: 17 }, (_, i) => i + 1).sort(
    (a, b) => ratios[b - 1] - ratios[a - 1] || a - b
  )
  const peaks = ranked.filter((p, i) => i === 16 || p > 3 || ratios[p - 1] >= 1.35).slice(0, 5)
  if (Math.abs(peaks[1] - peaks[0]) === 1) peaks.splice(peaks[1] > peaks[0] ? 1 : 0, 1)
  if (peaks[2] === peaks[1] + 1) peaks.splice(2, 1)
  else if (peaks[1] === peaks[0] + 1) peaks.splice(1, 1)
  return peaks.slice(0, 3).sort((a, b) => a - b)
}

function reorder(peaks: number[], contrast: number[]) {
  const [a, b, c] = peaks
  const weight = (p: number) => contrast[p - 2] + contrast[p] + contrast[p + 1]
  const prefer = (p: number, q: number) =>
    q === p + 2 && (contrast[q - 1] / contrast[p - 1] > 2 || weight(q) < weight(p))
  const first = a >= 3 && prefer(a, b),
    last = prefer(b, c)
  if (first) return last ? [c, b, a] : [b, a, c]
  return last ? [a, c, b] : peaks
}

function selectBandChange(
  levels: number[],
  rise: number[],
  contrast: number[],
  order: number[],
  bass: boolean
) {
  for (const beat of order) {
    if (beat < 2) continue
    const i = beat - 1,
      value = levels[i],
      strength = contrast[i]
    if (beat === 2) {
      if (!(rise[i] > 1 && (contrast[2] + contrast[3]) * 0.5 < 1.4 && strength > 1.5)) continue
    } else {
      const before = levels.slice(rise[1] < 0.85 ? 1 : 0, i)
      const mean = average(before),
        spread = deviation(before, mean)
      // An unordered lower-bound comparison also indicates an outlier.
      let unusual =
        spread < 0.005
          ? Math.abs(mean - value) / (bass && !spread ? 0.003 : spread) > 15
          : value / (mean + spread) > 1.15 || !(value / (mean - spread) >= 1 / 1.15)
      if (!unusual && beat >= 4 && strength > 1.3) {
        const local = levels.slice(i - (beat >= 10 ? 4 : 2), i)
        const center = average(local),
          width = deviation(local, center)
        unusual = value / (center + width) > 1.2 || !(value / (center - width) >= 1 / 1.2)
      }
      if (levels.length >= beat + 3 && unusual) {
        const following = levels[beat] / (levels[beat + 2] || 0.003)
        const support = Math.min(
          (contrast[beat] + contrast[beat + 1]) * 0.5,
          (contrast[beat + 1] + contrast[beat + 2]) * 0.5
        )
        if (!(
          support < 1.4 ||
          support < 0.6 * strength ||
          Math.max(following, 1 / following) < 1.1
        ))
          continue
      } else {
        if (beat < 4) continue
        const preceding = average(levels.slice(i - (bass ? 3 : 2), i)) || 0.003
        if (!(value / preceding > 1.4 || value / preceding < 0.7)) continue
      }
    }
    if (beat === 2 && rise[1] <= 1.6) return beat
    if (beat >= 3 && rise[i] <= 1) return beat + Number(rise[i] * rise[beat] > 0.83)
    const adjacent = value / (levels[beat + 1] || 0.003)
    return (
      beat + Number((rise[beat] > 1.15 || rise[beat] < 0.6) && (adjacent > 1.05 || adjacent < 0.95))
    )
  }
  return 0
}

export function bandChangeCue(input: number[], bass: boolean) {
  const maximum = Math.max(...input)
  const scale = maximum === 0 ? 0.003 : 1 / maximum
  const levels = bass
    ? input.slice(0, 27).map((v) => v * scale)
    : input.map((v) => v / (maximum || 0.003))
  const signal = bass ? levels : input
  const rise = signal.map((v, i) => (i ? (v || 0.003) / (signal[i - 1] || 0.003) : 0))
  const contrast = rise.map((v, i) => (i ? Math.max(v, 1 / v) : 0))
  const ranked = contrast.slice()
  if (bass) {
    for (let i = 1; i <= 16; i++)
      if (levels[i - 1] < 0.02 && levels[i] < 0.02 && ranked[i] < 3) ranked[i] = 1
  }
  const prominent = prominentBars(ranked)
  const chosen = selectBandChange(
    levels,
    rise,
    ranked,
    bass ? prominent : reorder(prominent, ranked),
    bass
  )
  return { chosen, rise, contrast, levels }
}
