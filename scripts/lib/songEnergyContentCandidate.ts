import { analyzeSongEnergyWithModel } from '../../src/main/workers/songEnergyModel'
import {
  createSongBeatGridMapV2FromClips,
  normalizeSongBeatGridMapV2,
  type SongBeatGridMapV2
} from '../../src/shared/songBeatGridMapV2'
import { normalizeSongEnergyBeatGrid } from '../../src/main/workers/songEnergyBeatGrid'
import { SONG_ENERGY_MODEL_SAMPLE_RATE as sampleRate } from '../../src/main/workers/songEnergyMel'

export const findSongEnergyContent = (samples: Float32Array) => {
  let start = 0
  let end = samples.length
  while (start < end && samples[start] === 0) start++
  while (end > start && samples[end - 1] === 0) end--
  return { start, end }
}

export const projectSongEnergyContentGrid = (
  grid: SongBeatGridMapV2,
  sourceSamples: number,
  start: number,
  end: number
) => {
  const map = normalizeSongBeatGridMapV2(grid, {
    durationSec: sourceSamples / sampleRate,
    allowSingleClip: true
  })
  if (!map)
    throw new Error('dynamic song energy requires a full-length beat grid and decoded audio')
  // Stored grid times have microsecond precision. Round the origin once, including half-microsecond ties.
  const originUs = Math.round(start * (1e6 / sampleRate))
  const startSec = originUs / 1e6
  const endSec = (originUs + Math.round((end - start) * (1e6 / sampleRate))) / 1e6
  const shift = (sec: number) => (Math.round(sec * 1e6) - originUs) / 1e6
  const clips = map.clips.filter(
    (clip, index) =>
      clip.startSec < endSec &&
      (index + 1 === map.clips.length || map.clips[index + 1].startSec > startSec)
  )
  const projected = createSongBeatGridMapV2FromClips(
    clips.map((clip, index) => ({
      ...clip,
      startSec: index === 0 ? 0 : shift(clip.startSec),
      anchorSec: shift(clip.anchorSec)
    })),
    map.source,
    { allowSingleClip: true }
  )
  if (!projected) throw new Error('invalid beat grid after trimming silent samples')
  return projected
}

export const prepareSongEnergyContent = (
  samples: Float32Array,
  input: { bpm?: number; firstBeatMs?: number; beatGridMapAudio?: SongBeatGridMapV2 }
) => {
  const { start, end } = findSongEnergyContent(samples)
  if (start === end) return null
  const offsetMs = (start * 1000) / sampleRate
  const cropped = start !== 0 || end !== samples.length
  const beatGridMapAudio =
    cropped && input.beatGridMapAudio
      ? projectSongEnergyContentGrid(input.beatGridMapAudio, samples.length, start, end)
      : input.beatGridMapAudio
  const firstBeatMs =
    start && input.firstBeatMs !== undefined
      ? normalizeSongEnergyBeatGrid(input.bpm, input.firstBeatMs - offsetMs)?.firstBeatMs
      : input.firstBeatMs
  return {
    samples: cropped ? samples.subarray(start, end) : samples,
    beatGridMapAudio,
    firstBeatMs,
    offsetMs
  }
}

export const analyzeSongEnergyContentForBenchmark = async (
  input: Parameters<typeof analyzeSongEnergyWithModel>[0] & { pcmData: Float32Array }
) => {
  if (input.sampleRate !== sampleRate || input.channels !== 1)
    throw new Error('expected 16 kHz mono PCM')
  const content = prepareSongEnergyContent(input.pcmData, input)
  if (!content) return null
  const result = await analyzeSongEnergyWithModel({
    ...input,
    pcmData: content.samples,
    beatGridMapAudio: content.beatGridMapAudio,
    firstBeatMs: content.firstBeatMs
  })
  const curve = result?.analysis.energyCurve
  if (result && curve && content.offsetMs) {
    result.analysis.energyCurve = curve.map((point) => ({
      ...point,
      timeMs: point.timeMs + Math.round(content.offsetMs)
    }))
  }
  return result
}
