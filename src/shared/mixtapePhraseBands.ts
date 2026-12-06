import type { TonalAudio } from './mixtapePhraseHarmony'

// Twelve short stereo observations per bar. Each channel stores vocal power,
// backing power and the power of the removed singer still present in the backing.
export const bandWindows = 12
export const bandStride = 6
const rate = 8000
const noiseFloor = 1e-6

function vocalBand(audio: TonalAudio, start: number, count: number, right: boolean) {
  const samples = (right && audio.right) || audio.samples
  const filtered = new Float32Array(count)
  let low = 0,
    high = 0
  for (let i = 0; i < count; i++) {
    const x = samples[Math.floor((start + i / rate) * audio.rate)] || 0
    low += 0.145 * (x - low)
    high += 0.905 * (x - high)
    filtered[i] = high - low
  }
  return filtered
}

export function measureBarBands(
  voice: TonalAudio | undefined,
  backing: TonalAudio | undefined,
  removed: TonalAudio | undefined,
  start: number,
  end: number
) {
  const result = new Float32Array(bandWindows * bandStride)
  const count = Math.min(512, Math.floor(((end - start) * rate) / bandWindows))
  if (count <= 0) return result
  for (let window = 0; window < bandWindows; window++) {
    const pos = start + ((end - start - count / rate) * (window + 0.5)) / bandWindows
    for (let ch = 0; ch < 2; ch++) {
      const v = voice && vocalBand(voice, pos, count, !!ch)
      const b = backing && vocalBand(backing, pos, count, !!ch)
      const r = removed === voice ? v : removed && vocalBand(removed, pos, count, !!ch)
      let vv = 0,
        bb = 0,
        rr = 0,
        br = 0
      for (let i = 0; i < count; i++) {
        const x = v?.[i] ?? 0,
          y = b?.[i] ?? 0,
          z = r?.[i] ?? 0
        vv += x * x
        bb += y * y
        rr += z * z
        br += y * z
      }
      const offset = window * bandStride + ch * 3
      result[offset] = vv / count
      result[offset + 1] = bb / count
      if (br > 0 && rr / count > noiseFloor && br * br > 0.36 * bb * rr)
        result[offset + 2] = (br * br) / (rr * count)
    }
  }
  return result
}

export function validBarBands(value: unknown) {
  return (
    value instanceof Float32Array &&
    value.length === bandWindows * bandStride &&
    value.every((x) => Number.isFinite(x) && x >= 0)
  )
}
export function compareBarBands(voice: Float32Array, backing: Float32Array) {
  let active = 0,
    masked = 0,
    bleed = 0
  for (let offset = 0; offset < voice.length; offset += 3) {
    const sung = voice[offset]
    if (sung < noiseFloor) continue
    active++
    if (backing[offset + 1] > 2 * sung) masked++
    if (backing[offset + 2] > 0.04 * sung) bleed++
  }
  return { maskingRatio: active ? masked / active : 0, bleedRatio: active ? bleed / active : 0 }
}
export function bandPenalty(ratios: { maskingRatio: number; bleedRatio: number }) {
  return 0.18 * ratios.maskingRatio + 0.04 * ratios.bleedRatio
}
