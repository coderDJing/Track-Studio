import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  auditInput,
  readEnergyLibrary,
  sampleEnergyControls,
  type EnergyAudit
} from './songEnergyAudit'
import { attenuateBass, compareEnergyLevels } from './songEnergyAuditControls'
import { hashEnergyBenchmarkAudio } from './songEnergyBenchmarkInputs'
import { decodeEnergyPcm } from './songEnergyComparison'
import { measureBeatContrast } from './songEnergyBeatContrast'
import {
  measureCandidateLevel,
  normalizeCandidateLevel,
  type LevelExperiment
} from './songEnergyLevelCandidate'

export async function replayEnergyLevels(audit: EnergyAudit, mode: LevelExperiment = 'limit') {
  const normalize = (raw: Float32Array) => normalizeCandidateLevel(raw, mode)
  if (audit.sampleRate !== 32000 || audit.gainDb !== 0 || !audit.tracks.length)
    throw new Error('需要未修改增益的 32 kHz 曲库审计报告')
  const { root, rows } = readEnergyLibrary()
  const targets = new Map(audit.tracks.filter((t) => !t.dynamic).map((t) => [t.sha256, t]))
  const dynamic = audit.tracks.filter((t) => t.dynamic).length
  if (!targets.size || targets.size + dynamic !== audit.tracks.length)
    throw new Error('清单中缺少固定网格或有重复曲目')
  const tracks = []
  for (const row of rows) {
    if (!targets.size) break
    const input = auditInput(root, row)
    if (typeof input === 'string' || input.map.clips.length !== 1) continue
    const sha256 = await hashEnergyBenchmarkAudio(input.path)
    const target = targets.get(sha256)
    if (!target || input.map.signature !== target.gridSignature) continue
    const pcm = decodeEnergyPcm(input.path, 1201)
    if (createHash('sha256').update(pcm).digest('hex') !== target.pcmSha256)
      throw new Error('解码音频已变化 ' + sha256)
    const baseline = compareEnergyLevels(pcm, input.grid, normalize)
    const filtered = attenuateBass(pcm)
    const lowCut = compareEnergyLevels(filtered, input.grid, normalize)
    if (
      !baseline ||
      !lowCut ||
      target.v19.version !== 19 ||
      baseline.before.energy !== target.v19.energy ||
      lowCut.before.energy !== target.lowCut?.v19.energy
    )
      throw new Error('整曲未能复现 v19 审计分数 ' + sha256)
    const { clips, missing } = await sampleEnergyControls(pcm, input.grid, normalize)
    if (
      missing !== target.missing ||
      clips.length !== target.clips.length ||
      clips.some(
        (c, i) =>
          c.startSec !== target.clips[i].startSec ||
          c.durationSec !== target.clips[i].durationSec ||
          !isDeepStrictEqual(c.previous, target.clips[i].observations)
      )
    )
      throw new Error('片段未能复现 v19 审计分数 ' + sha256)
    const pulseAt = (offset: number) =>
      measureBeatContrast(pcm, {
        bpm: input.grid.bpm,
        firstBeatMs: input.grid.firstBeatMs + offset
      })?.pulseDb ?? null
    tracks.push({
      sha256,
      genre: target.genre,
      gridSignature: input.map.signature,
      baseline,
      lowCut,
      contrast: measureBeatContrast(pcm, input.grid),
      earlyPulseDb: pulseAt(-24),
      latePulseDb: pulseAt(24),
      level: measureCandidateLevel(pcm, mode),
      filteredLevel: measureCandidateLevel(filtered, mode),
      missing,
      clips
    })
    targets.delete(sha256)
    process.stderr.write('[' + tracks.length + '] ' + sha256.slice(0, 10) + '\n')
  }
  if (targets.size) throw new Error('未复现全部固定网格输入，缺少 ' + targets.size + ' 首')
  return { scorer: 19, candidate: mode, dynamic, tracks }
}

export type LevelReplay = Awaited<ReturnType<typeof replayEnergyLevels>>
