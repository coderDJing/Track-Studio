import type { EnergyAudit, EnergyAuditTrack } from './songEnergyAudit'
import type { EnergyControls } from './songEnergyAuditControls'

export const conditions = {
  minus12Db: '整体 −12 dB',
  padding: '前置 16 拍静音',
  minusOneBpm: '网格 −1 BPM',
  plusOneBpm: '网格 +1 BPM',
  halfTempo: '网格半速',
  doubleTempo: '网格倍速',
  dip6Db: '中间 32 拍 −6 dB',
  kickCut: '削弱正拍低频',
  lowCut: '削弱低频',
  highCut: '削弱高频',
  speedMinus5Pct: '音频减速 5%',
  speedPlus5Pct: '音频加速 5%'
}

type Condition = keyof typeof conditions
type Metric = keyof EnergyControls['observations'][string]
const keys = Object.keys(conditions) as Condition[]
const round = (value: number) => Number(value.toFixed(2))
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length
const signed = (value: number) => (round(value) > 0 ? '+' : '') + round(value)

export const distribution = (values: number[]) => {
  if (!values.length || values.some((v) => !Number.isFinite(v))) throw new Error('分数为空或无效')
  const sorted = [...values].sort((a, b) => a - b)
  const quantile = (q: number) => {
    const i = (sorted.length - 1) * q
    return round(sorted[Math.floor(i)] + (i % 1) * (sorted[Math.ceil(i)] - sorted[Math.floor(i)]))
  }
  return {
    count: values.length,
    min: sorted[0],
    p10: quantile(0.1),
    median: quantile(0.5),
    p90: quantile(0.9),
    max: sorted[sorted.length - 1],
    unique: new Set(values).size
  }
}

// Count each unordered pair once, including ties. Use buckets for integer scores.
export const energyPairs = (values: number[]) => {
  const frequencies = new Map<number, number>()
  let tied = 0
  let close = 0
  for (const value of values) {
    if (!Number.isInteger(value) || value < 0 || value > 100) throw new Error('能量分无效')
    tied += frequencies.get(value) ?? 0
    for (let d = -2; d <= 2; d++) close += frequencies.get(value + d) ?? 0
    frequencies.set(value, (frequencies.get(value) ?? 0) + 1)
  }
  return { total: (values.length * (values.length - 1)) / 2, tied, close }
}

export function changeSummary(changes: number[]) {
  const absolute = distribution(changes.map(Math.abs))
  return {
    count: changes.length,
    mean: round(mean(changes)),
    median: distribution(changes).median,
    up: changes.filter((v) => v > 0).length,
    same: changes.filter((v) => v === 0).length,
    down: changes.filter((v) => v < 0).length,
    meanAbs: round(mean(changes.map(Math.abs))),
    p90Abs: absolute.p90,
    maxAbs: absolute.max
  }
}

export function controlSummary(clips: EnergyControls[], condition: Condition, metric: Metric) {
  const measure = (version: 'observations' | 'previous') =>
    changeSummary(
      clips.map((clip) => {
        const scores = clip[version]
        return scores[condition][metric] - scores.baseline[metric]
      })
    )
  return { v18: measure('previous'), v19: measure('observations') }
}

const printable = (value: string) =>
  value.replace(/[\r\n]+/g, ' ').replace(/[\\|<>\[\]*_\x60]/g, (c) => '&#' + c.charCodeAt(0) + ';')
const row = (cells: Array<string | number>) => '| ' + cells.join(' | ') + ' |'
const table = (head: string[]) => [row(head), row(head.map(() => '---'))]
const direction = (summary: ReturnType<typeof changeSummary>) =>
  [summary.down, summary.same, summary.up].join(' / ')

