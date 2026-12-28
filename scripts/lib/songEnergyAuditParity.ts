import { isDeepStrictEqual } from 'node:util'
import type { EnergyAudit, EnergyAuditTrack } from './songEnergyAudit'
import { conditions } from './songEnergyAuditReport'

const checks = Object.keys(conditions)
const metrics = ['energy', 'drive', 'groove', 'floor', 'confidence', 'kick'] as const

const withoutTiming = (track: EnergyAuditTrack) => {
  const scores = (pair: Pick<EnergyAuditTrack, 'v18' | 'v19'>) => ({
    ...pair,
    v18: { ...pair.v18, elapsedMs: undefined },
    v19: { ...pair.v19, elapsedMs: undefined }
  })
  return { ...scores(track), lowCut: track.lowCut && scores(track.lowCut) }
}

/** Exact replay for implementation changes that must preserve every recorded score. */
export function assertEnergyAuditParity(reference: EnergyAudit, current: EnergyAudit) {
  const { tracks: before, ...previousRun } = reference
  const { tracks: after, ...currentRun } = current
  if (
    !Array.isArray(before) ||
    !before.length ||
    !Array.isArray(after) ||
    before.length !== after.length ||
    !isDeepStrictEqual(previousRun, currentRun)
  ) {
    throw new Error('审计输入、扫描范围或去重结果不一致')
  }
  const seen = new Set<string>()
  let clips = 0
  for (const [i, track] of before.entries()) {
    const id = track.sha256.slice(0, 10)
    if (!track.pcmSha256 || !track.gridSignature || seen.has(track.pcmSha256)) {
      throw new Error('基线音频或网格身份缺失或重复 ' + id)
    }
    seen.add(track.pcmSha256)
    if (
      track.v18.version !== 18 ||
      track.v19.version !== 19 ||
      !track.lowCut ||
      !Number.isFinite(track.fixedGainEnergy) ||
      ![track, track.lowCut].every((pair) =>
        [pair.v18, pair.v19].every((s) => Number.isFinite(s.energy))
      ) ||
      track.missing !== 0 ||
      (!track.dynamic && !track.clips.length)
    ) {
      throw new Error('基线缺少整曲或片段对照 ' + id)
    }
    for (const clip of track.clips) {
      for (const scores of [clip.previous, clip.observations]) {
        for (const name of ['baseline', ...checks]) {
          if (metrics.some((key) => !Number.isFinite(scores[name]?.[key]))) {
            throw new Error('基线缺少有效观察值 ' + id + ' ' + name)
          }
        }
      }
      clips++
    }
    if (!isDeepStrictEqual(withoutTiming(track), withoutTiming(after[i]))) {
      throw new Error('曲目身份、顺序或分析结果发生变化 ' + id)
    }
  }
  return { tracks: before.length, clips, controls: clips * checks.length }
}
