import { SONG_ENERGY_MODEL_SAMPLE_RATE } from './songEnergyMel'

const SAMPLE_RATE = SONG_ENERGY_MODEL_SAMPLE_RATE
export const KICK_FRAME_MS = 8
export const KICK_FRAME_SAMPLES = (SAMPLE_RATE * KICK_FRAME_MS) / 1000
const ONSET_RADIUS_FRAMES = 6
const ATTACK_FRAMES = 6
const QUIET_FRAMES = 4
const LOW_POWER_FLOOR = 1e-10

const unitInterval = (value: number) => Math.max(0, Math.min(1, value))

const butterworthCoefficients = (kind: 'highpass' | 'lowpass', cutoff: number) => {
  const angle = (2 * Math.PI * cutoff) / SAMPLE_RATE
  const cosine = Math.cos(angle)
  const alpha = Math.sin(angle) / Math.SQRT2
  const a0 = 1 + alpha
  const b0 = (kind === 'highpass' ? 1 + cosine : 1 - cosine) / (2 * a0)
  const b1 = (kind === 'highpass' ? -2 : 2) * b0
  const a1 = (-2 * cosine) / a0
  const a2 = (1 - alpha) / a0
  return { b0, b1, a1, a2 }
}

const highpass = butterworthCoefficients('highpass', 35)
const lowpass = butterworthCoefficients('lowpass', 150)

const buildPowerCurves = (samples: Float32Array) => {
  let highState1 = 0
  let highState2 = 0
  let lowState1 = 0
  let lowState2 = 0
  const frameCount = Math.floor(samples.length / KICK_FRAME_SAMPLES)
  const low = new Float64Array(frameCount + 1)
  const wide = new Float64Array(frameCount + 1)
  for (let frame = 0; frame < frameCount; frame += 1) {
    const end = (frame + 1) * KICK_FRAME_SAMPLES
    let lowPower = 0
    let widePower = 0
    for (let index = frame * KICK_FRAME_SAMPLES; index < end; index += 1) {
      const sample = Number.isFinite(samples[index]) ? samples[index] : 0
      const high = highpass.b0 * sample + highState1
      highState1 = highpass.b1 * sample - highpass.a1 * high + highState2
      highState2 = highpass.b0 * sample - highpass.a2 * high
      const filtered = lowpass.b0 * high + lowState1
      lowState1 = lowpass.b1 * high - lowpass.a1 * filtered + lowState2
      lowState2 = lowpass.b0 * high - lowpass.a2 * filtered
      lowPower += filtered * filtered
      widePower += sample * sample
    }
    low[frame + 1] = low[frame] + lowPower / KICK_FRAME_SAMPLES
    wide[frame + 1] = wide[frame] + widePower / KICK_FRAME_SAMPLES
  }
  return { low, wide }
}

const meanPower = (curve: Float64Array, start: number, end: number) =>
  Math.max(0, (curve[end] - curve[start]) / (end - start))

export type SongEnergyKickDrive = {
  score: number
  beats: { timeSeconds: number; score: number }[]
}

const toFrame = (seconds: number) => Math.round((seconds * 1000) / KICK_FRAME_MS)
type KickAttackWeight = (startFrame: number, endFrame: number) => number
type KickScoreOptions = {
  offsets?: Int8Array
  attackWeight?: KickAttackWeight
  contrastReference?: 'before-onset'
}

const resolveBeatWindows = (beat: number, end: number, frameCount: number) => {
  const firstOnset = beat - ONSET_RADIUS_FRAMES
  const middleStart = beat + Math.round((end - beat) * 0.4)
  const middleEnd = beat + Math.round((end - beat) * 0.8)
  const lastOnset = Math.min(beat + ONSET_RADIUS_FRAMES, middleStart - ATTACK_FRAMES)
  if (
    !Number.isFinite(beat) ||
    !Number.isFinite(end) ||
    firstOnset < QUIET_FRAMES ||
    end > frameCount ||
    lastOnset < firstOnset ||
    middleEnd <= middleStart
  ) {
    return null
  }
  return { firstOnset, lastOnset, middleStart, middleEnd }
}

const scoreKickDrive = (
  beatTimesSeconds: readonly number[],
  beatFrames: readonly number[],
  { low, wide }: ReturnType<typeof buildPowerCurves>,
  { offsets, attackWeight, contrastReference }: KickScoreOptions = {}
): SongEnergyKickDrive | null => {
  const frameCount = low.length - 1
  if (frameCount === 0) return null
  const typicalLowPower = low[frameCount] / frameCount
  const beats: SongEnergyKickDrive['beats'] = []

  for (let index = 0; index + 1 < beatTimesSeconds.length; index += 1) {
    const timeSeconds = beatTimesSeconds[index]
    const beat = beatFrames[index]
    const end = beatFrames[index + 1]
    const originalWindows = resolveBeatWindows(beat, end, frameCount)
    if (!originalWindows) continue
    const offset = offsets?.[index] ?? 0
    const { firstOnset, lastOnset, middleStart, middleEnd } =
      (offset ? resolveBeatWindows(beat + offset, end + offset, frameCount) : null) ??
      originalWindows
    const between =
      contrastReference === 'before-onset' ? 0 : meanPower(low, middleStart, middleEnd)
    let score = 0
    for (let onset = firstOnset; onset <= lastOnset; onset += 1) {
      const attackEnd = onset + ATTACK_FRAMES
      const attack = meanPower(low, onset, attackEnd)
      const before = meanPower(low, onset - QUIET_FRAMES, onset)
      // Require a rise at the onset and a contrast with the middle of the beat.
      const contrastDb =
        10 * Math.log10((attack + LOW_POWER_FLOOR) / (Math.max(before, between) + LOW_POWER_FLOOR))
      const onsetStrength = unitInterval((contrastDb - 3) / 9)
      const lowBandShare = attack / Math.max(LOW_POWER_FLOOR, meanPower(wide, onset, attackEnd))
      const lowBandPresence = unitInterval(lowBandShare / 0.2)
      const level = unitInterval(attack / Math.max(LOW_POWER_FLOOR, typicalLowPower))
      const weight = attackWeight?.(onset, attackEnd) ?? 1
      score = Math.max(score, 100 * onsetStrength * lowBandPresence * level * weight)
    }
    beats.push({ timeSeconds, score })
  }

  if (beats.length === 0) return null
  // Averaging all eligible beats gives intermittent impacts less weight than a steady kick.
  const score = beats.reduce((sum, beat) => sum + beat.score, 0) / beats.length
  return { score, beats }
}

export const analyzeSongEnergyKickDrive = (
  samples: Float32Array,
  beatTimesSeconds: readonly number[]
) => {
  if (beatTimesSeconds.length < 2) return null
  return scoreKickDrive(beatTimesSeconds, beatTimesSeconds.map(toFrame), buildPowerCurves(samples))
}

export const prepareSongEnergyKickDrive = (
  samples: Float32Array,
  beatTimesSeconds: readonly number[]
) => {
  if (beatTimesSeconds.length < 2) return null
  const power = buildPowerCurves(samples)
  const beatFrames = beatTimesSeconds.map(toFrame)
  return {
    beatFrames,
    lowPower: power.low,
    widePower: power.wide,
    score: (options?: KickScoreOptions) =>
      scoreKickDrive(beatTimesSeconds, beatFrames, power, options),
    scoreOnGrid: (times: readonly number[]) => scoreKickDrive(times, times.map(toFrame), power)
  }
}
