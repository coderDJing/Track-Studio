import { execFile } from 'node:child_process'
import { setImmediate as yieldToMain } from 'node:timers/promises'
import { promisify } from 'node:util'
import { resolveBundledFfmpegPath } from '../../ffmpeg'
import { createRealInputFft } from '../../../shared/realInputFft'

const exec = promisify(execFile)
const RATE = 2000
const MAX_SHIFT = 5 * RATE
const QUIET = 32
// Resampling leaks a short filter impulse into silence bordering a hard cut.
const FILTER_MARGIN = Math.ceil(RATE * 0.008)
export const timelineSeconds = (pcm: Buffer) => pcm.length / (2 * RATE)

// Decode to a common clock. Codec-specific deck origins are handled separately.
export async function decodeCueTimeline(filePath: string) {
  const { stdout } = await exec(
    resolveBundledFfmpegPath(),
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-i',
      filePath,
      '-map',
      '0:a:0',
      '-ac',
      '1',
      '-ar',
      String(RATE),
      '-f',
      's16le',
      'pipe:1'
    ],
    { encoding: 'buffer', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 120000 }
  )
  return stdout
}

// True offsets need not be multiples of the 0.5 ms decode period. Interpolate
// the winning correlation peak and then verify the audio at that same phase.
const RADIUS = 12
function phaseWeights(phase: number) {
  const weights = new Float64Array(2 * RADIUS + 1)
  for (let j = -RADIUS; j <= RADIUS; j++) {
    const x = j - phase
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)
    weights[j + RADIUS] = (sinc * (1 + Math.cos((Math.PI * x) / (RADIUS + 1)))) / 2
  }
  return weights
}

function comparable(left: Buffer, right: Buffer) {
  return (
    !!left.length &&
    !!right.length &&
    left.length % 2 === 0 &&
    right.length % 2 === 0 &&
    Math.abs(left.length - right.length) <= 8
  )
}

// Null means this slice contains only silence, so it supplies no evidence.
function matchSlice(
  left: Buffer,
  right: Buffer,
  weights: Float64Array | null,
  from: number,
  end: number
) {
  const margin = weights ? RADIUS * 2 : 0
  let audible = false
  for (let start = from; start < end; start += 400) {
    let a = 0,
      b = 0,
      dot = 0
    const stop = Math.min(start + 400, end)
    for (let i = start; i + 1 < stop; i += 2) {
      const y = right.readInt16LE(i)
      let x = 0
      if (weights) {
        for (let j = 0; j < weights.length; j++) {
          x += weights[j] * left.readInt16LE(i - margin + 2 * j)
        }
      } else x = left.readInt16LE(i)
      a += x * x
      b += y * y
      dot += x * y
    }
    if (Math.max(a, b) < ((stop - start) / 2) * QUIET ** 2) continue
    if (dot <= 0 || dot * dot < 0.97 ** 2 * a * b) return false
    audible = true
  }
  return audible ? true : null
}

export function alignedCueTimelines(left: Buffer, right: Buffer) {
  return (
    comparable(left, right) &&
    matchSlice(left, right, null, 0, Math.min(left.length, right.length)) === true
  )
}

// Keep the main process responsive on full-length mixes. Each slice covers
// 30 s with sub-sample filtering, or 5 min at integral offsets.
async function alignedAtPhase(left: Buffer, right: Buffer, phase: number) {
  if (!comparable(left, right)) return false
  const stride = 2 * RATE * (phase ? 30 : 300)
  if (!phase && left.length <= stride) return alignedCueTimelines(left, right)
  const weights = phase ? phaseWeights(phase) : null
  const margin = phase ? RADIUS * 2 : 0
  const end = Math.min(left.length, right.length) - margin
  let audible = false
  for (let from = margin; from < end; from += stride) {
    await yieldToMain()
    const matched = matchSlice(left, right, weights, from, Math.min(from + stride, end))
    if (matched === false) return false
    if (matched) audible = true
  }
  return audible
}

