export type HorizontalBrowseLoopClockRange = {
  startSec: number
  endSec: number
  pendingEntry?: boolean
}

const resolveLoopDurationSec = (range: HorizontalBrowseLoopClockRange | null | undefined) => {
  if (!range || !Number.isFinite(range.startSec) || !Number.isFinite(range.endSec)) return 0
  const durationSec = range.endSec - range.startSec
  return range.startSec >= 0 && durationSec > 0.0001 ? durationSec : 0
}

export const resolveHorizontalBrowseLoopPlaybackSeconds = (
  seconds: number,
  range: HorizontalBrowseLoopClockRange | null | undefined
) => {
  const durationSec = resolveLoopDurationSec(range)
  if (!range || !durationSec || !Number.isFinite(seconds)) return seconds
  if (seconds < range.startSec) return range.pendingEntry ? seconds : range.startSec
  if (seconds < range.endSec) return seconds
  return range.startSec + ((seconds - range.startSec) % durationSec)
}

export const resolveHorizontalBrowseLoopClockDeltaSec = (
  leftSec: number,
  rightSec: number,
  range: HorizontalBrowseLoopClockRange | null | undefined
) => {
  const deltaSec = leftSec - rightSec
  const durationSec = resolveLoopDurationSec(range)
  if (
    !range ||
    !durationSec ||
    leftSec < range.startSec ||
    leftSec >= range.endSec ||
    rightSec < range.startSec ||
    rightSec >= range.endSec
  ) {
    return deltaSec
  }
  if (deltaSec > durationSec / 2) return deltaSec - durationSec
  if (deltaSec < -durationSec / 2) return deltaSec + durationSec
  return deltaSec
}

export const resolveHorizontalBrowseLoopClockDriftSec = (
  leftSec: number,
  rightSec: number,
  range: HorizontalBrowseLoopClockRange | null | undefined
) => Math.abs(resolveHorizontalBrowseLoopClockDeltaSec(leftSec, rightSec, range))

export const shiftHorizontalBrowseLoopClock = (
  seconds: number,
  deltaSec: number,
  range: HorizontalBrowseLoopClockRange | null | undefined
) => {
  const durationSec = resolveLoopDurationSec(range)
  if (!range || !durationSec || seconds < range.startSec || seconds >= range.endSec) {
    return seconds + deltaSec
  }
  const offset = (seconds - range.startSec + deltaSec) % durationSec
  return range.startSec + (offset < 0 ? offset + durationSec : offset)
}
