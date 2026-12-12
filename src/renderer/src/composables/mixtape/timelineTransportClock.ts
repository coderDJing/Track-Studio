// Consume the count-in only once, after decoding, immediately before scheduling the sources.
export const inputCountIns = new WeakMap<AudioContext, (start: number) => number>()
export function scheduleTransportStart(context: AudioContext, start: number) {
  const countIn = inputCountIns.get(context)
  inputCountIns.delete(context)
  return countIn ? countIn(start) : context.currentTime + 0.03
}

// Playback, automation and playhead use the same scheduled output clock.
// Worklet input cursors and delayed position messages cannot re-anchor the arrangement.
export const resolveTransportClockSec = (
  contextTimeSec: number,
  scheduledStartSec: number,
  timelineStartSec: number
) => timelineStartSec + Math.max(0, contextTimeSec - scheduledStartSec)
