import type { TransportEntry } from './timelineTransportAudioData'
import { resolveTransportEntryTimeMap } from './timelineTransportPlaybackRate'

// Bake only the last beat(s). Seeking and offline export read exactly the same tail.
export function materializeExit(entry: TransportEntry): TransportEntry {
  const fx = entry.exitRender
  if (!fx) return entry
  const { kind, beat } = fx
  const map = resolveTransportEntryTimeMap(entry)
  function render(input: AudioBuffer) {
    const rate = input.sampleRate
    const output = new AudioBuffer({
      numberOfChannels: input.numberOfChannels,
      sampleRate: rate,
      length: Math.max(1, Math.ceil(entry.duration * rate))
    })
    const beatFrames = Math.max(1, Math.round(rate * beat))
    const feedLength = kind === 'roll' ? 2 * beatFrames : beatFrames
    const positions = new Float64Array(feedLength)
    // Map each position back through arrangement loops and tempo changes.
    for (let i = 0; i < feedLength; i++) {
      const t = i / rate
      let position = t
      if (kind === 'brake') position = t - (t * t) / (2 * beat)
      if (kind === 'roll') {
        const step = t < beat ? beat / 2 : t < 1.5 * beat ? beat / 4 : beat / 8
        position = t % step
      }
      positions[i] =
        (map.mapLocalToSource(entry.localStartSec + position) - (entry.windowOrigin ?? 0)) * rate
    }
    for (let c = 0; c < input.numberOfChannels; c++) {
      const src = input.getChannelData(c),
        dst = output.getChannelData(c)
      // Parallel damped combs with incommensurate delays form a diffuse, decaying room.
      const combs =
        kind === 'reverb'
          ? [0.0297, 0.0371, 0.0411, 0.0437, 0.0531, 0.0617].map((d) => ({
              line: new Float32Array(Math.max(1, Math.round((d + c * 0.0011) * rate))),
              tail: 0,
              cursor: 0
            }))
          : []
      for (let i = 0; i < dst.length; i++) {
        const x = positions[i] ?? -1,
          j = Math.floor(x)
        let dry = (src[j] ?? 0) * (1 - (x - j)) + (src[j + 1] ?? 0) * (x - j)
        if (kind === 'roll') {
          const t = i / rate,
            step = t < beat ? beat / 2 : t < beat * 1.5 ? beat / 4 : beat / 8
          dry *= Math.min(1, (t % step) / 0.002, (step - (t % step)) / 0.002)
        }
        if (kind === 'brake') dry *= Math.min(1, (dst.length - i) / (rate * 0.025))
        let wet = 0
        for (const comb of combs) {
          const delayed = comb.line[comb.cursor]
          comb.tail = delayed * 0.65 + comb.tail * 0.35
          comb.line[comb.cursor] = dry + comb.tail * 0.82
          comb.cursor = (comb.cursor + 1) % comb.line.length
          wet += delayed
        }
        dst[i] = dry + wet * 0.14
      }
    }
    return output
  }
  const duration = entry.duration
  const stems = { ...entry.stemAudioById }
  for (const stem of Object.values(stems)) {
    if (stem?.audioBuffer) stems[stem.stemId] = { ...stem, audioBuffer: render(stem.audioBuffer) }
  }
  return {
    ...entry,
    exitRender: undefined,
    windowOrigin: undefined,
    exitControlSec: entry.localStartSec,
    localStartSec: 0,
    baseLocalStartSec: 0,
    sourceOffsetSec: 0,
    sourceDuration: duration,
    sourceSegmentDuration: duration,
    playbackSequence: undefined,
    dynamicTempoSegments: undefined,
    tempoRatio: 1,
    masterTempo: false,
    audioRef: entry.audioRef?.audioBuffer
      ? { ...entry.audioRef, audioBuffer: render(entry.audioRef.audioBuffer) }
      : entry.audioRef,
    stemAudioById: stems,
    bpm: 120,
    originalBpm: 120,
    tempoSnapshot: {
      signature: 'exit:' + duration,
      durationSec: duration,
      baseDurationSec: duration,
      sourceDurationSec: duration,
      baseBpm: 120,
      originalBpm: 120,
      gridSourceBpm: 120,
      beatSourceSec: 0.5,
      firstBeatSourceSec: 0,
      downbeatBeatOffset: 0,
      controlPoints: []
    }
  }
}
