import { DEFAULT_SONG_ENERGY_FRAME_SECONDS } from './songEnergyBeatGrid'
import { normalizeSongEnergyScore } from './songEnergy'

export const SONG_GROOVE_WINDOW_BEATS = 16
export const DEFAULT_SONG_ENERGY_MEL_BAND_COUNT = 96
export const DEFAULT_KICK_ENVELOPE_FRAME_MS = 8

const SLOTS_PER_BEAT = 4
const BEATS_PER_BAR = 4
const FLUX_LAG = 2
const SUBDIVISION_RADIANS_PER_BEAT = SLOTS_PER_BEAT * 2 * Math.PI
const FULL_CORRECTION_CONCENTRATION = 0.25
const KICK_ONSET_RADIUS_FRAMES = 6
const KICK_ATTACK_FRAMES = 6
const KICK_QUIET_FRAMES = 4
const KICK_LOW_POWER_FLOOR = 1e-10
const KICK_CYCLE_SUBDIVISIONS = 8

export type RhythmBeat = readonly number[]

export type SongEnergyMelSpectrum = {
  frames: ArrayLike<number>
  frameCount: number
  melBandCount?: number
  frameIntervalSec?: number
}

export type SongEnergyKickPowerEnvelope = {
  frameMs: number
  lowCumulativePower: ArrayLike<number>
  wideCumulativePower: ArrayLike<number>
}

export type SongEnergyKickDrive = {
  score: number
  beats: { timeSeconds: number; score: number }[]
}

export type KickAttackWeight = (startFrame: number, endFrame: number) => number

export type KickScoreOptions = {
  offsets?: Int8Array
  attackWeight?: KickAttackWeight
  contrastReference?: 'before-onset'
}

const unitInterval = (value: number) => Math.max(0, Math.min(1, value))

const resolveMelBandLimits = (melBandCount: number) => {
  const lowEnd = Math.max(1, Math.round((5 * melBandCount) / DEFAULT_SONG_ENERGY_MEL_BAND_COUNT))
  const midEnd = Math.max(
    lowEnd + 1,
    Math.round((50 * melBandCount) / DEFAULT_SONG_ENERGY_MEL_BAND_COUNT)
  )
  return [0, lowEnd, Math.min(melBandCount - 1, midEnd), melBandCount] as const
}

export const buildGrooveFluxFromMel = (mel: SongEnergyMelSpectrum) => {
  const melBandCount = mel.melBandCount ?? DEFAULT_SONG_ENERGY_MEL_BAND_COUNT
  const limits = resolveMelBandLimits(melBandCount)
  const bandCount = limits.length - 1
  const bands = new Float64Array(mel.frameCount * bandCount)
  const onsets = new Float64Array(mel.frameCount)
  for (let frame = FLUX_LAG; frame < mel.frameCount; frame += 1) {
    const offset = frame * melBandCount
    const previous = (frame - FLUX_LAG) * melBandCount
    for (let band = 0; band < bandCount; band += 1) {
      const first = limits[band]
      const end = limits[band + 1]
      let flux = 0
      let left = Number(mel.frames[previous + first]) || 0
      let center = left
      for (let bin = first; bin < end; bin += 1) {
        const right = Number(mel.frames[previous + Math.min(bin + 1, end - 1)]) || 0
        const current = Number(mel.frames[offset + bin]) || 0
        flux += Math.max(0, current - Math.max(left, center, right))
        left = center
        center = right
      }
      const strength = flux / Math.max(1, end - first)
      bands[frame * bandCount + band] = strength
      onsets[frame] += strength
    }
  }
  return { bands, onsets }
}

