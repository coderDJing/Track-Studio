import { isDeepStrictEqual } from 'node:util'
import type { LevelReplay } from './songEnergyLevelReplay'

type Track = LevelReplay['tracks'][number]

function pairedRows(balanced: LevelReplay, guarded: LevelReplay) {
  if (
    balanced.candidate !== 'balanced' ||
    guarded.candidate !== 'guarded' ||
    balanced.scorer !== 19 ||
    guarded.scorer !== 19 ||
    !balanced.tracks.length ||
    balanced.dynamic !== guarded.dynamic ||
    balanced.tracks.length !== guarded.tracks.length
  )
    throw new Error('需要同一批次的 balanced 和 guarded 结果')
  const byId = new Map(guarded.tracks.map((t) => [t.sha256, t]))
  return balanced.tracks.map((b) => {
    const c = byId.get(b.sha256)
    if (
      !c ||
      !/^[0-9a-f]{64}$/.test(b.sha256) ||
      b.gridSignature !== c.gridSignature ||
      b.genre !== c.genre ||
      !isDeepStrictEqual(b.baseline.before, c.baseline.before) ||
      !isDeepStrictEqual(b.lowCut.before, c.lowCut.before) ||
      b.clips.length !== c.clips.length ||
      b.missing !== c.missing ||
      b.clips.some((clip, i) => {
        const ref = c.clips[i]
        return (
          clip.startSec !== ref.startSec ||
          clip.durationSec !== ref.durationSec ||
          !isDeepStrictEqual(clip.previous, ref.previous)
        )
      })
    )
      throw new Error('候选使用了不同音频、拍网格或 v19 基线')
    byId.delete(b.sha256)
    return {
      b,
      c,
      original: b.baseline.before.energy,
      balanced: b.baseline.after.energy,
      guarded: c.baseline.after.energy
    }
  })
}

function contrastDifference(x: Track, y: Track) {
  if (
    !x.contrast ||
    !y.contrast ||
    x.earlyPulseDb == null ||
    y.earlyPulseDb == null ||
    x.latePulseDb == null ||
    y.latePulseDb == null
  )
    return null
  const diff = x.contrast.pulseDb - y.contrast.pulseDb
  const early = x.earlyPulseDb - y.earlyPulseDb
  const late = x.latePulseDb - y.latePulseDb
  const fraction = x.contrast.alignedFraction - y.contrast.alignedFraction
  const onBeat = x.contrast.onBeatDb - y.contrast.onBeatDb
  if (![diff, early, late, fraction, onBeat].every(Number.isFinite))
    throw new Error('低频对照值无效')
  return { diff, early, late, fraction, onBeat }
}

// Orient each reversal so that the first recording ranks higher under B.
// A tie under either version is not a reversal. A C tie is counted separately.
export function reviewReversals(balanced: LevelReplay, guarded: LevelReplay) {
  const tracks = pairedRows(balanced, guarded)
  const pairs = []
  let newReversals = 0
  for (const x of tracks)
    for (const y of tracks) {
      const original = x.original - y.original
      if (original >= 0) continue
      const marginB = x.balanced - y.balanced
      const marginC = x.guarded - y.guarded
      if (marginB <= 0) {
        if (marginC > 0) newReversals++
        continue
      }
      pairs.push({
        higher: x.c.sha256.slice(0, 10),
        lower: y.c.sha256.slice(0, 10),
        original,
        marginB,
        marginC,
        lowerMidShare: x.b.level.share < y.b.level.share,
        contrast: contrastDifference(x.c, y.c)
      })
    }
  return { pairs: pairs.sort((a, b) => a.original - b.original), newReversals }
}

const signed = (n: number) => (n > 0 ? '+' : '') + Number(n.toFixed(2))
const row = (cells: (string | number)[]) => '| ' + cells.join(' | ') + ' |'

