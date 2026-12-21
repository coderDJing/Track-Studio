export const parseCueNumber = (value: unknown): number =>
  typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')
    ? Number(value)
    : NaN

export const normalizeCueOrder = (value: unknown) => {
  const numeric = parseCueNumber(value)
  return Number.isInteger(numeric) && numeric >= 0 ? numeric : undefined
}

export const normalizeCueSeconds = (value: unknown, durationSec?: number) => {
  const numeric = parseCueNumber(value)
  if (!Number.isFinite(numeric) || numeric < 0) return null
  const duration = parseCueNumber(durationSec)
  const bounded = Number.isFinite(duration) && duration > 0 ? Math.min(numeric, duration) : numeric
  return Number(bounded.toFixed(3))
}

export const formatCueTime = (value: unknown) => {
  const numeric = parseCueNumber(value)
  if (!Number.isFinite(numeric) || numeric < 0) return '--:--.---'
  const totalMs = Math.round(numeric * 1000)
  const hours = Math.floor(totalMs / 3_600_000)
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000)
  const seconds = Math.floor((totalMs % 60_000) / 1000)
  const milliseconds = totalMs % 1000
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`
}
