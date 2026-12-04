import type { transitionMusicalClock } from './timelineBeatNavigation'

export type VocalEndingTiming = ReturnType<typeof vocalEndingTiming>

export function vocalEndingTiming(
  clock: ReturnType<typeof transitionMusicalClock>,
  start: number,
  duration: number
) {
  const endBeat = clock.beatAt(start + duration)
  const length = endBeat - clock.beatAt(start)
  const timeBeforeEnd = (beats: number) =>
    Math.max(0, Math.min(duration, clock.timeAt(endBeat - beats) - start))
  const fadeBeats = Math.min(4, length / 4),
    entryBeats = Math.min(1, length)
  return {
    fadeBeats,
    entryBeats,
    remaining: (sec: number) => Math.max(0, endBeat - clock.beatAt(start + sec)),
    fade: timeBeforeEnd(fadeBeats),
    entry: timeBeforeEnd(entryBeats)
  }
}

export type VocalEnding = {
  timing: VocalEndingTiming
  original: AudioBuffer
  incoming: AudioBuffer
  joined?: AudioBuffer
}

export function blendVocalEnding(
  original: Float32Array[],
  incoming: Float32Array[],
  result: Float32Array[],
  rate: number,
  timing: VocalEndingTiming
) {
  const frames = original[0].length
  const entry = Math.round(timing.entry * rate)
  const first = Math.min(Math.round(timing.fade * rate), entry)
  for (let ch = 0; ch < result.length; ch++) result[ch].set(original[ch])
  // Both voices share the performed beat clock, even during a tempo glide.
  for (let i = first; i < frames; i++) {
    const left = timing.remaining(i / rate)
    const outgoingGain = Math.min(1, left / timing.fadeBeats)
    const incomingGain = Math.max(0, 1 - left / timing.entryBeats)
    for (let ch = 0; ch < result.length; ch++) {
      const next = i >= entry ? incoming[ch][i - entry] : 0
      result[ch][i] = original[ch][i] * outgoingGain + next * incomingGain
    }
  }
}

export function joinedVocalEnding(ending: VocalEnding) {
  if (ending.joined) return ending.joined
  const { original, incoming, timing } = ending
  const joined = new AudioBuffer({
    numberOfChannels: 2,
    length: original.length,
    sampleRate: original.sampleRate
  })
  const channels = (audio: AudioBuffer) => [audio.getChannelData(0), audio.getChannelData(1)]
  blendVocalEnding(
    channels(original),
    channels(incoming),
    channels(joined),
    original.sampleRate,
    timing
  )
  ending.joined = joined
  return joined
}