export function reportRankReview(balanced: LevelReplay, guarded: LevelReplay) {
  const { pairs, newReversals } = reviewReversals(balanced, guarded)
  const restored = pairs.filter((p) => p.marginC < 0).length
  const tied = pairs.filter((p) => p.marginC === 0).length
  const lowShare = pairs.filter((p) => p.lowerMidShare).length
  const measured = pairs.flatMap((p) => (p.contrast ? [p.contrast] : []))
  const weaker = measured.filter((d) => d.diff < 0 && d.early < 0 && d.late < 0)
  const both = weaker.filter((d) => d.fraction < 0)
  const lines = [
    '# FRKB · 双向增益方案的排序复核',
    '',
    'B 表示双向调节，C 表示根据低频起伏限制增益。以 v19 的原曲总分作为排序基准，原本同分或 B 变为同分的曲目对不计入反转。',
    '',
    'B 改变了 ' +
      pairs.length +
      ' 对曲目的顺序。其中 ' +
      lowShare +
      ' 对的 B 领先曲目中频功率占比更低。C 恢复了 ' +
      restored +
      ' 对原顺序，' +
      tied +
      ' 对变成同分，' +
      (pairs.length - restored - tied) +
      ' 对仍然反转，另有 ' +
      newReversals +
      ' 对新增反转。',
    '',
    '在 ' +
      measured.length +
      ' 对有效低频对照中，' +
      weaker.length +
      ' 对的 B 领先曲目在原网格以及网格前后移动 24 毫秒时，正拍与半拍的低频反差都更小。其中 ' +
      both.length +
      ' 对的强正拍占比也更低。',
    '',
    '## 每对曲目的差值',
    '',
    '各列均为 B 领先曲目减去另一首。低频反差是 35–150 Hz 正拍相对半拍的逐拍功率差中位数，单位 dB。强正拍要求低频比半拍高至少 3 dB，且不低于全频参考功率的 −20 dB。强正拍占比差用百分点表示。',
    '',
    row([
      'B 领先曲目',
      '另一首',
      'v19',
      'B',
      'C',
      '提前 24 ms',
      '原网格',
      '延后 24 ms',
      '强正拍占比差'
    ]),
    row(Array(9).fill('---'))
  ]
  for (const p of pairs) {
    const d = p.contrast
    lines.push(
      row([
        p.higher,
        p.lower,
        p.original,
        p.marginB,
        p.marginC,
        ...(d ? [d.early, d.diff, d.late, 100 * d.fraction].map(signed) : ['—', '—', '—', '—'])
      ])
    )
  }
  lines.push(
    '',
    '## 原曲低频与增益',
    '',
    '按音频 SHA-256 前十位标识。增益为相对全频目标的调整请求，实际变化另受峰值和增益边界影响。',
    '',
    row([
      '编号',
      '曲风',
      '中频占比',
      'B 调整 dB',
      'C 调整 dB',
      '正拍反差 dB',
      '强正拍占比',
      'v19',
      'B',
      'C'
    ]),
    row(Array(10).fill('---'))
  )
  for (const { b, c, original, balanced: scoreB, guarded: scoreC } of pairedRows(
    balanced,
    guarded
  )) {
    const contrast = c.contrast
    lines.push(
      row([
        c.sha256.slice(0, 10),
        c.genre.replace(/[\r\n|\\<>\[\]*_\x60]/g, ' '),
        (100 * c.level.share).toFixed(1) + '%',
        signed(-b.level.reductionDb),
        signed(-c.level.reductionDb),
        contrast ? signed(contrast.pulseDb) : '—',
        contrast ? (100 * contrast.alignedFraction).toFixed(1) + '%' : '—',
        original,
        scoreB,
        scoreC
      ])
    )
  }
  lines.push(
    '',
    '这些测量直接使用原始音频和保存的拍网格。低频可能来自底鼓或贝斯，反拍、切分和拍点误差都会影响结果。正拍反差不等同于曲目的整体能量。各对可能共享同一首录音，不能把反转数量当作独立听感判断。',
    ''
  )
  return lines.join('\n')
}
