export const formatPlayerTime = (seconds: number) => {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export const formatTransitionTime = (seconds: number) => {
  const hundredths = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 100)) : 0
  const fraction = hundredths % 100
  const time = formatPlayerTime(Math.floor(hundredths / 100))
  return fraction ? `${time}.${String(fraction).padStart(2, '0')}` : time
}

export const parseDurationToSeconds = (input: unknown) => {
  const raw = String(input || '').trim()
  if (!raw) return 0
  if (/^\d+(\.\d+)?$/.test(raw)) return Math.max(0, Number(raw) || 0)
  const parts = raw
    .split(':')
    .map((part) => Number(part))
    .filter((part) => Number.isFinite(part))
  if (!parts.length) return 0
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  return parts[0]
}

export const resolvePositiveSeconds = (input: unknown) => {
  const value = Number(input)
  return Number.isFinite(value) && value > 0 ? value : 0
}
