import path from 'node:path'
import type { decodeAudioFileNativePcm } from 'rust_package'
import { normalizeSongBeatGridMapV2, type SongBeatGridMapV2 } from '../../shared/songBeatGridMapV2'
import type { TimedBeat } from '../../shared/songStructureEngine/beatGridInput'

type Audio = { samples: Int16Array; rate: number }
type NativeDecode = typeof decodeAudioFileNativePcm

export function usesAnalysisPcm(file: string, map?: SongBeatGridMapV2 | null) {
  return map?.source === 'analysis' && /\.(?:mp3|flac|wav)$/i.test(file)
}

// The grid worker uses libav's audible PCM. The MP3 structure decoder counts
// MPEG frames, including encoder padding. Measure that difference in frames,
// independently of the offset used to place the grid on the player timeline.
export function measureMp3Origin(
  file: string,
  audio: Audio,
  timelineOffsetMs: number,
  decode: NativeDecode
): number {
  const { samples, rate } = audio
  const frames = samples.length / 2
  const radius = Math.ceil(rate * 0.15)
  const width = 4096
  const expected = Math.round((timelineOffsetMs * rate) / 1000)
  // Select a non-silent passage in either channel, including tracks with
  // long silent intros. Request only the surrounding part of the native PCM.
  let start = 0
  let channel = 0
  let bestEnergy = 0
  for (let pos = radius; pos + width + radius < frames; pos += width) {
    for (const side of [0, 1]) {
      let energy = 0
      for (let i = 1; i < width; i += 4) {
        const j = 2 * (pos + i) + side
        energy += (samples[j] - samples[j - 2]) ** 2
      }
      if (energy > bestEnergy) {
        bestEnergy = energy
        start = pos
        channel = side
      }
    }
    if (bestEnergy > 1024 * 64 ** 2) break
  }
  // Digital silence has no observable phase. Do not invent a beat shift.
  if (!bestEnergy) return 0
  const from = Math.max(0, Math.floor(start / rate) - 2)
  const pcm = decode(file, from, 4, rate, 2)
  if (pcm.error) throw new Error(pcm.error)
  if (pcm.sampleRate !== rate || pcm.channels !== 2) throw new Error('Unexpected MP3 reference PCM')
  const buf = pcm.pcmData
  const native = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
  const center = start - Math.round((pcm.actualStartSec ?? from) * rate)
  const min = Math.max(-radius, center + width - native.length / 2)
  const max = Math.min(radius, center)
  let best = -1
  let found = 0
  function score(lag: number) {
    let cross = 0
    let energy = 0
    for (let i = 1; i < width; i += 4) {
      const j = 2 * (start + i) + channel
      const k = 2 * (center - lag + i) + channel
      const x = native[k] - native[k - 2]
      cross += (samples[j] - samples[j - 2]) * x
      energy += x * x
    }
    return cross / Math.sqrt(energy * bestEnergy)
  }
  if (expected >= min && expected <= max && score(expected) > 0.9999) return expected
  for (let lag = min; lag <= max; ++lag) {
    const similarity = score(lag)
    if (similarity > best) {
      best = similarity
      found = lag
    }
  }
  if (best < 0.9) throw new Error('无法确认 MP3 网格与波形的时间起点')
  return found
}

// Only locally analysed maps originate in the normal/dynamic libav worker.
// External grids and directly analysed USB PCM have their own time bases.
export function analysisPcmBeats(
  file: string,
  stored: SongBeatGridMapV2,
  offsetMs: number,
  audio: Audio,
  decode: NativeDecode
) {
  const map = normalizeSongBeatGridMapV2(stored, { allowSingleClip: true })
  if (!map || !usesAnalysisPcm(file, map)) throw new Error('Expected a local analysis grid')
  if (!Number.isFinite(offsetMs) || offsetMs < 0) throw new Error('Invalid grid time offset')
  const { rate, samples } = audio
  const lag =
    path.extname(file).toLowerCase() === '.mp3'
      ? measureMp3Origin(file, audio, offsetMs, decode)
      : 0
  const frames = samples.length / 2
  const playbackOffsetSec = offsetMs / 1000 - lag / rate
  const beats: TimedBeat[] = []
  for (const [i, clip] of map.clips.entries()) {
    const next = map.clips[i + 1]
    const step = 60 / clip.bpm
    const anchor = clip.anchorSec - offsetMs / 1000
    const first = i === 0 ? -lag / rate : clip.startSec - offsetMs / 1000
    const end = next ? next.startSec - offsetMs / 1000 : (frames - lag) / rate
    const index = Math.ceil((first - anchor - 1e-9) / step)
    for (let n = index; ; n++) {
      const sec = anchor + n * step
      if (sec >= end - 1e-9) break
      // Round once on the source sample clock before adding the integer delay.
      const sample = Math.round(sec * rate) + lag
      if (sample < 0 || sample >= frames - 1) continue
      const position = (((n - clip.downbeatBeatOffset) % 4) + 4) % 4
      beats.push({
        position: ([1, 2, 3, 4] as const)[position],
        bpm: clip.bpm,
        timeMicros: Math.floor((sample * 1_000_000) / rate)
      })
    }
  }
  return { beats, playbackOffsetSec }
}