export const estimateGrooveGridOffset = (
  onsets: ArrayLike<number>,
  beats: readonly number[],
  frameIntervalSec = DEFAULT_SONG_ENERGY_FRAME_SECONDS
): number => {
  if (beats.length < 3) return 0
  let beat = 0
  let real = 0
  let imaginary = 0
  let total = 0
  for (let frame = FLUX_LAG; frame + 1 < onsets.length; frame += 1) {
    const strength = Number(onsets[frame]) || 0
    if (strength <= (Number(onsets[frame - 1]) || 0) || strength < (Number(onsets[frame + 1]) || 0))
      continue
    const time = (frame - FLUX_LAG / 2) * frameIntervalSec
    if (time < beats[0]) continue
    while (beat + 1 < beats.length && time >= beats[beat + 1]) beat += 1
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

export const buildGrooveBeatsFromFlux = (
  { bands, onsets }: { bands: ArrayLike<number>; onsets: ArrayLike<number> },
  beatTimes: readonly number[],
  frameIntervalSec = DEFAULT_SONG_ENERGY_FRAME_SECONDS
): RhythmBeat[] => {
  const bandCount = 3
  const cellsPerBeat = bandCount * SLOTS_PER_BEAT
  const cells = beatTimes.map(() => Array<number>(cellsPerBeat).fill(0))
  let beat = 0
  for (let frame = FLUX_LAG; frame < onsets.length; frame += 1) {
    const time = (frame - FLUX_LAG / 2) * frameIntervalSec
    if (time < beatTimes[0]) continue
    while (beat + 1 < beatTimes.length && time >= beatTimes[beat + 1]) beat += 1
    if (beat + 1 >= beatTimes.length) break
    const interval = beatTimes[beat + 1] - beatTimes[beat]
    if (!(interval > 0)) continue
    const subdivision = Math.round(((time - beatTimes[beat]) / interval) * SLOTS_PER_BEAT)
    const targetBeat = beat + Math.floor(subdivision / SLOTS_PER_BEAT)
    const slot = subdivision % SLOTS_PER_BEAT
    for (let band = 0; band < bandCount; band += 1) {
      const cell = band * SLOTS_PER_BEAT + slot
      cells[targetBeat][cell] = Math.max(
        cells[targetBeat][cell],
        Number(bands[frame * bandCount + band]) || 0
      )
    }
  }

  const strengths = new Float64Array(cells.length * SLOTS_PER_BEAT)
  for (let band = 0; band < bandCount; band += 1) {
    const start = band * SLOTS_PER_BEAT
    let count = 0
    for (const row of cells) {
      for (let slot = start; slot < start + SLOTS_PER_BEAT; slot += 1) {
        if (row[slot] > 0.005) strengths[count++] = row[slot]
      }
    }
    const ordered = strengths.subarray(0, count).sort()
    const scale = ordered[Math.floor(count * 0.9)] ?? 0
    for (const row of cells) {
      for (let slot = start; slot < start + SLOTS_PER_BEAT; slot += 1) {
        row[slot] = scale > 0.005 ? unitInterval(row[slot] / scale) : 0
      }
    }
  }

  return cells
}

export const buildSongGrooveBeats = (
  mel: SongEnergyMelSpectrum,
  beatTimes: readonly number[]
): Map<number, RhythmBeat> => {
  if (beatTimes.length < 2) return new Map()
  const frameIntervalSec = mel.frameIntervalSec ?? DEFAULT_SONG_ENERGY_FRAME_SECONDS
  const cells = buildGrooveBeatsFromFlux(buildGrooveFluxFromMel(mel), beatTimes, frameIntervalSec)
  return new Map(beatTimes.map((time, index) => [time, cells[index]]))
}

export const buildAlignedSongGrooveBeats = (
  mel: SongEnergyMelSpectrum,
  sourceBeats: readonly number[]
) => {
  const frameIntervalSec = mel.frameIntervalSec ?? DEFAULT_SONG_ENERGY_FRAME_SECONDS
  const flux = buildGrooveFluxFromMel(mel)
  const offset = estimateGrooveGridOffset(flux.onsets, sourceBeats, frameIntervalSec)
  const beatTimes = offset === 0 ? sourceBeats : sourceBeats.map((time) => time + offset)
  return {
    beatTimes,
    cells: buildGrooveBeatsFromFlux(flux, beatTimes, frameIntervalSec),
    onsets: flux.onsets,
    onsetOffsetFrames: FLUX_LAG / 2
  }
}

const normalizedGrooveBar = (
  beats: readonly RhythmBeat[],
  firstBeat: number,
  firstSlot: number
) => {
  const values: number[] = []
  let sum = 0
  for (let i = firstBeat; i < firstBeat + BEATS_PER_BAR; i += 1) {
    for (let slot = firstSlot; slot < firstSlot + SLOTS_PER_BEAT; slot += 1) {
      const value = beats[i][slot]
      values.push(value)
      sum += value
    }
  }
  const mean = sum / values.length
  let power = 0
  for (let i = 0; i < values.length; i += 1) {
    values[i] -= mean
    power += values[i] ** 2
  }
  if (power / values.length < 0.12 ** 2) return values.fill(0)
  const norm = Math.sqrt(power)
  for (let i = 0; i < values.length; i += 1) values[i] /= norm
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
  const cellsPerBeat = 3 * SLOTS_PER_BEAT
  if (
    beats.length !== SONG_GROOVE_WINDOW_BEATS ||
    beats.some(
      (beat) => beat.length !== cellsPerBeat || beat.some((value) => !Number.isFinite(value))
    )
  ) {
    return null
  }
  const bandScores = [0, 1, 2].map((band) => bandRepetition(beats, band))
  const [low, mid, high] = bandScores.map((score) => unitInterval((score - 0.5) / 0.5))
  const corroboration = [low, mid, high].sort((a, b) => a - b)[1]
  return { bandScores, regularity: (0.3 * low + 0.45 * mid + 0.25 * high) * corroboration }
}

export type GrooveWindow = { regularity: number; duration: number }

export const aggregateSongGrooveWindows = (
  windows: readonly GrooveWindow[]
): number | undefined => {
  if (!windows.length) return undefined
  const duration = windows.reduce((total, window) => total + window.duration, 0)
  const lower = duration * 0.25
  const upper = duration * 0.75
  let elapsed = 0
  let weightedSum = 0
  for (const window of [...windows].sort((a, b) => a.regularity - b.regularity)) {
    const end = elapsed + window.duration
    const inside = Math.max(0, Math.min(end, upper) - Math.max(elapsed, lower))
    weightedSum += inside * window.regularity
    if (end >= upper) break
    elapsed = end
  }
  return normalizeSongEnergyScore((weightedSum * 200) / duration)
}

export const summarizeAlignedSongGroove = ({
  beatTimes,
  cells
}: {
  beatTimes: readonly number[]
  cells: readonly RhythmBeat[]
}) => {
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

export const summarizeSongGroove = (
  mel: SongEnergyMelSpectrum,
  sourceBeats: readonly number[]
): number | undefined => {
  if (sourceBeats.length <= SONG_GROOVE_WINDOW_BEATS) return undefined
  return summarizeAlignedSongGroove(buildAlignedSongGrooveBeats(mel, sourceBeats))
}

export function buildGroovePcenSpectrum(mel: SongEnergyMelSpectrum): SongEnergyMelSpectrum & {
  frames: Float32Array
} {
  const melBandCount = mel.melBandCount ?? DEFAULT_SONG_ENERGY_MEL_BAND_COUNT
  const frameIntervalSec = mel.frameIntervalSec ?? DEFAULT_SONG_ENERGY_FRAME_SECONDS
  if (mel.frames.length !== mel.frameCount * melBandCount) {
    throw new Error('Invalid log-mel power')
  }
  for (let i = 0; i < mel.frames.length; i += 1) {
    const value = Number(mel.frames[i])
    if (!Number.isFinite(value) || value < 0) throw new Error('Invalid log-mel power')
  }
  const pcen = new Float32Array(mel.frames.length)
  const smooth = new Float64Array(melBandCount).fill(1)
  const timeFrames = 0.4 / frameIntervalSec
  const b = 2 / (Math.sqrt(1 + 4 * timeFrames ** 2) + 1)
  for (let i = 0; i < mel.frames.length; i += 1) {
    const power = Math.expm1(Number(mel.frames[i]) * Math.LN10)
    const magnitude = (Math.sqrt(power) * 2 ** 31) / 100
    const bin = i % melBandCount
    smooth[bin] += b * (magnitude - smooth[bin])
    pcen[i] = Math.sqrt(2 + magnitude / (smooth[bin] + 1e-6) ** 0.98) - Math.SQRT2
  }
  return {
    frames: pcen,
    frameCount: mel.frameCount,
    melBandCount,
    frameIntervalSec
  }
}

const meanEnvelopePower = (curve: ArrayLike<number>, start: number, end: number) =>
  Math.max(0, ((Number(curve[end]) || 0) - (Number(curve[start]) || 0)) / Math.max(1, end - start))

const resolveKickBeatWindows = (beat: number, end: number, frameCount: number) => {
  const firstOnset = beat - KICK_ONSET_RADIUS_FRAMES
  const middleStart = beat + Math.round((end - beat) * 0.4)
  const middleEnd = beat + Math.round((end - beat) * 0.8)
  const lastOnset = Math.min(beat + KICK_ONSET_RADIUS_FRAMES, middleStart - KICK_ATTACK_FRAMES)
  if (
    !Number.isFinite(beat) ||
    !Number.isFinite(end) ||
    firstOnset < KICK_QUIET_FRAMES ||
    end > frameCount ||
    lastOnset < firstOnset ||
    middleEnd <= middleStart
  ) {
    return null
  }
  return { firstOnset, lastOnset, middleStart, middleEnd }
}

export const scoreKickDriveFromEnvelope = (
  beatTimesSeconds: readonly number[],
  envelope: SongEnergyKickPowerEnvelope,
  options: KickScoreOptions = {}
): SongEnergyKickDrive | null => {
  const frameMs = envelope.frameMs || DEFAULT_KICK_ENVELOPE_FRAME_MS
  const low = envelope.lowCumulativePower
  const wide = envelope.wideCumulativePower
  const frameCount = low.length - 1
  if (frameCount <= 0 || beatTimesSeconds.length < 2) return null
  const typicalLowPower = (Number(low[frameCount]) || 0) / frameCount
  const beatFrames = beatTimesSeconds.map((seconds) => Math.round((seconds * 1000) / frameMs))
  const beats: SongEnergyKickDrive['beats'] = []

  for (let index = 0; index + 1 < beatTimesSeconds.length; index += 1) {
    const timeSeconds = beatTimesSeconds[index]
    const beat = beatFrames[index]
    const end = beatFrames[index + 1]
    const originalWindows = resolveKickBeatWindows(beat, end, frameCount)
    if (!originalWindows) continue
    const offset = options.offsets?.[index] ?? 0
    const { firstOnset, lastOnset, middleStart, middleEnd } =
      (offset ? resolveKickBeatWindows(beat + offset, end + offset, frameCount) : null) ??
      originalWindows
    const between =
      options.contrastReference === 'before-onset'
        ? 0
        : meanEnvelopePower(low, middleStart, middleEnd)
    let score = 0
    for (let onset = firstOnset; onset <= lastOnset; onset += 1) {
      const attackEnd = onset + KICK_ATTACK_FRAMES
      const attack = meanEnvelopePower(low, onset, attackEnd)
      const before = meanEnvelopePower(low, onset - KICK_QUIET_FRAMES, onset)
      const contrastDb =
        10 *
        Math.log10(
          (attack + KICK_LOW_POWER_FLOOR) / (Math.max(before, between) + KICK_LOW_POWER_FLOOR)
        )
      const onsetStrength = unitInterval((contrastDb - 3) / 9)
      const lowBandShare =
        attack / Math.max(KICK_LOW_POWER_FLOOR, meanEnvelopePower(wide, onset, attackEnd))
      const lowBandPresence = unitInterval(lowBandShare / 0.2)
      const level = unitInterval(attack / Math.max(KICK_LOW_POWER_FLOOR, typicalLowPower))
      const weight = options.attackWeight?.(onset, attackEnd) ?? 1
      score = Math.max(score, 100 * onsetStrength * lowBandPresence * level * weight)
    }
    beats.push({ timeSeconds, score })
  }
  if (beats.length === 0) return null
  const score = beats.reduce((sum, beat) => sum + beat.score, 0) / beats.length
  return { score, beats }
}

function cycleAgreement(envelope: Float64Array, begin: number, period: number) {
  const width = period * KICK_CYCLE_SUBDIVISIONS
  const first = begin * KICK_CYCLE_SUBDIVISIONS
  if (first < 0 || first + 2 * width > envelope.length) return 0
  let sumA = 0
  let sumB = 0
  let squaresA = 0
  let squaresB = 0
  let product = 0
  for (let i = first; i < first + width; i += 1) {
    const a = envelope[i]
    const b = envelope[i + width]
    sumA += a
    sumB += b
    squaresA += a * a
    squaresB += b * b
    product += a * b
  }
  const norm = Math.sqrt(
    Math.max(0, squaresA - (sumA * sumA) / width) * Math.max(0, squaresB - (sumB * sumB) / width)
  )
  if (norm <= 1e-12) return 0
  return Math.max(0, Math.min(1, 2 * ((product - (sumA * sumB) / width) / norm) - 1))
}

export const getSteadyOffbeatWeight = (beats: readonly { score: number; offbeat?: number }[]) => {
  const windowSize = 16
  if (beats.length < windowSize) return 0.5
  const strengths = beats
    .flatMap(({ score, offbeat }) => [score, offbeat ?? score])
    .sort((a, b) => a - b)
  const position = 0.85 * (strengths.length - 1)
  const lo = Math.floor(position)
  const p85 = strengths[lo] + (position - lo) * (strengths[Math.ceil(position)] - strengths[lo])
  const threshold = Math.max(1, p85 / 4)
  const histogram = new Uint32Array(windowSize + 1)
  const recent = new Uint8Array(windowSize)
  let hits = 0
  for (let i = 0; i < beats.length; i += 1) {
    const { score, offbeat } = beats[i]
    const slot = i % windowSize
    hits -= recent[slot]
    recent[slot] = Number(score >= threshold && score > (offbeat ?? score))
    hits += recent[slot]
    if (i + 1 >= windowSize) histogram[hits] += 1
  }
  let rank = Math.ceil(0.8 * (beats.length - windowSize + 1))
  let typicalHits = 0
  while (rank > histogram[typicalHits]) {
    rank -= histogram[typicalHits]
    typicalHits += 1
  }
  return 0.5 * Math.max(0, Math.min(1, (12 - typicalHits) / 6))
}

export function prepareConditionalKickPatternFromEnvelope(
  envelope: SongEnergyKickPowerEnvelope,
  times: readonly number[]
) {
  const baseline = scoreKickDriveFromEnvelope(times, envelope)
  if (!baseline) return null
  const midpoints = times.map((t, i) =>
    i + 1 < times.length ? (t + times[i + 1]) / 2 : t + (t - times[i - 1]) / 2
  )
  const halfGrid = scoreKickDriveFromEnvelope(midpoints, envelope)
  const halfByTime = new Map(halfGrid?.beats.map((b) => [b.timeSeconds, b.score]))
  const indices = new Map(times.map((t, i) => [t, i]))
  const half = new Float64Array(times.length)
  const beats = baseline.beats.map((b) => {
    const i = indices.get(b.timeSeconds)!
    const offbeat = halfByTime.get(midpoints[i])
    half[i] = offbeat ?? 0
    return { ...b, offbeat }
  })
  const offbeatWeight = getSteadyOffbeatWeight(beats)
  const base = { baseline, offbeatWeight, half, indices }
  if (!offbeatWeight) return { ...base, relaxed: baseline, repeatedSupport: null }

  const before = scoreKickDriveFromEnvelope(times, envelope, {
    contrastReference: 'before-onset'
  })!
  const recovery = new Float64Array(times.length)
  baseline.beats.forEach((b, j) => {
    recovery[indices.get(b.timeSeconds)!] = Math.max(0, before.beats[j].score - b.score)
  })
  const lowPower = envelope.lowCumulativePower
  const frameMs = envelope.frameMs || DEFAULT_KICK_ENVELOPE_FRAME_MS
  const subEnvelope = new Float64Array((times.length - 1) * KICK_CYCLE_SUBDIVISIONS)
  const toFrame = (seconds: number) =>
    Math.max(0, Math.min(lowPower.length - 1, Math.round((seconds * 1000) / frameMs)))
  for (let i = 0; i + 1 < times.length; i += 1) {
    const step = (times[i + 1] - times[i]) / KICK_CYCLE_SUBDIVISIONS
    for (let part = 0; part < KICK_CYCLE_SUBDIVISIONS; part += 1) {
      const start = toFrame(times[i] + part * step)
      const end = toFrame(times[i] + (part + 1) * step)
      if (end > start) {
        subEnvelope[i * KICK_CYCLE_SUBDIVISIONS + part] = Math.sqrt(
          meanEnvelopePower(lowPower, start, end)
        )
      }
    }
  }

  const repeatedSupport = (scores: Float64Array, i: number) => {
    let support = 0
    for (const lag of [2, 4]) {
      if (i < lag || i + lag >= times.length - 1) continue
      const agreement = cycleAgreement(subEnvelope, i - lag, lag)
      support = Math.max(support, agreement * Math.min(scores[i - lag], scores[i], scores[i + lag]))
    }
    return support
  }
  const relaxedBeats = baseline.beats.map(({ timeSeconds, score }) => ({
    timeSeconds,
    score: score + 2 * offbeatWeight * repeatedSupport(recovery, indices.get(timeSeconds)!)
  }))
  const relaxed: SongEnergyKickDrive = {
    beats: relaxedBeats,
    score: relaxedBeats.reduce((sum, beat) => sum + beat.score, 0) / relaxedBeats.length
  }
  return { ...base, relaxed, repeatedSupport }
}

export function scoreWeakKickGrooveFromPattern(
  pattern: NonNullable<ReturnType<typeof prepareConditionalKickPatternFromEnvelope>>,
  mel: SongEnergyMelSpectrum,
  alignedTimes: readonly number[],
  cells: readonly RhythmBeat[],
  includePcen = true,
  precomputedPcenCells?: readonly RhythmBeat[],
  lowPulseByBeat?: Float32Array
): SongEnergyKickDrive {
  const baseline = pattern.relaxed
  if (pattern.offbeatWeight < 0.5) return baseline
  const windows = new Map<number, { indices: number[]; sum: number }>()
  baseline.beats.forEach(({ timeSeconds, score }, i) => {
    const gridIndex = pattern.indices.get(timeSeconds)!
    const start = gridIndex - (gridIndex % SONG_GROOVE_WINDOW_BEATS)
    const window = windows.get(start) ?? { indices: [], sum: 0 }
    window.indices.push(i)
    window.sum += score
    windows.set(start, window)
  })
  const combined = baseline.beats.slice()
  let normalized: readonly RhythmBeat[] | undefined = precomputedPcenCells
  for (const [start, window] of windows) {
    if (window.indices.length !== SONG_GROOVE_WINDOW_BEATS) continue
    const headroom = 1 - window.sum / (SONG_GROOVE_WINDOW_BEATS * 50)
    if (headroom <= 0) continue
    const end = start + SONG_GROOVE_WINDOW_BEATS
    const repetition = measureSongGroovePattern(cells.slice(start, end))!.regularity
    let combinedRepetition = repetition
    if (includePcen) {
      normalized ??= Array.from(
        buildSongGrooveBeats(buildGroovePcenSpectrum(mel), alignedTimes).values()
      )
      const pcen = measureSongGroovePattern(normalized.slice(start, end))!.regularity
      combinedRepetition = (repetition + pcen) / 2
    }
    for (const i of window.indices) {
      const { timeSeconds, score } = baseline.beats[i]
      const budget = 12 * headroom * (1 - score / 100)
      const pulse = lowPulseByBeat?.[pattern.indices.get(timeSeconds)!] ?? 1
      combined[i] = { timeSeconds, score: score + budget * combinedRepetition * pulse }
    }
  }
  return {
    beats: combined,
    score: combined.reduce((sum, beat) => sum + beat.score, 0) / combined.length
  }
}
