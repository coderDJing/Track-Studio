import { createSongBeatGridMapV2FromFixedGrid } from '@shared/songBeatGridMapV2'
import type { MixtapeTrack } from './types'
import { resolveBeatSecByBpm } from './beatSyncModel'
import { createTrackTimeMap } from './trackTimeMapFactory'
import type { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import type { RhythmRange } from '@shared/mixtapeRhythmFx'
import type { TransportEntry } from './timelineTransportAudioData'

export type PumpPoint = { sec: number; gain: number }
export function buildPumpPoints(
  ranges: readonly RhythmRange[],
  beats: readonly number[],
  beatSec: number
) {
  const points: PumpPoint[] = []
  for (const range of ranges) {
    points.push({ sec: range.startSec, gain: 1 })
    for (let i = 0; i < beats.length; i++) {
      const at = beats[i]
      if (at < range.startSec - 0.0001) continue
      if (at >= range.endSec) break
      const start = Math.max(range.startSec, at)
      const beat = (beats[i + 1] ?? at + beatSec) - at
      const release = Math.min(range.endSec, start + beat * 0.7)
      if (release - start < 0.001) continue
      const progress = (start - range.startSec) / (range.endSec - range.startSec)
      const depth =
        range.amount *
        (range.shape === 'rise' ? progress : range.shape === 'fall' ? 1 - progress : 1)
      const attack = Math.min(0.004, (release - start) * 0.25)
      points.push(
        { sec: start, gain: 1 },
        { sec: start + attack, gain: 1 - 0.85 * depth },
        { sec: release, gain: 1 }
      )
    }
    points.push({ sec: range.endSec, gain: 1 })
  }
  return points
}

export function trackPumpPoints(
  track: MixtapeTrack,
  snapshot: ReturnType<typeof buildTrackRuntimeTempoSnapshot>,
  gridLines?: readonly { sec: number }[]
) {
  if (!track.pumpRanges?.length) return undefined
  const input = snapshot.timeMapInput
  let lines = gridLines ?? snapshot.timeMap.buildVisibleGridLines(Infinity)
  // Older projects store a fixed grid as BPM and first beat instead of a beatGridMap.
  if (!lines.length && !input.sourceBeatGridMap) {
    const fixed = createSongBeatGridMapV2FromFixedGrid({
      bpm: track.gridBaseBpm || track.originalBpm || track.bpm,
      firstBeatMs: Number(track.firstBeatMs || 0) - Math.max(0, track.timeBasisOffsetMs || 0),
      downbeatBeatOffset: track.downbeatBeatOffset || 0
    })
    if (fixed)
      lines = createTrackTimeMap({ ...input, sourceBeatGridMap: fixed }).buildVisibleGridLines(
        Infinity
      )
  }
  return buildPumpPoints(
    track.pumpRanges,
    lines.map((line) => line.sec),
    resolveBeatSecByBpm(Number(track.bpm) || input.originalBpm)
  )
}

function schedulePump(
  param: AudioParam,
  points: PumpPoint[],
  start: number,
  end: number,
  when: number
) {
  let previous = { sec: 0, gain: 1 }
  const next = points.find((p) => {
    if (p.sec > start) return true
    previous = p
    return false
  })
  const value = next
    ? previous.gain +
      ((next.gain - previous.gain) * (start - previous.sec)) / (next.sec - previous.sec)
    : previous.gain
  param.setValueAtTime(value, when)
  for (const point of points) {
    if (point.sec <= start) continue
    if (point.sec > end) {
      if (previous.sec < end)
        param.linearRampToValueAtTime(
          previous.gain +
            ((point.gain - previous.gain) * (end - previous.sec)) / (point.sec - previous.sec),
          when + end - start
        )
      break
    }
    param.linearRampToValueAtTime(point.gain, when + point.sec - start)
    previous = point
  }
}

// One cyclic band of deterministic noise. Two passes settle the filter across the table seam.
const tableSize = 32768,
  tableRate = 16384
let table: Float32Array | undefined
function bandNoise() {
  if (table) return table
  const white = new Float32Array(tableSize)
  let seed = 0x89dec85
  for (let i = 0; i < tableSize; i++) {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    white[i] = seed / 2147483648
  }
  const w = (2 * Math.PI * 850) / tableRate,
    alpha = Math.sin(w) / (2 * 1.2)
  const b = alpha / (1 + alpha),
    a1 = (-2 * Math.cos(w)) / (1 + alpha),
    a2 = (1 - alpha) / (1 + alpha)
  const samples = new Float32Array(tableSize)
  let y1 = 0,
    y2 = 0
  for (let n = 0; n < 2 * tableSize; n++) {
    const i = n % tableSize
    const y = b * (white[i] - white[(i + tableSize - 2) % tableSize]) - a1 * y1 - a2 * y2
    samples[i] = y
    y2 = y1
    y1 = y
  }
  table = samples
  return samples
}

export function noiseCurvePoints(range: RhythmRange): PumpPoint[] {
  const length = range.endSec - range.startSec
  const start = range.startSec
  if (range.shape === 'swell')
    return [
      { sec: start + length * 0.25, gain: 0 },
      { sec: start + length * 0.5, gain: range.amount },
      { sec: start + length * 0.75, gain: 0 }
    ]
  const peak =
    range.shape === 'fall' ? Math.min(0.008, length / 2) : length - Math.min(0.014, length / 2)
  return [
    { sec: start, gain: 0 },
    { sec: start + peak, gain: range.amount },
    { sec: range.endSec, gain: 0 }
  ]
}

// Integrating the exponential pitch sweep gives the same noise phase on seek and offline render.
export function fillRiser(samples: Float32Array, rate: number, range: RhythmRange, local: number) {
  samples.fill(0)
  const noise = bandNoise(),
    length = range.endSec - range.startSec,
    elapsed = local - range.startSec
  // A swell occupies the middle half of the range. Its two halves share oscillator phase.
  const sweep =
    range.shape === 'swell'
      ? [
          [0.25, 0.5, 0, 1],
          [0.5, 0.75, 1, 0]
        ]
      : range.shape === 'fall'
        ? [[0, 1, 1, 0]]
        : [[0, 1, 0, 1]]
  let originPhase = 0
  for (const [a, b, from, to] of sweep) {
    const begin = a * length,
      finish = b * length
    const k = (Math.log(12) * (to - from)) / (finish - begin),
      rate0 = tableRate * 0.43 * 12 ** from
    const first = Math.max(0, Math.ceil((begin - elapsed) * rate))
    const last = Math.min(samples.length, Math.ceil((finish - elapsed) * rate))
    const t0 = elapsed + first / rate - begin
    let phase = originPhase + (rate0 * Math.expm1(k * t0)) / k
    let advance = (rate0 * Math.exp(k * t0) * Math.expm1(k / rate)) / k
    const growth = Math.exp(k / rate)
    for (let i = first; i < last; i++) {
      const t = elapsed + i / rate
      const progress = from + ((to - from) * (t - begin)) / (finish - begin)
      const index = Math.floor(phase),
        fraction = phase - index
      const left = noise[index & (tableSize - 1)],
        right = noise[(index + 1) & (tableSize - 1)]
      const edge = Math.min(1, t / 0.008, (length - t) / 0.014)
      samples[i] =
        (left + (right - left) * fraction) * range.amount * 0.72 * progress * Math.max(0, edge)
      phase += advance
      advance *= growth
    }
    originPhase += (rate0 * Math.expm1(k * (finish - begin))) / k
  }
}

export function connectRhythmFx(entry: TransportEntry, source: GainNode, noiseInput: AudioNode) {
  const ctx = source.context,
    pump = entry.pumpPoints?.length ? ctx.createGain() : undefined
  const voices = new Set<AudioBufferSourceNode>()
  if (pump) source.connect(pump)
  return {
    output: pump ?? source,
    schedule(when: number, offset: number) {
      const start = entry.localStartSec + offset
      const contextDuration = 'length' in ctx ? Number(ctx.length) / ctx.sampleRate : Infinity
      const end = Math.min(entry.localStartSec + entry.duration, start + contextDuration - when)
      if (!(end > start)) return
      if (pump && entry.pumpPoints) schedulePump(pump.gain, entry.pumpPoints, start, end, when)
      for (const range of entry.riserRanges ?? []) {
        const from = Math.max(start, range.startSec),
          until = Math.min(end, range.endSec)
        if (until <= from) continue
        const frames = Math.ceil((until - from) * ctx.sampleRate)
        for (let frame = 0; frame < frames; frame += ctx.sampleRate * 2) {
          const time = from + frame / ctx.sampleRate
          const buffer = ctx.createBuffer(
            1,
            Math.min(frames - frame, ctx.sampleRate * 2),
            ctx.sampleRate
          )
          fillRiser(buffer.getChannelData(0), ctx.sampleRate, range, time)
          const voice = ctx.createBufferSource()
          voice.buffer = buffer
          voice.connect(noiseInput)
          voice.start(when + time - start)
          voices.add(voice)
          voice.onended = () => {
            voice.disconnect()
            voices.delete(voice)
          }
        }
      }
    },
    disconnect() {
      for (const v of voices) {
        v.onended = null
        v.stop()
        v.disconnect()
      }
      voices.clear()
      pump?.disconnect()
    }
  }
}