// Compute the normalized correlation for every possible placement of a copy
// window on the keeper. The maximum window plus both margins fits in 32768
// samples. Only fully overlapping placements are read, so no FFT wraparound
// contributes. Four real transforms avoid a quadratic scan on the main process.
function windowLag(keeper: Buffer, copy: Buffer, at: number, width: number) {
  const begin = Math.max(0, at - MAX_SHIFT)
  const end = Math.min(keeper.length / 2, at + width + MAX_SHIFT)
  const count = end - begin - width + 1
  if (count <= 0) return null
  const size = 2 ** Math.ceil(Math.log2(end - begin))
  const fft = createRealInputFft(size)
  const x = new Float64Array(size)
  const xi = new Float64Array(size)
  const y = new Float64Array(size)
  const yi = new Float64Array(size)
  let copyEnergy = 0
  for (let i = 0; i < width; i++) {
    x[i] = copy.readInt16LE((at + i) * 2)
    copyEnergy += x[i] * x[i]
  }
  if (copyEnergy < width * QUIET ** 2) return null
  const power = new Float64Array(end - begin + 1)
  for (let i = 0; i < end - begin; i++) {
    y[i] = keeper.readInt16LE((begin + i) * 2)
    power[i + 1] = power[i] + y[i] * y[i]
  }
  fft(x, xi)
  fft(y, yi)
  // Inverse transform of conj(X) * Y. Only the real output is needed:
  // Re(IFFT(a + ib)) = (Re(FFT(a)) + Im(FFT(b))) / size.
  for (let i = 0; i < size; i++) {
    const real = x[i] * y[i] + xi[i] * yi[i]
    xi[i] = x[i] * yi[i] - xi[i] * y[i]
    x[i] = real
  }
  fft(x, y.fill(0))
  fft(xi, yi.fill(0))
  let best = -1
  for (let i = 0; i < count; i++) {
    const energy = power[i + width] - power[i]
    x[i] =
      energy < width * QUIET ** 2 ? 0 : (x[i] + yi[i]) / (size * Math.sqrt(copyEnergy * energy))
    if (best < 0 || x[i] > x[best]) best = i
  }
  if (x[best] < 0.6) return null
  // Multiple credible peaks, e.g. repeated identical drum loops, cannot
  // establish which beat is the right one. Ignore the same peak's neighbours.
  for (let i = 0; i < count; i++) {
    if (Math.abs(i - best) > RATE * 0.004 && x[i] >= x[best] - 0.035) return null
  }
  let score = x[best]
  let phase = 0
  if (best >= RADIUS && best + RADIUS < count) {
    for (let p = -0.5; p <= 0.5; p += 1 / 16) {
      if (p === 0) continue
      const weights = phaseWeights(p)
      let value = 0
      for (let j = 0; j < weights.length; j++) {
        value += weights[j] * x[best - RADIUS + j]
      }
      if (value > score) {
        score = value
        phase = p
      }
    }
  }
  return score >= 0.97 ? begin + best - at + phase : null
}

function quietPadding(pcm: Buffer, start: number, end: number) {
  for (let i = start; i < end;) {
    const stop = Math.min(i + RATE / 20, end)
    const limit = (stop - i) * QUIET ** 2
    let energy = 0
    while (i < stop) {
      const value = pcm.readInt16LE(2 * i++)
      energy += value * value
    }
    if (energy > limit) return false
  }
  return true
}

/** Signed milliseconds to add to copy cue audio times, or null if unsafe. */
export async function measureCueShiftMs(keeper: Buffer, copy: Buffer): Promise<number | null> {
  if (await alignedAtPhase(keeper, copy, 0)) return 0
  const a = keeper.length / 2
  const b = copy.length / 2
  if (!Number.isInteger(a) || !Number.isInteger(b) || Math.abs(a - b) > MAX_SHIFT) return null
  const width = Math.min(4 * RATE, Math.floor(Math.min(a, b) / 5))
  if (width < RATE / 2) return null
  const lags: number[] = []
  for (const fraction of [0.2, 0.5, 0.8]) {
    await yieldToMain()
    const lag = windowLag(keeper, copy, Math.round(b * fraction - width / 2), width)
    if (lag === null) return null
    lags.push(lag)
  }
  lags.sort((x, y) => x - y)
  if (lags[2] - lags[0] > 0.5) return null
  const lag = Math.round(lags[1])
  const left = Math.max(0, lag)
  const right = Math.max(0, -lag)
  const length = Math.min(a - left, b - right)
  // A trimmed edit can agree perfectly in three windows. Also check the entire
  // overlap in 100 ms blocks and never assume unmatched music is padding.
  if (
    !quietPadding(keeper, 0, left - FILTER_MARGIN) ||
    !quietPadding(copy, 0, right - FILTER_MARGIN) ||
    !quietPadding(keeper, left + length + FILTER_MARGIN, a) ||
    !quietPadding(copy, right + length + FILTER_MARGIN, b) ||
    !(await alignedAtPhase(
      keeper.subarray(2 * left, 2 * (left + length)),
      copy.subarray(2 * right, 2 * (right + length)),
      lags[1] - lag
    ))
  )
    return null
  return Math.sign(lags[1]) * Math.round((Math.abs(lags[1]) * 1000) / RATE)
}
