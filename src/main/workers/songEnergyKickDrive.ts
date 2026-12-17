import {
  DEFAULT_KICK_ENVELOPE_FRAME_MS,
  scoreKickDriveFromEnvelope,
  type KickScoreOptions,
  type SongEnergyKickDrive,
  type SongEnergyKickPowerEnvelope
} from '../../shared/songEnergyRhythm'
import { SONG_ENERGY_MODEL_SAMPLE_RATE } from './songEnergyMel'

export type { SongEnergyKickDrive }

export const KICK_FRAME_MS = DEFAULT_KICK_ENVELOPE_FRAME_MS
export const KICK_FRAME_SAMPLES = (SONG_ENERGY_MODEL_SAMPLE_RATE * KICK_FRAME_MS) / 1000

const butterworthCoefficients = (
  kind: 'highpass' | 'lowpass',
  cutoff: number,
  sampleRate: number
) => {
  const angle = (2 * Math.PI * cutoff) / sampleRate
  const cosine = Math.cos(angle)
  const alpha = Math.sin(angle) / Math.SQRT2
  const a0 = 1 + alpha
  const b0 = (kind === 'highpass' ? 1 + cosine : 1 - cosine) / (2 * a0)
  const b1 = (kind === 'highpass' ? -2 : 2) * b0
  const a1 = (-2 * cosine) / a0
  const a2 = (1 - alpha) / a0
  return { b0, b1, a1, a2 }
}

export const buildKickPowerEnvelope = (
  samples: Float32Array,
  sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
): SongEnergyKickPowerEnvelope => {
  const frameSamples = Math.max(1, Math.round((sampleRate * KICK_FRAME_MS) / 1000))
  const highpass = butterworthCoefficients('highpass', 35, sampleRate)
  const lowpass = butterworthCoefficients('lowpass', 150, sampleRate)
  let highState1 = 0
  let highState2 = 0
  let lowState1 = 0
  let lowState2 = 0
  const frameCount = Math.floor(samples.length / frameSamples)
  const low = new Float64Array(frameCount + 1)
  const wide = new Float64Array(frameCount + 1)
  for (let frame = 0; frame < frameCount; frame += 1) {
    const end = (frame + 1) * frameSamples
    let lowPower = 0
    let widePower = 0
    for (let index = frame * frameSamples; index < end; index += 1) {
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
    low[frame + 1] = low[frame] + lowPower / frameSamples
    wide[frame + 1] = wide[frame] + widePower / frameSamples
  }
  return {
    frameMs: KICK_FRAME_MS,
    lowCumulativePower: low,
    wideCumulativePower: wide
  }
}

const toFrame = (seconds: number) => Math.round((seconds * 1000) / KICK_FRAME_MS)

export const analyzeSongEnergyKickDrive = (
  samples: Float32Array,
  beatTimesSeconds: readonly number[],
  sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
) => {
  if (beatTimesSeconds.length < 2) return null
  return scoreKickDriveFromEnvelope(beatTimesSeconds, buildKickPowerEnvelope(samples, sampleRate))
}

export const prepareSongEnergyKickDrive = (
  samples: Float32Array,
  beatTimesSeconds: readonly number[],
  sampleRate = SONG_ENERGY_MODEL_SAMPLE_RATE
) => {
  if (beatTimesSeconds.length < 2) return null
  const envelope = buildKickPowerEnvelope(samples, sampleRate)
  const beatFrames = beatTimesSeconds.map(toFrame)
  return {
    beatFrames,
    lowPower: envelope.lowCumulativePower as Float64Array,
    widePower: envelope.wideCumulativePower as Float64Array,
    score: (options?: KickScoreOptions) =>
      scoreKickDriveFromEnvelope(beatTimesSeconds, envelope, options),
    scoreOnGrid: (times: readonly number[]) => scoreKickDriveFromEnvelope(times, envelope)
  }
}
