import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EnergyAudit } from './lib/songEnergyAudit'
import { changeSummary, conditions, distribution, energyPairs } from './lib/songEnergyAuditReport'
import { replayEnergyLevels, type LevelReplay } from './lib/songEnergyLevelReplay'
import { levelExperiments } from './lib/songEnergyLevelCandidate'
import { reportRankReview } from './lib/songEnergyRankReview'

const direction = (s: ReturnType<typeof changeSummary>) => [s.down, s.same, s.up].join(' / ')
const row = (cells: (string | number)[]) => '| ' + cells.join(' | ') + ' |'
const heading = (cells: string[]) => [row(cells), row(cells.map(() => '---'))]
const versions = ['before', 'after'] as const
const names = { before: 'v19', after: '候选' }

export function rankChanges(input: { before: number; after: number }[]) {
  let comparable = 0
  let reversed = 0
  let merged = 0
  let separated = 0
  for (let i = 0; i < input.length; i++)
    for (let j = 0; j < i; j++) {
      const before = input[i].before - input[j].before
      const after = input[i].after - input[j].after
      if (before === 0) {
        if (after !== 0) separated++
        continue
      }
      comparable++
      if (before * after < 0) reversed++
      if (after === 0) merged++
    }
  return { comparable, reversed, merged, separated }
}

export function reportEnergyLevels({ tracks, dynamic, candidate }: LevelReplay) {
  const params = levelExperiments[candidate]
  const clips = tracks.flatMap((t) => t.clips)
  const missing = tracks.reduce((sum, t) => sum + t.missing, 0)
  const n = tracks.length
  const movement = changeSummary(
    tracks.map((t) => t.baseline.after.energy - t.baseline.before.energy)
  )
  const order = rankChanges(
    tracks.map((t) => ({ before: t.baseline.before.energy, after: t.baseline.after.energy }))
  )
  const lines = [
    '# FRKB 能量分析 · 归一化候选对照',
    '',
    '沿用 v19 评分和原始底鼓信号。候选只调整全曲增益。中频参考功率占比以 ' +
      params.referenceShare * 100 +
      '% 为目标，最多增加 ' +
      params.maxBoostDb +
      ' dB、减少 ' +
      params.maxReductionDb +
      ' dB。三个示例曲的原始占比约为 7% 至 10%。',
    ...(candidate === 'guarded'
      ? [
          '',
          '仅在低频有明显起伏时才允许提升增益。按 512 毫秒活动窗口内低频的峰均比和功率占比决定提升上限，不使用拍网格。'
        ]
      : []),
    '',
    '复现 ' +
      n +
      ' 首固定网格音频、' +
      clips.length +
      ' 个片段。未完成的片段有 ' +
      missing +
      ' 个，另有 ' +
      dynamic +
      ' 首动态网格曲目未纳入。' +
      '这些录音曾用于查找问题，属于开发回归样本。分数变化反映算法响应，未测量真人听感准确率。',
    '',
    '## 整曲削弱低频',
    '',
    '将 150 Hz 低通分量衰减 12 dB。各列变化均为处理后减去同版本原曲。',
    '',
    ...heading([
      '归一化',
      '总分降 / 平 / 升',
      '总分平均变化',
      '总分平均绝对变化',
      '总分中位变化',
      '推动感平均变化',
      '律动平均变化'
    ])
  ]
  for (const v of versions) {
    const deltas = (key: 'energy' | 'drive' | 'groove') =>
      changeSummary(tracks.map((t) => t.lowCut[v][key] - t.baseline[v][key]))
    const score = deltas('energy')
    lines.push(
      row([
        names[v],
        direction(score),
        score.mean,
        score.meanAbs,
        score.median,
        deltas('drive').mean,
        deltas('groove').mean
      ])
    )
  }
  lines.push(
    '',
    '## 未修改的原曲',
    '',
    '候选相对 v19 平均变化 ' +
      movement.mean +
      ' 分，平均绝对变化 ' +
      movement.meanAbs +
      ' 分，最大绝对变化 ' +
      movement.maxAbs +
      ' 分。',
    '',
    '原有 ' +
      order.comparable +
      ' 对不同分的曲目，其中 ' +
      order.reversed +
      ' 对次序反转、' +
      order.merged +
      ' 对变为同分。原本同分的曲目中有 ' +
      order.separated +
      ' 对被区分开。',
    '',
    ...heading(['归一化', '最低', '中位', '最高', '不同分值', '同分对数', '分差不超过 2 分'])
  )
  for (const v of versions) {
    const scores = tracks.map((t) => t.baseline[v].energy)
    const d = distribution(scores)
    const p = energyPairs(scores)
    lines.push(
      row([
        names[v],
        d.min,
        d.median,
        d.max,
        d.unique,
        p.tied + '/' + p.total,
        p.close + '/' + p.total
      ])
    )
  }
  if (clips.length) {
    lines.push(
      '',
      '## 片段稳定性和变化方向',
      '',
      '绝对差为相对各自未处理片段的总分变化绝对值。网格变化不改变音频，音频变速会同步变调。每首的片段彼此相关。',
      '',
      ...heading([
        '干预',
        'v19 平均绝对差',
        '候选平均绝对差',
        'v19 平均变化',
        '候选平均变化',
        'v19 降 / 平 / 升',
        '候选降 / 平 / 升'
      ])
    )
    for (const [key, label] of Object.entries(conditions)) {
      const [a, b] = (['previous', 'observations'] as const).map((side) =>
        changeSummary(clips.map((c) => c[side][key].energy - c[side].baseline.energy))
      )
      lines.push(row([label, a.meanAbs, b.meanAbs, a.mean, b.mean, direction(a), direction(b)]))
    }
  }
  lines.push(
    '',
    '## 逐曲核对',
    '',
    '按文件 SHA-256 前十位关联原曲审计报告。中频比例取自实验测量滤波器，并非分轨占比。',
    '',
    ...heading([
      '编号',
      '原曲中频比例',
      '原曲 v19',
      '原曲候选',
      '削低频后 v19 变化',
      '削低频后候选变化'
    ])
  )
  for (const t of tracks) {
    const { before, after } = t.baseline
    lines.push(
      row([
        t.sha256.slice(0, 10),
        (100 * t.level.share).toFixed(1) + '%',
        before.energy,
        after.energy,
        t.lowCut.before.energy - before.energy,
        t.lowCut.after.energy - after.energy
      ])
    )
  }
  return lines.join('\n') + '\n'
}