function fullReport(tracks: EnergyAuditTrack[]) {
  const lines = [
    '## 整曲区分度',
    '',
    ...table([
      '版本与指标',
      '最小',
      'P10',
      '中位数',
      'P90',
      '最大',
      '不同分值数',
      '同分对数',
      '相差 ≤2 分对数'
    ])
  ]
  const metrics = {
    energy: '总能量',
    drivingScore: '推动感',
    grooveScore: '律动',
    dancefloorScore: '舞池',
    confidence: '置信度'
  }
  for (const key of Object.keys(metrics) as (keyof typeof metrics)[]) {
    for (const version of ['v18', 'v19'] as const) {
      const values = tracks.map((t) => t[version][key]).filter((v): v is number => v !== undefined)
      if (!values.length) continue
      const d = distribution(values)
      const p = energyPairs(values)
      lines.push(
        row([
          version + ' ' + metrics[key],
          d.min,
          d.p10,
          d.median,
          d.p90,
          d.max,
          d.unique,
          p.total ? p.tied + '/' + p.total : '—',
          p.total ? p.close + '/' + p.total : '—'
        ])
      )
    }
  }
  lines.push(
    '',
    '每两首曲目只比较一次。相差不超过 2 分的统计包含同分。置信度是模型输出，未用人工听感校准。',
    '',
    ...table(['曲风标签', '曲目数', 'BPM 范围', 'v18 能量中位数', 'v19 能量中位数', 'v19 能量范围'])
  )
  const groups = new Map<string, EnergyAuditTrack[]>()
  for (const t of tracks) {
    if (!groups.has(t.genre)) groups.set(t.genre, [])
    groups.get(t.genre)?.push(t)
  }
  for (const [genre, group] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    const bpm = distribution(group.map((t) => t.bpm))
    const current = distribution(group.map((t) => t.v19.energy))
    lines.push(
      row([
        printable(genre),
        group.length,
        bpm.min + '–' + bpm.max,
        distribution(group.map((t) => t.v18.energy)).median,
        current.median,
        current.min + '–' + current.max
      ])
    )
  }
  lines.push('', '曲风取自本地标签，各组样本量和 BPM 范围不同。组间分差不能证明曲风偏差。')
  return lines
}

type Paired = EnergyAuditTrack & { lowCut: NonNullable<EnergyAuditTrack['lowCut']> }

function bassReport(all: EnergyAuditTrack[]) {
  const tracks = all.filter((t): t is Paired => t.lowCut != null)
  if (!tracks.length) return ['## 整曲削弱低频', '', '没有成对完成的整曲低频对照。']
  const lines = [
    '## 整曲削弱低频',
    '',
    '将 150 Hz 低通分量衰减 12 dB，再走完整响度归一化和打分流程。分差取处理后减原曲。完成 ' +
      tracks.length +
      ' / ' +
      all.length +
      ' 首。',
    '',
    ...table([
      '版本',
      '能量下降 / 不变 / 上升',
      '平均分差',
      '中位分差',
      '绝对分差 P90',
      '最大绝对分差'
    ])
  ]
  for (const v of ['v18', 'v19'] as const) {
    const deltas = changeSummary(tracks.map((t) => t.lowCut[v].energy - t[v].energy))
    lines.push(
      row([
        v,
        direction(deltas),
        signed(deltas.mean),
        signed(deltas.median),
        deltas.p90Abs,
        deltas.maxAbs
      ])
    )
  }
  const fixed = tracks.filter(
    (t): t is Paired & { fixedGainEnergy: number } => t.fixedGainEnergy != null
  )
  if (fixed.length) {
    const deltas = changeSummary(fixed.map((t) => t.fixedGainEnergy - t.v19.energy))
    const gainEffect = changeSummary(fixed.map((t) => t.lowCut.v19.energy - t.fixedGainEnergy))
    lines.push(
      row([
        'v19 固定原曲增益',
        direction(deltas),
        signed(deltas.mean),
        signed(deltas.median),
        deltas.p90Abs,
        deltas.maxAbs
      ]),
      '',
      '额外对照保留原曲的归一化增益，只替换音频的低频分量。对这 ' +
        fixed.length +
        ' 首曲目，重新归一化相对固定增益的平均影响为 ' +
        signed(gainEffect.mean) +
        ' 分。此项只用于定位算法响应。'
    )
  }
  const parts = {
    structural: '结构',
    sustained: '持续能量',
    dancefloor: '舞池',
    rhythmic: '节奏',
    driving: '推动感',
    impact: '节奏回归'
  }
  const names = Object.keys(parts) as (keyof typeof parts)[]
  const explained = tracks.filter((t) => t.v19.contributions && t.lowCut.v19.contributions)
  if (explained.length) {
    lines.push(
      '',
      'v19 各项对总分的平均贡献变化，单位为加权后的分值。总分最后取整。',
      '',
      ...table(['曲目', '数量', ...Object.values(parts)])
    )
    for (const [label, group] of [
      ['全部有分项的曲目', explained],
      ['其中总分上升', explained.filter((t) => t.lowCut.v19.energy > t.v19.energy)]
    ] as const) {
      if (!group.length || (group !== explained && group.length === explained.length)) continue
      lines.push(
        row([
          label,
          group.length,
          ...names.map((key) =>
            signed(
              mean(
                group.map(
                  (t) =>
                    (t.lowCut.v19.contributions?.[key] ?? 0) - (t.v19.contributions?.[key] ?? 0)
                )
              )
            )
          )
        ])
      )
    }
  }
  return lines
}

