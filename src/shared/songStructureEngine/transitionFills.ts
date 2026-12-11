import { average } from './openingCues'
import type { TrackFeatures } from './trackFeatures'
import type { SectionBoundaries } from './boundaries'

function offbeatExcursion(levels: number[], beat: number) {
  if (beat < 13 || beat > levels.length) return 0
  const local = levels.slice(beat - 13, beat)
  for (let i = 0; i < 7; i++) {
    local[i] ||= 0.003
    const ratio = local[i + 1] / local[i]
    if (ratio < 0.7 || ratio > 1.5) return 0
  }
  for (let i = 8; i < 12; i++) {
    const prev = local[i - 1],
      now = local[i],
      next = local[i + 1]
    const sum = local[i - 4] + local[i - 3] + local[i - 2] + local[i - 1]
    if (
      (now < 0.66 * prev && now < 0.165 * sum && now * next < 0.8 * prev * now) ||
      (now > 2 * prev && now > 0.5 * sum && now * next > 2 * prev * now)
    )
      return beat - 12 + i
  }
  return 0
}

function hasPeakTrain(values: number[], start: number) {
  let last = -1,
    rising = false,
    span = 0,
    equal = true,
    gap = 0,
    loudest = 0
  for (let i = start; i < start + 15; i++) {
    if (values[i + 1] > values[i]) {
      rising = true
      continue
    }
    if (!rising) continue
    rising = false
    const step = i - last
    const ratio = values[i] / values[last]
    if (last >= 0 && step >= 2 && step <= 4 && ratio > 0.7 && ratio < 1.43) {
      if (span && gap !== step) equal = false
      span++
      gap = step
      loudest = Math.max(loudest, values[i], values[last])
    } else {
      span = 0
      equal = true
      loudest = 0
    }
    last = i
  }
  return span >= 2 && loudest >= 0.1 && (loudest >= 0.35 || equal)
}

export function fillDetector(first: number, f: TrackFeatures, b: SectionBoundaries) {
  const secondary = Array.from({ length: Math.floor(f.energy.quarterPeaks.length / 4) }, (_, i) => {
    const q = f.energy.quarterPeaks,
      k = 4 * i
    return 0.25 * (q[k] + q[k + 1] + q[k + 2] + q[k + 3])
  })
  return (start: number, beat: number, up: boolean, brillianceBeat = beat) => {
    if (beat - start >= 16) {
      let drop = 0
      let prev = 0
      for (let bar = 0; bar < 4; bar++) {
        const base = beat - 17 + 4 * bar
        const mean = average(f.energy.peaks.slice(base, base + 4))
        if (bar && !drop && mean < 0.5 * prev) {
          drop = beat - 16 + 4 * bar
          if (!up) return drop
        } else if (drop && mean > 1.25 * prev) return beat - 16 + 4 * bar
        prev = mean
      }
      if (drop) return drop
      const excursion = offbeatExcursion(secondary, beat)
      if (excursion) return excursion
    }
    const bar = Math.trunc((brillianceBeat - first) / 4)
    const count = Math.trunc(b.brilliance.beats / 4)
    if (bar < 2 || bar > count || count < 4) return 0
    const train = (i: number) => i < count - 4 && hasPeakTrain(b.brilliance.values, i * 32 + 16)
    return !train(bar - 2) && train(bar - 1) ? brillianceBeat - 2 : 0
  }
}

export function fillSuppression(f: TrackFeatures) {
  const peak = f.energy.peaks,
    mid = f.energy.midPower
  const energy = peak.map((_, i) => mid[4 * i] + mid[4 * i + 1] + mid[4 * i + 2] + mid[4 * i + 3])
  const max = Math.max(...peak) || 0.003,
    scale = Math.max(...energy) || 0.003
  const quiet = (i: number) => energy[i] / scale < 0.04
  return (beat: number, next: number): 'active' | 'remove' | 'mute' => {
    if (!beat || next - beat < 3) return 'active'
    if (!quiet(next - 3) || !quiet(next - 4) || !(quiet(next - 2) || quiet(next - 5)))
      return 'active'
    const low = [2, 3, 4, 5].filter((n) => peak[next - n] / max < 0.15).length
    if (low < 3) return 'active'
    if (beat > 8) {
      let strong = 0
      for (let i = beat - 9; i <= beat - 2; i++) if (peak[i] / max > 0.4) strong++
      if (strong > 5) return 'mute'
    }
    return 'remove'
  }
}
