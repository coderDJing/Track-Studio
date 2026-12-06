// Fold tonal energy into twelve pitch classes, retaining bass fundamentals. Short Hann
// windows sampled throughout each bar avoid smearing chord changes across bar boundaries.
const analysisRate = 8000
const windowSize = 2048
const hann = Float64Array.from(
  { length: windowSize },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (windowSize - 1))
)
const coefficients = Array.from(
  { length: 60 },
  (_, i) => 2 * Math.cos((2 * Math.PI * 440 * 2 ** ((36 + i - 69) / 12)) / analysisRate)
)
// Indexed by the sung note above the accompaniment. A major seventh is a
// usable extension; a minor ninth against the chord is a much stronger clash.
const consonance = [1, 0.04, 0.58, 0.81, 0.86, 0.72, 0.12, 0.96, 0.54, 0.8, 0.64, 0.5]

export type TonalAudio = { samples: Float32Array; rate: number; right?: Float32Array }
export function stereoTonalPcm(bytes: Uint8Array): TonalAudio {
  const pcm = new Float32Array(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  )
  const frames = Math.floor(pcm.length / 2)
  const samples = new Float32Array(frames),
    right = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    samples[i] = pcm[2 * i]
    right[i] = pcm[2 * i + 1]
  }
  return { samples, right, rate: 8000 }
}

function channelChroma(samples: Float32Array, rate: number, start: number, end: number) {
  const bins = new Float64Array(12)
  const frame = new Float64Array(windowSize)
  for (let step = 0; step < 8; step++) {
    const center = start + ((end - start) * (step + 0.5)) / 8
    for (let i = 0; i < windowSize; i++) {
      const pos = center + (i - windowSize / 2) / analysisRate
      frame[i] = pos >= start && pos < end ? (samples[Math.round(pos * rate)] || 0) * hann[i] : 0
    }
    for (let k = 0; k < coefficients.length; k++) {
      let prev = 0,
        prev2 = 0
      const c = coefficients[k]
      for (let i = 0; i < frame.length; i++) {
        const next = frame[i] + c * prev - prev2
        prev2 = prev
        prev = next
      }
      bins[k % 12] += Math.max(0, prev * prev + prev2 * prev2 - c * prev * prev2)
    }
  }
  return bins
}
export function barChroma({ samples, right, rate }: TonalAudio, start: number, end: number) {
  const bins = channelChroma(samples, rate, start, end)
  if (right && right !== samples) {
    const other = channelChroma(right, rate, start, end)
    for (let i = 0; i < 12; i++) bins[i] += other[i]
  }
  const total = bins.reduce((a, b) => a + b, 0)
  return total > 0.015 ? bins.map((v) => v / total) : null
}
export type BarChroma = Float64Array | null
function consonanceScore(voice: BarChroma, backing: BarChroma, relativeShift: number) {
  if (!voice || !backing) return null
  let score = 0
  for (let m = 0; m < 12; m++)
    for (let n = 0; n < 12; n++)
      score += voice[m] * backing[n] * consonance[(m - n + relativeShift + 24) % 12]
  return score
}

export function mashupBarFit(voice: BarChroma[], backing: BarChroma[], relativeShift = 0) {
  return voice.map((v, i) => consonanceScore(v, backing[i], relativeShift))
}

export async function phraseChroma(
  audio: TonalAudio,
  starts: number[],
  duration: number,
  stale: () => boolean
) {
  const bins: BarChroma[] = []
  for (let i = 0; i < starts.length; i++) {
    if (i && i % 2 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    if (stale()) throw Error('MIXTAPE_CANCELLED')
    bins.push(barChroma(audio, starts[i], starts[i + 1] ?? duration))
  }
  return bins
}

export type PhrasePitchChoice = { shift: number; measured: boolean }

// All offsets use the very same frames. Rotating the incoming pitch classes
// changes the sung interval in opposite directions for vocals and accompaniment.
export function rankPhrasePitch(
  local: BarChroma[],
  candidate: BarChroma[],
  vocal: boolean,
  limit: number,
  penalties?: number[]
): PhrasePitchChoice & { score: number } {
  let best = -Infinity
  let choice: PhrasePitchChoice = { shift: 0, measured: false }
  // Visit unshifted audio first; prefer less processing for an equally consonant fit.
  const shifts = [0]
  for (let n = 1; n <= limit; n++) shifts.push(-n, n)
  for (const shift of shifts) {
    const bars = vocal
      ? mashupBarFit(candidate, local, shift)
      : mashupBarFit(local, candidate, -shift)
    const usable = bars.map((value, i) =>
      value !== null && Math.max(...local[i]!) >= 0.14 && Math.max(...candidate[i]!) >= 0.14
        ? value - (penalties?.[i] ?? 0)
        : null
    )
    const tonal = usable.filter((s): s is number => s !== null)
    if (!tonal.length || tonal.length < bars.length * 0.25)
      return { shift: 0, measured: false, score: 0 }
    const mean = tonal.reduce((a, b) => a + b, 0) / tonal.length
    let weakest = mean
    for (let i = 0; i + 4 <= bars.length; i++) {
      const window = usable.slice(i, i + 4).filter((s): s is number => s !== null)
      if (window.length >= 2)
        weakest = Math.min(weakest, window.reduce((a, b) => a + b, 0) / window.length)
    }
    const score = 0.7 * mean + 0.3 * weakest - 0.035 * Math.abs(shift)
    if (score > best + 1e-8) {
      best = score
      choice = { shift, measured: true }
    }
  }
  return { ...choice, score: Math.max(0, best) }
}

export function choosePhrasePitch(
  local: BarChroma[],
  candidate: BarChroma[],
  vocal: boolean,
  limit: number
): PhrasePitchChoice {
  const { shift, measured } = rankPhrasePitch(local, candidate, vocal, limit)
  return { shift, measured }
}
