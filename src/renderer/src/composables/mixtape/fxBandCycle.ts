// 3-bit mask: bit 0 (1) = Low, bit 1 (2) = Mid, bit 2 (4) = High, 7 = All bands.
// Ordered from full-range to DJ high-pass / band-isolated voicings.
export const FX_BAND_ALL_MASK = 7

export const FX_BAND_CYCLE_MASKS = [
  7, // Low + Mid + High (Full)
  6, // Mid + High (Bass-safe for Reverb/Delay)
  4, // High only
  2, // Mid only
  1, // Low only
  3 // Low + Mid
] as const

export function normalizeFxBandMask(mask: number | undefined): number {
  if (typeof mask !== 'number' || !Number.isFinite(mask)) return FX_BAND_ALL_MASK
  const clamped = mask & FX_BAND_ALL_MASK
  return clamped === 0 ? FX_BAND_ALL_MASK : clamped
}

export function toStoredFxBandMask(mask: number): number | undefined {
  const normalized = normalizeFxBandMask(mask)
  return normalized === FX_BAND_ALL_MASK ? undefined : normalized
}

export function toggleFxBandBit(
  currentMask: number,
  bit: number,
  solo: boolean
): number | undefined {
  const safeCurrent = normalizeFxBandMask(currentMask)
  const safeBit = bit & FX_BAND_ALL_MASK
  if (!safeBit) return toStoredFxBandMask(safeCurrent)
  const next = solo ? safeBit : safeCurrent ^ safeBit
  return next === FX_BAND_ALL_MASK || next === 0 ? undefined : next
}

export function stepFxBandMask(currentMask: number, direction: -1 | 1): number | undefined {
  const safeCurrent = normalizeFxBandMask(currentMask)
  const idx = FX_BAND_CYCLE_MASKS.indexOf(safeCurrent as (typeof FX_BAND_CYCLE_MASKS)[number])
  const nextIdx =
    idx < 0
      ? direction > 0
        ? 1
        : FX_BAND_CYCLE_MASKS.length - 1
      : (idx + direction + FX_BAND_CYCLE_MASKS.length) % FX_BAND_CYCLE_MASKS.length
  return toStoredFxBandMask(FX_BAND_CYCLE_MASKS[nextIdx])
}
