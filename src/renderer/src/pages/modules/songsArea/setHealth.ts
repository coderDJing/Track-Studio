import type { ISongInfo } from 'src/types/globals'
import type { ManualAnalysisTargets } from '@shared/trackReanalysisSelection'
import {
  hasRequiredSongStructureAnalysis,
  hasUsableKeyAnalysis,
  resolveUsableSongBeatGrid
} from '@shared/songAnalysisCompleteness'
import { getSetAutoOrderEnergy, toSetAutoOrderSong } from '@shared/setAutoOrder'
import { diagnoseSetTransitions } from '@shared/setTransitions'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import { resolveBeatGridQualityBadge } from '@renderer/utils/beatGridQualityDisplay'
import { analysisFilePath, isAnalysisLocked } from '@renderer/utils/analysisLockState'

export const healthCategories = ['files', 'duplicate', 'analysis', 'tempo'] as const
export type HealthCategory = (typeof healthCategories)[number]
type AnalysisField = 'BeatGrid' | 'Key' | 'Energy' | 'Structure' | 'Waveform'
export type HealthRow = {
  id: string
  position: number
  name: string
  filePath: string
  files?: 'missing' | 'pending' | 'failed'
  duplicate?: number
  analysis?: { fields: AnalysisField[]; locked: boolean }
  tempo?: { review?: string; gap?: { from: string; to: string } }
}

type HealthScan = {
  songListUUID: string
  scanData: ISongInfo[]
  missingWaveformItemIds: string[]
}

export async function checkSetHealth(uuid: string) {
  const scan: HealthScan = await window.electron.ipcRenderer.invoke('setList:load-items', uuid, {
    requireComplete: true,
    healthCheck: true
  })
  if (
    scan?.songListUUID !== uuid ||
    !Array.isArray(scan.scanData) ||
    !Array.isArray(scan.missingWaveformItemIds)
  ) {
    throw new Error('Incomplete SET health scan')
  }
  return buildSetHealthReport(scan.scanData, new Set(scan.missingWaveformItemIds))
}

// 输入是数据库中的完整曲序。占位与缺失文件保留位置，不能跨过它们比较前后两首。
export function buildSetHealthReport(
  songs: readonly ISongInfo[],
  missingWaveforms: ReadonlySet<string>
) {
  const seenIds = new Set<string>()
  const firstPosition = new Map<string, number>()
  const rows: HealthRow[] = []
  const counts = { files: 0, duplicate: 0, analysis: 0, tempo: 0 }
  const tracks = songs.map((song, index) => {
    const id = song.setItemId
    if (!id || seenIds.has(id)) throw new Error('Invalid SET item identity')
    seenIds.add(id)
    const position = index + 1
    const name = song.title?.trim()
      ? [song.artist, song.title].filter(Boolean).join(' – ')
      : song.fileName || song.filePath
    const row: HealthRow = { id, position, name, filePath: song.filePath }
    rows.push(row)
    // QQ 与网易云的 SET 下载占位都由主进程标记为 neteasePendingDownload。
    if (song.neteasePendingDownload) {
      row.files = song.neteasePendingStatus === 'failed' ? 'failed' : 'pending'
      return toSetAutoOrderSong(song, id)
    }
    const path = rendererFilePathKey(song.filePath)
    if (path) {
      const first = firstPosition.get(path)
      if (first) row.duplicate = first
      else firstPosition.set(path, position)
    }
    if (song.fileMissing || !path) {
      row.files = 'missing'
      return toSetAutoOrderSong({ ...song, fileMissing: true }, id)
    }

    const grid = resolveUsableSongBeatGrid(song)
    // 没有可用网格时，旧标签中的单个 BPM 不能作为速度跳变的依据。
    const track = toSetAutoOrderSong(
      grid.kind === 'grid' ? song : { ...song, beatGridMap: undefined, bpm: undefined },
      id
    )
    const fields: AnalysisField[] = []
    if (grid.kind === 'missing') fields.push('BeatGrid')
    if (!hasUsableKeyAnalysis(song)) fields.push('Key')
    if (grid.kind !== 'no-bpm' && getSetAutoOrderEnergy(track) === undefined) fields.push('Energy')
    if (grid.kind === 'grid') {
      if (!hasRequiredSongStructureAnalysis(song)) fields.push('Structure')
      const badge = resolveBeatGridQualityBadge(song)
      if (badge) row.tempo = { review: badge.detailText }
    }
    if (missingWaveforms.has(id)) fields.push('Waveform')
    if (fields.length) row.analysis = { fields, locked: isAnalysisLocked(analysisFilePath(song)) }
    return track
  })
  const transitions = diagnoseSetTransitions(tracks)
  const issues = rows.filter((row, index) => {
    const pair = transitions[index]
    if (pair?.tempo === 'gap' && pair.from.bpmDisplay && pair.to.bpmDisplay) {
      row.tempo = {
        ...row.tempo,
        gap: { from: pair.from.bpmDisplay, to: pair.to.bpmDisplay }
      }
    }
    const categories = healthCategories.filter((category) => row[category] !== undefined)
    for (const category of categories) counts[category]++
    return categories.length > 0
  })
  return { total: songs.length, issues, counts }
}

export type SetHealthReport = ReturnType<typeof buildSetHealthReport>

export type SetAnalysisFile = { filePath: string; targets: ManualAnalysisTargets }

// 同一文件可能以多个 SET 条目出现，例如只有一个来源缺波形。合并目标，不重复提交。
export function planSetAnalysis(issues: readonly HealthRow[]) {
  const files = new Map<string, SetAnalysisFile>()
  for (const row of issues) {
    if (!row.analysis || row.analysis.locked || row.files) continue
    const filePath = analysisFilePath(row)
    if (!filePath || isAnalysisLocked(filePath)) continue
    const key = rendererFilePathKey(filePath)
    const file = files.get(key) ?? {
      filePath,
      targets: { key: false, bpm: false, energy: false, structure: false, waveform: false }
    }
    const { fields } = row.analysis
    file.targets.key ||= fields.includes('Key')
    file.targets.bpm ||= fields.includes('BeatGrid')
    file.targets.energy ||= fields.includes('Energy')
    file.targets.waveform ||= fields.includes('Waveform')
    // 缺网格时无法判断段落。由队列在网格就绪后补段落，避免需要用户再点一次。
    file.targets.structure ||= fields.includes('Structure') || file.targets.bpm
    files.set(key, file)
  }
  return files
}
