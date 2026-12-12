import { sampleFadeLevel } from '@shared/mixtapeSampleClips'
import type { TransportEntry } from './timelineTransportAudioData'

export function scheduleSampleFades(
  entry: TransportEntry,
  volume: AudioParam,
  when: number,
  offset: number
) {
  if (!entry.sampleClip) return
  const fadeIn = entry.fadeInSec ?? 0,
    fadeOut = entry.fadeOutSec ?? 0
  if (!fadeIn && !fadeOut) return
  offset += entry.sampleFadeOffset ?? 0
  const duration = entry.sampleFadeDuration ?? entry.duration
  const exit = duration - fadeOut
  // The same curve drives the timeline, live playback and chunked offline renders.
  const level = Math.min(
    fadeIn ? sampleFadeLevel(offset / fadeIn, entry.fadeInBend) : 1,
    fadeOut ? sampleFadeLevel((duration - offset) / fadeOut, entry.fadeOutBend) : 1
  )
  function ramp(start: number, length: number, bend: number | undefined, out: boolean) {
    const steps = bend ? 64 : 1
    for (let i = 1; i <= steps; i++) {
      const ratio = i / steps
      const sec = start + length * ratio
      if (sec <= offset) continue
      volume.linearRampToValueAtTime(
        sampleFadeLevel(out ? 1 - ratio : ratio, bend),
        when + sec - offset
      )
    }
  }
  volume.setValueAtTime(level, when)
  if (offset < fadeIn) ramp(0, fadeIn, entry.fadeInBend, false)
  if (!fadeOut || offset >= duration) return
  if (offset < exit) volume.setValueAtTime(1, when + exit - offset)
  ramp(exit, fadeOut, entry.fadeOutBend, true)
}
