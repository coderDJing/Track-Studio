import { average } from './openingCues'
import type { TrackFeatures } from './trackFeatures'

export function endingBeat(starts: number[], f: TrackFeatures) {
  const last = starts[starts.length - 1],
    snare = f.masks.snare
  const beats = Math.floor(snare.length / 4)
  const peak = f.energy.peaks.slice()
  let candidate = 0
  if (starts.length > 1) {
    let hit = -1
    for (let i = last - 1; i < beats; i++)
      if (snare[4 * i] || snare[4 * i + 1] || snare[4 * i + 2] || snare[4 * i + 3]) hit = i
    if (hit >= 0 && hit !== beats - 1 && hit > beats - 14) {
      const end = hit + 2
      peak[end - 1] ||= 0.003
      peak[end - 2] ||= 0.003
      if (peak[end - 1] / peak[end - 2] <= 0.8 && average(peak.slice(end - 5, end - 1)) >= 0.05)
        candidate = end
    }
  }
  const first = last + 9
  let end = peak.length
  for (let i = end - 1; i >= first - 1; i--)
    if (peak[i] > 0.0007) {
      end = i + 2
      break
    }
  const size = Math.max(0, end - first)
  const level = peak.slice(first - 1, first - 1 + size)
  const slope = Array<number>(size).fill(0),
    curve = slope.slice()
  for (let i = 1; i < size; i++) {
    level[i] ||= 0.003
    level[i - 1] ||= 0.003
    slope[i] = level[i] / level[i - 1]
    if (i >= 2) curve[i] = slope[i] / slope[i - 1]
  }
  for (let i = 1; i < size; i++) {
    const beat = first + i
    if (slope[i] >= 0.5 || (candidate && beat >= candidate)) continue
    const tail = slope.slice(i + 1).filter((_, j) => level[i + 1 + j] > 0.001)
    if (average(tail) > 0.86 || tail.some((v) => v > 1.1)) continue
    candidate = beat
    if (beat >= end - 3 || i < 2) continue
    const phase = (beat + 1 - f.clock.position) % 4
    if (phase === 2 && (slope[i - 1] > 1.3 || slope[i - 2] > 1.3)) candidate -= 2
    else if (phase === 3 && slope[i - 2] > 1.3 && slope.at(i - 3)! > 1.3) candidate -= 3
  }
  for (let i = 1; i < size; i++) {
    if (level[i] <= 0.2 || slope[i] <= 2) continue
    let j = i + 1
    while (j < size && level[j] >= 0.0007 && slope[j] <= 1) j++
    if (j === size || level[j] < 0.0007) {
      candidate = Math.min(candidate || Infinity, first + i)
      break
    }
  }
  for (let i = 1; i < size - 2; i++) {
    if (curve[i] <= 1.3 || curve[i + 1] >= 1.03 || curve[i + 2] >= 1.03) continue
    if (size <= i + 4) break
    let j = i + 3
    while (j < size && curve[j] <= 0.91) j++
    if (j === size) candidate = Math.min(candidate || Infinity, first + i)
  }
  const chosen = candidate || end
  return chosen < end && (chosen - f.clock.position + 1) % 4 === 0 ? chosen + 1 : chosen
}