function clipReport(clips: EnergyControls[]) {
  const lines = [
    '## 片段对照',
    '',
    '每首足够长的曲目按时长三等分，各取居中的 128 拍。较短的曲目只取一段。所有变化都与同一片段的原始版本配对。',
    '',
    '整体增益、开头留白和网格偏移主要检验稳定性。频带和变速实验检验响应方向，不预设每首都必须升分或降分。',
    '',
    ...table([
      '条件',
      'v18 平均绝对分差',
      'v19 平均绝对分差',
      'v19 绝对分差 P90',
      'v19 最大绝对分差',
      'v19 降 / 平 / 升'
    ])
  ]
  for (const key of keys) {
    const { v18, v19 } = controlSummary(clips, key, 'energy')
    lines.push(
      row([conditions[key], v18.meanAbs, v19.meanAbs, v19.p90Abs, v19.maxAbs, direction(v19)])
    )
  }
  lines.push(
    '',
    '### v19 各维度平均变化',
    '',
    ...table(['条件', '总能量', '推动感', '律动', '舞池', '底鼓证据', '置信度'])
  )
  const metrics: Metric[] = ['energy', 'drive', 'groove', 'floor', 'kick', 'confidence']
  for (const key of keys) {
    lines.push(
      row([
        conditions[key],
        ...metrics.map((metric) => signed(controlSummary(clips, key, metric).v19.mean))
      ])
    )
  }
  lines.push(
    '',
    '正拍低频实验只削弱拍点附近的低频，可能同时影响贝斯。高频实验将 4.5 kHz 低通以外的分量衰减 12 dB。网格实验保持音频不变，音频变速实验同步调整网格且会变调。'
  )
  return lines
}

function largestShifts(tracks: EnergyAuditTrack[]) {
  const candidates = tracks.flatMap((track) =>
    track.clips.map((clip) => ({ id: track.sha256.slice(0, 10), clip }))
  )
  const lines = [
    '### 变化最大的片段',
    '',
    '每个条件列出 v19 绝对分差最大的一个片段。分差相同取第一条，没有变化的条件略去。起点为原曲中的秒数。',
    '',
    ...table(['条件', '编号', '起点（秒）', '原始分', '处理后', '总分变化', '置信度变化'])
  ]
  for (const key of keys) {
    const shift = ({ clip }: (typeof candidates)[number]) => {
      const scores = clip.observations
      return scores[key].energy - scores.baseline.energy
    }
    const worst = candidates.reduce((a, b) => (Math.abs(shift(b)) > Math.abs(shift(a)) ? b : a))
    if (!shift(worst)) continue
    const { startSec, observations } = worst.clip
    lines.push(
      row([
        conditions[key],
        worst.id,
        round(startSec),
        observations.baseline.energy,
        observations[key].energy,
        signed(shift(worst)),
        signed(observations[key].confidence - observations.baseline.confidence)
      ])
    )
  }
  return lines
}

