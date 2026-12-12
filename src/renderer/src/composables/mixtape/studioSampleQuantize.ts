import {
  readMixtapeSampleClips,
  SAMPLE_MIN_LENGTH,
  type MixtapeSampleClip,
  sampleEqBands
} from '@shared/mixtapeSampleClips'
import { mapSampleVst } from './studioSampleVst'
import { sampleEffectNames } from '@shared/mixtapeSampleEffect'
import { readSampleWarp, sampleWarpAt, type SampleWarpPoint } from '@shared/mixtapeSampleWarp'
import { masterClock } from './timelineBeatNavigation'
import { mixtapeGlobalTempoPhaseOffsetSec } from './mixtapeGlobalTempoState'

type Grid = Pick<NonNullable<ReturnType<typeof masterClock>>, 'beatAt' | 'timeAt'>
export function sampleGrid() {
  return masterClock(mixtapeGlobalTempoPhaseOffsetSec.value)
}
export function canQuantizeSample(clip: MixtapeSampleClip) {
  const media = clip.externalSource
  return (
    !!media &&
    !clip.trackId &&
    !clip.replacesTrackId &&
    !media.vocalEnding &&
    !media.backingSwap &&
    (!media.warp || !!media.quantizeBpm)
  )
}

export function estimateSampleBpm(clip: MixtapeSampleClip, clock: Grid) {
  const media = clip.externalSource
  if (!media) return
  if (media.quantizeBpm) return media.quantizeBpm
  const tagged = Number(
    (media.label || media.filePath.split(/[\\/]/).pop())?.match(
      /(?:^|[^0-9.])(\d{2,3}(?:\.\d+)?)\s*[-_ ]?bpm/i
    )?.[1]
  )
  if (tagged >= 40 && tagged <= 300) return tagged
  // For untagged loops, infer a musical length from the trimmed region, not the whole file.
  const length = clip.sourceEndSec - clip.sourceStartSec
  const exact = clock.beatAt(clip.startSec + length) - clock.beatAt(clip.startSec)
  if (!(exact > 0)) return
  const power = 2 ** Math.round(Math.log2(exact))
  const beats = Math.abs(exact - power) <= power * 0.19 ? power : Math.max(1, Math.round(exact))
  const bpm = (60 * beats) / length
  if (bpm >= 20 && bpm <= 400) return Number(bpm.toFixed(6))
}

function buildMap(clock: Grid, start: number, trim: number, duration: number, bpm: number) {
  const step = 60 / bpm
  const beat = clock.beatAt(start)
  // Extrapolate unused handles at the edge rates. Preserve the exact trim anchor.
  const first = clock.timeAt(beat + 1) - start
  const anchor = (trim * first) / step
  const points: SampleWarpPoint[] = [{ local: 0, source: 0 }]
  function append(source: number, local: number) {
    const a = points.at(-2),
      b = points.at(-1)!
    if (source - b.source < 1e-8) return
    if (
      a &&
      Math.abs(
        b.local - (a.local + ((local - a.local) * (b.source - a.source)) / (source - a.source))
      ) < 1e-7
    )
      points.pop()
    points.push({ source, local })
  }
  append(trim, anchor)
  const total = (duration - trim) / step
  if (total > 100000) return
  for (let i = 1; i < total - 1e-7; i++)
    append(trim + i * step, anchor + clock.timeAt(beat + i) - start)
  append(duration, anchor + clock.timeAt(beat + total) - start)
  return readSampleWarp(points, points.at(-1)!.local)
}

// Remap every automation position through native file time so edits follow the same sound.
export function quantizeSample(
  clip: MixtapeSampleClip,
  bpm: number | null,
  clock: Grid | null = sampleGrid()
) {
  if (!canQuantizeSample(clip)) return
  const media = { ...clip.externalSource! }
  const old = media.warp
  const native = (sec: number) => (old ? sampleWarpAt(old, sec, 'local').source : sec)
  const duration = old?.at(-1)?.source ?? media.durationSec
  const trim = native(clip.sourceStartSec)
  let warp: SampleWarpPoint[] | undefined
  if (bpm !== null) {
    if (!clock || !Number.isFinite(bpm) || bpm < 20 || bpm > 400) return
    warp = buildMap(clock, clip.startSec, trim, duration, bpm)
    if (!warp) return
    if (
      media.quantizeBpm === bpm &&
      old?.length === warp.length &&
      old.every(
        (p, i) =>
          Math.abs(p.local - warp![i].local) < 1e-7 && Math.abs(p.source - warp![i].source) < 1e-7
      )
    )
      return clip
    media.warp = warp
    media.durationSec = warp.at(-1)!.local
    media.quantizeBpm = bpm
  } else {
    if (!media.quantizeBpm) return clip
    delete media.warp
    delete media.quantizeBpm
    media.durationSec = duration
  }
  const map = (sec: number) =>
    warp ? sampleWarpAt(warp, native(sec), 'source').local : native(sec)
  const start = map(clip.sourceStartSec),
    end = map(clip.sourceEndSec)
  if (end - start < SAMPLE_MIN_LENGTH - 1e-5) return
  const next = { ...clip, externalSource: media, sourceStartSec: start, sourceEndSec: end }
  if (clip.fadeInSec) next.fadeInSec = map(clip.sourceStartSec + clip.fadeInSec) - start
  if (clip.fadeOutSec) next.fadeOutSec = end - map(clip.sourceEndSec - clip.fadeOutSec)
  const retime = <T extends { sec: number }>(p: T) => ({ ...p, sec: map(p.sec) })
  if (clip.volumePoints) next.volumePoints = clip.volumePoints.map(retime)
  if (clip.filterPoints) next.filterPoints = clip.filterPoints.map(retime)
  if (clip.studioVst) next.studioVst = mapSampleVst(clip.studioVst, map)
  if (clip.studioFxBlocks)
    next.studioFxBlocks = clip.studioFxBlocks.map(({ range, ...block }) => ({
      ...block,
      range: { ...range, start: map(range.start), end: map(range.end) }
    }))
  if (clip.studioFxRanges) {
    next.studioFxRanges = Object.fromEntries(
      Object.entries(clip.studioFxRanges).map(([key, r]) => [
        key,
        { ...r, start: map(r.start), end: map(r.end) }
      ])
    )
  }
  if (clip.effects) {
    next.effects = {}
    for (const key of sampleEffectNames)
      if (clip.effects[key]) next.effects[key] = clip.effects[key].map(retime)
  }
  if (clip.eqPoints) {
    next.eqPoints = {}
    for (const key of sampleEqBands)
      if (clip.eqPoints[key]) next.eqPoints[key] = clip.eqPoints[key].map(retime)
  }
  return readMixtapeSampleClips([next])[0]
}

export function refreshQuantizedSample(clip: MixtapeSampleClip) {
  const bpm = clip.externalSource?.quantizeBpm
  return bpm ? (quantizeSample(clip, bpm) ?? clip) : clip
}
