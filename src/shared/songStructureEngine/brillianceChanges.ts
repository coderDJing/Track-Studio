import { average } from './openingCues'

export function brillianceProfile(samples: number[], count: number, position: number) {
  const values = Array.from({ length: count * 8 }, (_, i) => samples[i] ?? 0)
  const offset = (position - 1) * 8
  let max = 0
  for (let i = offset; i < values.length; i++) max = Math.max(max, values[i])
  const scale = 1 / (max || 0.003)
  const length = values.length - offset
  for (let i = 0; i < length - 24; i++) values[i] = values[i + offset] * scale
  return { values, beats: Math.floor(length / 8) }
}

/** Changes in the sum of high-frequency peaks across eight subdivisions per beat. */
export function brillianceTransitions(signal: number[], activeBeats: number) {
  const count = Math.min(Math.floor(activeBeats / 4), Math.floor(signal.length / 32))
  const peaks = Array<number>(count).fill(0)
  for (let bar = 0; bar < count - 4; bar++) {
    let rising = false
    const start = 32 * bar
    for (let j = start; j < start + 31; j++) {
      if (signal[j + 1] > signal[j]) rising = true
      else {
        if (rising) peaks[bar] += signal[j]
        rising = false
      }
    }
  }
  const scale = 1 / (Math.max(0, ...peaks) || 0.003)
  const level = peaks.map((v) => v * scale || 0.003)
  const ratio = level.map((v, i) => (i ? v / level[i - 1] : 0))
  const rises = ratio.filter((v) => v >= 1)
  const falls = ratio.filter((v) => v > 0 && v < 1)
  let upper = 1.15 * (average(rises) || 0.003),
    lower = 0.85 * (average(falls) || 0.003)
  const ordinal = Math.floor(count / 16)
  if (ordinal > 0 && ordinal <= rises.length) {
    rises.sort((a, b) => a - b)
    upper = Math.max(upper, rises[rises.length - ordinal])
    lower = Math.min(lower, rises[ordinal - 1])
  }
  const bars: number[] = []
  for (let i = 0; i < count - 5; i++) {
    const first = ratio[i + 1],
      second = ratio[i + 2],
      third = ratio[i + 3]
    if ((first <= upper && first >= lower) || third >= 1.15 || third <= 0.85) continue
    if (first < 1 && second > lower && level[i] > (first > 0.5 ? 0.3 : 0.5)) {
      bars.push(i + (first * second < 0.8 ? 2 : 3))
      i++
    } else if (first > 1 && second < upper && level[i + 1] > (first >= 2 ? 0.5 : 0.4)) {
      bars.push(i + (first * second > 0.8 ? 2 : 3))
      i++
    }
  }
  return bars.concat(Array<number>(count - bars.length).fill(0))
}
