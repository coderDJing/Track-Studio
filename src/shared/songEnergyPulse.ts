import {
  SONG_GROOVE_WINDOW_BEATS,
  aggregateSongGrooveWindows,
  measureSongGroovePattern,
  type GrooveWindow,
  type RhythmBeat,
  type SongEnergyKickPowerEnvelope,
  type buildAlignedSongGrooveBeats
} from './songEnergyRhythm'
import { clampUnit } from './songEnergyTemporal'

// Compare low-band power within each beat. A sustained sub with busy hats can have
// high broadband flux but little low-band modulation. Keep real kick attacks intact.
export function measureLowPulseByBeat(
  envelope: SongEnergyKickPowerEnvelope,
  times: readonly number[]
) {
  const { lowCumulativePower: low, wideCumulativePower: wide, frameMs } = envelope
  const pulses = new Float32Array(times.length)
  const frameAt = (time: number) =>
    Math.max(0, Math.min(low.length - 1, Math.round((time * 1000) / frameMs)))
  for (let i = 0; i + 1 < times.length; i++) {
    const start = frameAt(times[i])
    const end = frameAt(times[i + 1])
    // Average over at least one full 35 Hz cycle to reject carrier ripples.
    const bins = Math.min(8, Math.floor((end - start) / Math.ceil(32 / frameMs)))
    if (bins < 2) continue
    let peak = 0
    let floor = Infinity
    let left = start
    for (let bin = 1; bin <= bins; bin++) {
      const right = start + Math.round(((end - start) * bin) / bins)
      const power = Math.max(0, (low[right] - low[left]) / (right - left))
      floor = Math.min(floor, power)
      peak = Math.max(peak, power)
      left = right
    }
    const share = (low[end] - low[start]) / Math.max(1e-10, wide[end] - wide[start])
    const contrastDb = 10 * Math.log10((peak + 1e-10) / (floor + 1e-10))
    pulses[i] = clampUnit((contrastDb - 2) / 7) * clampUnit(share / 0.12)
  }
  return pulses
}

type AlignedGroove = ReturnType<typeof buildAlignedSongGrooveBeats>
const BAR_BEATS = 4

// Retain the offbeat's continuous phase before quantization. A recurring swung
// accent can straddle two sixteenth-note slots even if the timing is stable.
export function measureOffbeatRecurrence(
  {
    beatTimes,
    onsets,
    onsetOffsetFrames
  }: Pick<AlignedGroove, 'beatTimes' | 'onsets' | 'onsetOffsetFrames'>,
  frameIntervalSec: number
) {
  const phases = new Float32Array(beatTimes.length).fill(-1)
  const recurrence = new Float32Array(beatTimes.length)
  for (let i = 0; i + 1 < beatTimes.length; i++) {
    const start = beatTimes[i]
    const step = beatTimes[i + 1] - start
    if (!(step > 0)) continue
    const first = Math.max(1, Math.ceil(start / frameIntervalSec + onsetOffsetFrames))
    const end = Math.min(
      onsets.length - 1,
      Math.ceil(beatTimes[i + 1] / frameIntervalSec + onsetOffsetFrames)
    )
    let peak = 0
    let sum = 0
    let phase = -1
    for (let frame = first; frame < end; frame++) {
      const value = onsets[frame]
      sum += value
      if (value <= peak || value <= onsets[frame - 1] || value < onsets[frame + 1]) continue
      const fraction = ((frame - onsetOffsetFrames) * frameIntervalSec - start) / step
      if (fraction < 0.18 || fraction > 0.82) continue
      phase = fraction
      peak = value
    }
    if (peak <= 0.015 || peak * (end - first) < 2 * sum) continue
    phases[i] = phase
    const previous = phases[i - BAR_BEATS]
    if (i < BAR_BEATS || previous < 0) continue
    const tolerance = Math.max(0.06, (2 * frameIntervalSec) / step)
    recurrence[i] = clampUnit(1 - (Math.abs(phase - previous) / tolerance) ** 2)
  }
  return recurrence
}

export function measureGrooveV4(
  aligned: AlignedGroove,
  pcenCells: readonly RhythmBeat[],
  frameIntervalSec: number
) {
  const { beatTimes, cells } = aligned
  const recurring = measureOffbeatRecurrence(aligned, frameIntervalSec)
  const windows: GrooveWindow[] = []
  const local = new Map<number, number>()
  // A one-bar hop makes the summary less sensitive to the first 16-beat boundary.
  for (let index = 0; index + SONG_GROOVE_WINDOW_BEATS < beatTimes.length; index += BAR_BEATS) {
    const end = index + SONG_GROOVE_WINDOW_BEATS
    const duration = beatTimes[end] - beatTimes[index]
    if (duration <= 0) continue
    const raw = measureSongGroovePattern(cells.slice(index, end))?.regularity ?? 0
    const pcen = measureSongGroovePattern(pcenCells.slice(index, end))?.regularity ?? raw
    let matches = 0
    for (let i = index + BAR_BEATS; i < end; i++) matches += recurring[i]
    const repeat = matches / (SONG_GROOVE_WINDOW_BEATS - BAR_BEATS)
    // Timing alone cannot establish a groove. Require independent multiband
    // repetition, and bound the extra credit to at most 8 points.
    const bonus = 0.08 * repeat * clampUnit(Math.min(raw, pcen) * 4)
    windows.push({ regularity: raw + (1 - raw) * bonus, duration })
    const strength = clampUnit(((raw + pcen) / 2) * 1.1)
    local.set(index, 100 * (strength + (1 - strength) * bonus))
  }
  return { score: aggregateSongGrooveWindows(windows), local, hop: BAR_BEATS }
}
