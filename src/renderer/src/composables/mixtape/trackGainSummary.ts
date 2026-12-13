import type { MixtapeTrack } from './types'

export type TrackGainBadgeInfo = {
  db: number
  label: string
  positive: boolean
}

export function summarizeTrackGainBadge(track: MixtapeTrack): TrackGainBadgeInfo | null {
  const points = track.gainEnvelope
  if (!Array.isArray(points) || points.length === 0) return null
  const valid = points.filter((p) => Number.isFinite(p.gain) && p.gain > 0)
  if (valid.length === 0) return null
  const avg = valid.reduce((sum, p) => sum + p.gain, 0) / valid.length
  if (!Number.isFinite(avg) || avg <= 0) return null
  const totalDb = 20 * Math.log10(avg)
  if (!Number.isFinite(totalDb) || Math.abs(totalDb) < 0.1) return null
  const rounded = Number(totalDb.toFixed(1))
  if (Math.abs(rounded) < 0.1) return null
  return {
    db: rounded,
    label: `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} dB`,
    positive: rounded > 0
  }
}
