import {
  type buildSongEnergyMelFrames,
  FRAME_HOP_SIZE,
  MEL_BAND_COUNT,
  SONG_ENERGY_MODEL_SAMPLE_RATE
} from './songEnergyMel'
import { normalizeSongEnergyScore } from '../../shared/songEnergy'

export const SONG_GROOVE_WINDOW_BEATS = 16

const SLOTS_PER_BEAT = 4
const BEATS_PER_BAR = 4
// For the model's 16 kHz Slaney mel grid, the splits correspond to about 180 Hz and 1.8 kHz.
const MEL_BAND_LIMITS = [0, 5, 50, MEL_BAND_COUNT] as const
const BAND_COUNT = MEL_BAND_LIMITS.length - 1
const CELLS_PER_BEAT = BAND_COUNT * SLOTS_PER_BEAT
const FLUX_LAG = 2
const FRAME_SECONDS = FRAME_HOP_SIZE / SONG_ENERGY_MODEL_SAMPLE_RATE
const SUBDIVISION_RADIANS_PER_BEAT = SLOTS_PER_BEAT * 2 * Math.PI
const FULL_CORRECTION_CONCENTRATION = 0.25

export type RhythmBeat = readonly number[]

const unitInterval = (value: number) => Math.max(0, Math.min(1, value))

const buildGrooveFlux = ({ frames, frameCount }: ReturnType<typeof buildSongEnergyMelFrames>) => {
  const bands = new Float64Array(frameCount * BAND_COUNT)
  const onsets = new Float64Array(frameCount)
  for (let frame = FLUX_LAG; frame < frameCount; frame += 1) {
    const offset = frame * MEL_BAND_COUNT
    const previous = (frame - FLUX_LAG) * MEL_BAND_COUNT
    for (let band = 0; band < BAND_COUNT; band += 1) {
      const first = MEL_BAND_LIMITS[band]
      const end = MEL_BAND_LIMITS[band + 1]
      let flux = 0
      let left = frames[previous + first]
      let center = left
      for (let bin = first; bin < end; bin += 1) {
        const right = frames[previous + Math.min(bin + 1, end - 1)]
        flux += Math.max(0, frames[offset + bin] - Math.max(left, center, right))
        left = center
        center = right
      }
      const strength = flux / (end - first)
      bands[frame * BAND_COUNT + band] = strength
      onsets[frame] += strength
    }
  }
  return { bands, onsets }
}

// The argument of the weighted circular mean is the common offset modulo one sixteenth note.
// Its magnitude measures how consistently the attacks support that offset.
export const estimateGrooveGridOffset = (
  onsets: Float64Array,
  beats: readonly number[]
): number => {
  if (beats.length < 3) return 0
  let beat = 0
  let real = 0
  let imaginary = 0
  let total = 0
  for (let frame = FLUX_LAG; frame + 1 < onsets.length; frame++) {
    const strength = onsets[frame]
    if (strength <= onsets[frame - 1] || strength < onsets[frame + 1]) continue
    const time = (frame - FLUX_LAG / 2) * FRAME_SECONDS
    if (time < beats[0]) continue
    while (beat + 1 < beats.length && time >= beats[beat + 1]) beat++
    if (beat + 1 === beats.length) break
    const phase =
      ((time - beats[beat]) / (beats[beat + 1] - beats[beat])) * SUBDIVISION_RADIANS_PER_BEAT
    real += strength * Math.cos(phase)
    imaginary += strength * Math.sin(phase)
    total += strength
  }
  if (!total) return 0
  const intervals = beats
    .slice(1)
    .map((time, index) => time - beats[index])
    .sort((a, b) => a - b)
  const beatSeconds = intervals[Math.floor(intervals.length / 2)]
  const concentration = Math.hypot(real, imaginary) / total
  return (
    ((beatSeconds * Math.atan2(imaginary, real)) / SUBDIVISION_RADIANS_PER_BEAT) *
    Math.min(1, concentration / FULL_CORRECTION_CONCENTRATION)
  )
}

const buildGrooveBeatsFromFlux = (
  { bands, onsets }: ReturnType<typeof buildGrooveFlux>,
  beatTimes: readonly number[]
): RhythmBeat[] => {
  const cells = beatTimes.map(() => Array<number>(CELLS_PER_BEAT).fill(0))
  let beat = 0
  for (let frame = FLUX_LAG; frame < onsets.length; frame++) {
    const time = (frame - FLUX_LAG / 2) * FRAME_SECONDS
    if (time < beatTimes[0]) continue
    while (beat + 1 < beatTimes.length && time >= beatTimes[beat + 1]) beat++
    if (beat + 1 >= beatTimes.length) break
    const interval = beatTimes[beat + 1] - beatTimes[beat]
    if (!(interval > 0)) continue
    const subdivision = Math.round(((time - beatTimes[beat]) / interval) * SLOTS_PER_BEAT)
    const targetBeat = beat + Math.floor(subdivision / SLOTS_PER_BEAT)
    const slot = subdivision % SLOTS_PER_BEAT
    for (let band = 0; band < BAND_COUNT; band++) {
      const cell = band * SLOTS_PER_BEAT + slot
      cells[targetBeat][cell] = Math.max(cells[targetBeat][cell], bands[frame * BAND_COUNT + band])
    }
  }

  const strengths = new Float64Array(cells.length * SLOTS_PER_BEAT)
  for (let band = 0; band < BAND_COUNT; band += 1) {
    const start = band * SLOTS_PER_BEAT
    let count = 0
    for (const beat of cells) {
      for (let slot = start; slot < start + SLOTS_PER_BEAT; slot++) {
        if (beat[slot] > 0.005) strengths[count++] = beat[slot]
      }
    }
    const ordered = strengths.subarray(0, count).sort()
    const scale = ordered[Math.floor(count * 0.9)] ?? 0
    for (const beat of cells) {
      for (let slot = start; slot < start + SLOTS_PER_BEAT; slot += 1) {
        beat[slot] = scale > 0.005 ? unitInterval(beat[slot] / scale) : 0
      }
    }
  }

  return cells
}

