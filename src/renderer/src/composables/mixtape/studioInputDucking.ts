import {
  STUDIO_INPUT_LANE,
  DEFAULT_INPUT_DUCK_DB,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import type { TransportEntry } from './timelineTransportAudioData'

export type DuckWindow = { start: number; end: number; gain: number }
const attack = 0.08,
  release = 0.35

// Input audio bypasses the music gain. Overlaps use the deeper setting, never multiply reductions.
export function planInputDucking(
  entries: TransportEntry[],
  clips: MixtapeSampleClip[],
  muted?: (id: string) => boolean
) {
  const input = new Map(
    clips.filter((c) => c.laneIndex === STUDIO_INPUT_LANE).map((c) => ['sample:' + c.id, c])
  )
  if (!input.size) return
  const windows: DuckWindow[] = []
  for (const entry of entries) {
    const clip = input.get(entry.trackId)
    if (!clip || entry.echoTap || muted?.(entry.trackId)) continue
    const db = clip.duckDb ?? DEFAULT_INPUT_DUCK_DB
    if (db > 0)
      windows.push({
        start: entry.startSec,
        end: entry.startSec + entry.duration,
        gain: 10 ** (-db / 20)
      })
  }
  if (!windows.length) return
  for (const entry of entries) {
    if (input.has(entry.echoTap?.sourceId ?? entry.trackId)) continue
    const end = entry.startSec + entry.duration + (entry.effectTailSec ?? 0)
    const active = windows.filter((w) => w.start - attack < end && w.end + release > entry.startSec)
    if (active.length) entry.ducking = active
  }
}

export function duckLevel(windows: readonly DuckWindow[], sec: number) {
  let level = 1
  for (const w of windows) {
    const rise = Math.max(0, (w.start - sec) / attack, (sec - w.end) / release)
    if (rise < 1) level = Math.min(level, w.gain + (1 - w.gain) * rise)
  }
  return level
}
export function scheduleDucking(
  windows: readonly DuckWindow[],
  gain: AudioParam,
  when: number,
  from: number
) {
  const times = new Set<number>()
  for (const w of windows) {
    times.add(w.start - attack)
    times.add(w.start)
    times.add(w.end)
    times.add(w.end + release)
    // Include the crossover of a releasing clip and a new attack.
    for (const other of windows) {
      if (other.start <= w.end || other.start - attack >= w.end + release) continue
      const a = (1 - w.gain) / release,
        b = (1 - other.gain) / attack
      const sec = (other.gain - w.gain + a * w.end + b * other.start) / (a + b)
      if (sec > w.end && sec < other.start) times.add(sec)
    }
  }
  gain.setValueAtTime(duckLevel(windows, from), when)
  for (const sec of [...times].sort((a, b) => a - b)) {
    if (sec > from) gain.linearRampToValueAtTime(duckLevel(windows, sec), when + sec - from)
  }
}
