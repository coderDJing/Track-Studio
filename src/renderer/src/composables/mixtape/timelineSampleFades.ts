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
  const level = Math.max(
    0,
    Math.min(1, fadeIn ? offset / fadeIn : 1, fadeOut ? (duration - offset) / fadeOut : 1)
  )
  volume.setValueAtTime(level, when)
  if (offset < fadeIn) volume.linearRampToValueAtTime(1, when + fadeIn - offset)
  if (!fadeOut || offset >= duration) return
  if (offset < exit) volume.setValueAtTime(1, when + exit - offset)
  volume.linearRampToValueAtTime(0, when + duration - offset)
}