// Historical benchmarks use the original, unshifted grid for comparison.
export const buildSongGrooveBeats = (
  mel: ReturnType<typeof buildSongEnergyMelFrames>,
  beatTimes: readonly number[]
): Map<number, RhythmBeat> => {
  if (beatTimes.length < 2) return new Map()
  const cells = buildGrooveBeatsFromFlux(buildGrooveFlux(mel), beatTimes)
  return new Map(beatTimes.map((time, index) => [time, cells[index]]))
}

export const buildAlignedSongGrooveBeats = (
  mel: ReturnType<typeof buildSongEnergyMelFrames>,
  sourceBeats: readonly number[]
) => {
  const flux = buildGrooveFlux(mel)
  const offset = estimateGrooveGridOffset(flux.onsets, sourceBeats)
  const beatTimes = offset === 0 ? sourceBeats : sourceBeats.map((time) => time + offset)
  return { beatTimes, cells: buildGrooveBeatsFromFlux(flux, beatTimes) }
}

const normalizedGrooveBar = (
  beats: readonly RhythmBeat[],
  firstBeat: number,
  firstSlot: number
) => {
  const values: number[] = []
  let sum = 0
  for (let i = firstBeat; i < firstBeat + BEATS_PER_BAR; i++) {
    for (let slot = firstSlot; slot < firstSlot + SLOTS_PER_BEAT; slot++) {
      const value = beats[i][slot]
      values.push(value)
      sum += value
    }
  }
  const mean = sum / values.length
  let power = 0
  for (let i = 0; i < values.length; i++) {
    values[i] -= mean
    power += values[i] ** 2
  }
  if (power / values.length < 0.12 ** 2) return values.fill(0)
  const norm = Math.sqrt(power)
  for (let i = 0; i < values.length; i++) values[i] /= norm
  return values
}

const bandRepetition = (beats: readonly RhythmBeat[], band: number) => {
  const start = band * SLOTS_PER_BEAT
  const bars: number[][] = []
  for (let offset = 0; offset < beats.length; offset += BEATS_PER_BAR) {
    bars.push(normalizedGrooveBar(beats, offset, start))
  }
  const similarity = (left: number, right: number) =>
    unitInterval(bars[left].reduce((sum, value, index) => sum + value * bars[right][index], 0))
  const adjacent = [similarity(0, 1), similarity(1, 2), similarity(2, 3)].sort((a, b) => a - b)
  const alternating = Math.min(similarity(0, 2), similarity(1, 3))
  return Math.max(adjacent[1], alternating)
}

export const measureSongGroovePattern = (beats: readonly RhythmBeat[]) => {
  if (
    beats.length !== SONG_GROOVE_WINDOW_BEATS ||
    beats.some(
      (beat) => beat.length !== CELLS_PER_BEAT || beat.some((value) => !Number.isFinite(value))
    )
  ) {
    return null
  }
  const bandScores = [0, 1, 2].map((band) => bandRepetition(beats, band))
  const [low, mid, high] = bandScores.map((score) => unitInterval((score - 0.5) / 0.5))
  const corroboration = [low, mid, high].sort((a, b) => a - b)[1]
  return { bandScores, regularity: (0.3 * low + 0.45 * mid + 0.25 * high) * corroboration }
}

type GrooveWindow = { regularity: number; duration: number }

export const aggregateSongGrooveWindows = (
  windows: readonly GrooveWindow[]
): number | undefined => {
  if (!windows.length) return undefined
  const duration = windows.reduce((total, window) => total + window.duration, 0)
  const lower = duration * 0.25
  const upper = duration * 0.75
  let elapsed = 0
  let weightedSum = 0
  // A window can straddle either quartile. Count only its time inside the middle half.
  for (const window of [...windows].sort((a, b) => a.regularity - b.regularity)) {
    const end = elapsed + window.duration
    const inside = Math.max(0, Math.min(end, upper) - Math.max(elapsed, lower))
    weightedSum += inside * window.regularity
    if (end >= upper) break
    elapsed = end
  }
  return normalizeSongEnergyScore((weightedSum * 200) / duration)
}

export const summarizeSongGroove = (
  mel: ReturnType<typeof buildSongEnergyMelFrames>,
  sourceBeats: readonly number[]
): number | undefined => {
  if (sourceBeats.length <= SONG_GROOVE_WINDOW_BEATS) return undefined
  return summarizeAlignedSongGroove(buildAlignedSongGrooveBeats(mel, sourceBeats))
}

export const summarizeAlignedSongGroove = ({
  beatTimes,
  cells
}: ReturnType<typeof buildAlignedSongGrooveBeats>) => {
  const windows: GrooveWindow[] = []
  for (
    let index = 0;
    index + SONG_GROOVE_WINDOW_BEATS < beatTimes.length;
    index += SONG_GROOVE_WINDOW_BEATS
  ) {
    const end = index + SONG_GROOVE_WINDOW_BEATS
    const pattern = measureSongGroovePattern(cells.slice(index, end))
    const duration = beatTimes[end] - beatTimes[index]
    if (pattern && duration > 0) windows.push({ regularity: pattern.regularity, duration })
  }
  return aggregateSongGrooveWindows(windows)
}