const skipNames: Record<string, string> = {
  outOfScope: '非评测目录',
  staleOrMissing: '文件缺失或已变化',
  invalidCache: '缓存无效',
  invalidGrid: '网格缺失或超出范围',
  invalidOffset: '动态网格时间偏移无效',
  invalidDynamicGrid: '动态网格转换失败',
  duplicateFile: '文件重复',
  duplicateFileOtherGrid: '文件重复且网格不同',
  duplicatePcm: '解码音频重复',
  changedDuringRead: '读取期间文件变化',
  over20Minutes: '超过 20 分钟',
  unreadable: '文件不可读',
  unscored: '解码或原曲评分失败'
}

export function reportEnergyAudit({ tracks, inventory }: EnergyAudit) {
  const clips = tracks.flatMap((t) => t.clips)
  const withClips = tracks.filter((t) => t.clips.length).length
  const dynamic = tracks.filter((t) => t.dynamic).length
  const missing = tracks.reduce((sum, t) => sum + t.missing, 0)
  const counts = Object.entries(inventory.skipped).map(
    ([key, count]) => (skipNames[key] ?? key) + ' × ' + count
  )
  const delta = (t: EnergyAuditTrack) => (t.lowCut ? t.lowCut.v19.energy - t.v19.energy : -Infinity)
  const flagged = [...tracks].sort((a, b) => delta(b) - delta(a))
  const lines = [
    '# FRKB 能量分析 · v18 与 v19',
    '',
    '对 ' +
      tracks.length +
      ' 首去重音频重算整曲得分。' +
      withClips +
      ' 首提供了 ' +
      clips.length +
      ' 个片段，每段进行 ' +
      keys.length +
      ' 种干预，合计 ' +
      clips.length * keys.length +
      ' 次配对对照。两个版本使用同一份 32 kHz 单声道音频。',
    '',
    '**这些对照衡量稳定性和响应方向。没有人工听感真值，不能据此估算准确率，同曲片段也不独立。**',
    '',
    '扫描 ' +
      inventory.scanned +
      ' / ' +
      inventory.rows +
      ' 条缓存记录。按文件 SHA-256 和解码 PCM SHA-256 依次去重。重复文件保留按曲库路径排序后首个可用网格。',
    '',
    '跳过的记录为 ' +
      (counts.join('，') || '0') +
      '。动态网格只评整曲，共 ' +
      dynamic +
      ' 首。未取得完整对照的片段有 ' +
      missing +
      ' 个。',
    '',
    ...fullReport(tracks),
    '',
    ...bassReport(tracks),
    '',
    ...(clips.length ? [...clipReport(clips), '', ...largestShifts(tracks), ''] : []),
    '## 整曲复查清单',
    '',
    '按削弱低频后的 v19 总分变化降序排列。编号为文件 SHA-256 前 10 位，完整标识和片段起点在同目录 scores.json 中。',
    '',
    ...table(['编号', '曲目', 'v18', 'v19', 'v19 削低频后', '总分变化', '片段数']),
    ...flagged.map((t) =>
      row([
        t.sha256.slice(0, 10),
        printable(t.label),
        t.v18.energy,
        t.v19.energy,
        t.lowCut?.v19.energy ?? '—',
        t.lowCut ? signed(delta(t)) : '—',
        t.clips.length
      ])
    ),
    ''
  ]
  return lines.join('\n')
}