async function main() {
  const args = process.argv.slice(2)
  const mode = args[1] ?? 'limit'
  if (
    !args[0] ||
    args.length > (mode === 'guarded' ? 3 : 2) ||
    (mode !== 'limit' && mode !== 'balanced' && mode !== 'guarded')
  )
    throw new Error(
      'pnpm exec tsx scripts/benchmark_song_energy_levels.ts <scores.json> [limit|balanced|guarded [balanced.json]]'
    )
  const audit: EnergyAudit = JSON.parse(await readFile(args[0], 'utf8'))
  const reference: LevelReplay | undefined = args[2]
    ? JSON.parse(await readFile(args[2], 'utf8'))
    : undefined
  if (args[2] && reference?.candidate !== 'balanced') throw new Error('需要 balanced 对照结果')
  const result = await replayEnergyLevels(audit, mode)
  const review = reference && reportRankReview(reference, result)
  await mkdir('tmp', { recursive: true })
  const out = await mkdtemp(join('tmp', 'song-energy-levels-'))
  await writeFile(join(out, 'comparison.json'), JSON.stringify(result, null, 2) + '\n')
  await writeFile(join(out, 'report.md'), reportEnergyLevels(result))
  if (review) await writeFile(join(out, 'pairs.md'), review)
  process.stdout.write(join(out, 'report.md') + '\n')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((err: unknown) => {
    console.error(err)
    process.exitCode = 1
  })
