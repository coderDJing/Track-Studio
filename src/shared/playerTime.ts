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
