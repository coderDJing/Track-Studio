import type { ISongInfo } from 'src/types/globals'
import {
  getSetAutoOrderEnergy,
  isSetOrderOctaveGap,
  toSetAutoOrderSong,
  type SetAutoOrderSong
} from '@shared/setAutoOrder'
import { getKeyDisplayText, isHarmonicMixCompatible, normalizeCamelotKey } from '@shared/keyDisplay'

export const flowMetrics = ['energy', 'drivingScore', 'highEnergyCoverageScore'] as const
export type FlowMetric = (typeof flowMetrics)[number]
export type FlowSong = ISongInfo | SetAutoOrderSong

function readTempo(song: SetAutoOrderSong, previous?: number) {
  const dynamic = !!song.dynamicBpms
  const values = (song.dynamicBpms ?? [song.bpm]).filter(
    (n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
  )
  if (!values.length) return
  const low = Math.min(...values)
  const high = Math.max(...values)
  // 与排歌的倍半速容差一致。只对固定 BPM 换算一次，防止倍数沿歌单累积。
  const fold =
    !dynamic && previous && isSetOrderOctaveGap(Math.abs(Math.log2(low) - Math.log2(previous)))
  const factor = fold ? (low < previous ? 2 : 0.5) : 1
  const mark = factor === 2 ? '×2' : factor === 0.5 ? '÷2' : ''
  const bpm = low * factor
  const text = String(Number(bpm.toFixed(2)))
  const raw = song.bpmDisplay || values.join(' → ')
  return {
    low: bpm,
    high: high * factor,
    dynamic,
    mark,
    label: dynamic ? '↕' : mark ? mark + '→' + text : text,
    detail: mark ? raw + ' ' + mark + ' → ' + text : raw
  }
}

export function readFlow(
  songs: readonly FlowSong[],
  metric: FlowMetric,
  equivalent: boolean,
  style: 'Classic' | 'Camelot'
) {
  let previousBpm: number | undefined
  let previousKey = ''
  return songs.map((source) => {
    const song = 'filePath' in source ? toSetAutoOrderSong(source, source.setItemId ?? '') : source
    const available = !song.fileMissing && !song.neteasePendingDownload
    const energy = getSetAutoOrderEnergy(song)
    const value = metric === 'energy' ? energy : song.energyAnalysis?.[metric]
    const score = energy !== undefined && Number.isFinite(value) ? value : undefined
    const version = song.energyAlgorithmVersion
    const tempo = available ? readTempo(song, equivalent ? previousBpm : undefined) : undefined
    const key = available ? normalizeCamelotKey(song.key ?? '') : ''
    const harmonic = key && previousKey ? isHarmonicMixCompatible(previousKey, key) : undefined
    previousBpm = tempo?.dynamic ? undefined : tempo?.low
    previousKey = key
    return {
      id: song.setItemId,
      title: [song.title, song.artist].filter(Boolean).join(' · '),
      key: key ? getKeyDisplayText(song.key ?? '', style) : '',
      harmonic,
      score,
      version: version && Number.isInteger(version) && version > 0 ? version : undefined,
      tempo
    }
  })
}
type Point = ReturnType<typeof readFlow>[number]

export function flowIndex(x: number, width: number, count: number) {
  if (!count || width <= 0) return -1
  return Math.min(count - 1, Math.max(0, Math.floor((x / width) * count)))
}

export function flowBlocks(songs: readonly FlowSong[], blockIds?: ReadonlyMap<string, string>) {
  const spans: { start: number; end: number; id: string }[] = []
  songs.forEach((song, index) => {
    const id = blockIds
      ? blockIds.get(song.setItemId ?? '')
      : 'orderBlockId' in song
        ? song.orderBlockId
        : ''
    if (!id) return
    const last = spans.at(-1)
    if (last && last.id === id && last.end === index) last.end++
    else spans.push({ start: index, end: index + 1, id })
  })
  return spans
}

// 统一使用实际像素坐标，每条曲线合成一条路径，长 SET 不为每首歌创建 DOM。
const px = (n: number) => Math.round(n * 100) / 100
export function flowGeometry(points: Point[], original: Point[], width: number) {
  const step = width / Math.max(1, points.length)
  let min = Infinity
  let max = -Infinity
  for (const list of [points, original]) {
    for (const { tempo } of list) {
      if (!tempo) continue
      min = Math.min(min, tempo.low)
      max = Math.max(max, tempo.high)
    }
  }
  const tempoY = (bpm: number) => px(71 - ((bpm - (max + min) / 2) * 16) / Math.max(8, max - min))
  const energyY = (value: number) => px(47 - value * 0.28)
  const paths = (rows: Point[]) => {
    let energy = ''
    let fill = ''
    let tempo = ''
    let range = ''
    rows.forEach((point, index) => {
      const previous = rows[index - 1]
      const x = px(index * step)
      const right = px((index + 1) * step)
      if (point.score !== undefined) {
        const y = energyY(point.score)
        const join =
          previous?.score !== undefined && point.version && previous.version === point.version
        energy += (join ? 'V' + y : 'M' + x + ' ' + y) + 'H' + right
        fill += 'M' + x + ' 49V' + y + 'H' + right + 'V49Z'
      }
      if (point.tempo) {
        const { low, high, dynamic } = point.tempo
        if (dynamic) {
          const y = tempoY(high)
          range +=
            'M' + x + ' ' + y + 'H' + right + 'V' + Math.max(y + 2, tempoY(low)) + 'H' + x + 'Z'
        } else {
          const y = tempoY(low)
          const join = previous?.tempo && !previous.tempo.dynamic
          tempo += (join ? 'V' + y : 'M' + x + ' ' + y) + 'H' + right
        }
      }
    })
    return { energy, fill, tempo, range }
  }
  const labels: { x: number; point: Point; energyY: number; tempoY: number }[] = []
  let grid = ''
  let matches = ''
  let changes = ''
  points.forEach((point, i) => {
    const x = px(step * i)
    if (i && step >= 12) grid += 'M' + x + ' 9V102'
    if (point.harmonic !== undefined) {
      const bar = 'M' + x + ' 93H' + px(step * (i + 1))
      if (point.harmonic) matches += bar
      else changes += bar
    }
    if (step >= 26) {
      labels.push({
        x: px(x + step / 2),
        point,
        energyY: energyY(point.score ?? 0) - 4,
        tempoY: point.tempo ? tempoY(point.tempo.high) - 4 : 0
      })
    }
  })
  return { step, grid, matches, changes, labels, current: paths(points), original: paths(original) }
}
