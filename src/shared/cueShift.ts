import type { AudioEditTimedMarker } from './audioEditMarkers'

export function cueShiftBounds<T extends AudioEditTimedMarker>(
  markers: readonly T[],
  duration: number
) {
  if (!markers.length || !Number.isFinite(duration) || duration <= 0) return null
  let earliest = markers[0]
  let latest = markers[0]
  const end = (cue: T) => (cue.isLoop && cue.loopEndSec != null ? cue.loopEndSec : cue.sec)
  for (const cue of markers) {
    if (cue.sec < earliest.sec) earliest = cue
    if (end(cue) > end(latest)) latest = cue
  }
  return {
    earliest,
    latest,
    minMs: Math.ceil(-earliest.sec * 1000 - 1e-8),
    maxMs: Math.floor((duration - end(latest)) * 1000 + 1e-8)
  }
}

export function offsetCues<T extends AudioEditTimedMarker>(markers: T[], ms: number): T[] {
  if (!ms) return markers
  const move = (sec: number) => Number((sec + ms / 1000).toFixed(6))
  return markers.map((cue) => ({
    ...cue,
    sec: move(cue.sec),
    ...(cue.isLoop && cue.loopEndSec != null ? { loopEndSec: move(cue.loopEndSec) } : {})
  }))
}
