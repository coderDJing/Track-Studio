import { sameRendererFilePath, rendererFilePathKey } from '@renderer/utils/filePathComparison'
import { collectNeteaseSongPathAliases, neteaseSongMatchesPath } from '@shared/netease'

import { computed, shallowReactive, type Ref } from 'vue'
import type { ISongInfo } from '../../../../../../types/globals'
import {
  hasRequiredSongEnergyAnalysis,
  hasRequiredSongStructureAnalysis,
  hasUsableKeyAnalysis,
  hasUsableSongBeatGridAnalysis
} from '@shared/songAnalysisCompleteness'
import {
  normalizeDynamicGridPublicProgress,
  type DynamicGridPublicProgress
} from '@shared/dynamicGridProgress'

type AnalysisStage =
  | 'job-received'
  | 'decode-start'
  | 'decode-done'
  | 'analyze-start'
  | 'analyze-done'
  | 'waveform-start'
  | 'waveform-done'
  | 'job-done'
  | 'job-error'

export type StageUpdatePayload = {
  filePath: string
  stage: AnalysisStage
  needsKey?: boolean
  needsBpm?: boolean
  needsWaveform?: boolean
  needsStructure?: boolean
  /** 主进程归一化后的 Dynamic 子阶段进度；非法值回退旧行为。 */
  dynamicGrid?: unknown
}

// 每个阶段的基础权重
const PHASE_WEIGHTS = {
  decode: 20,
  analyze: 40,
  waveform: 40
}

const normalizePath = (value: string) => rendererFilePathKey(String(value || ''))

const computePercent = (
  stage: AnalysisStage,
  needsKey?: boolean,
  needsBpm?: boolean,
  needsWaveform?: boolean,
  needsStructure?: boolean
): number => {
  const needsAnalysis = needsKey === true || needsBpm === true
  const needsWave = needsWaveform === true || needsStructure === true

  // 计算需要的阶段权重总和
  let totalWeight = PHASE_WEIGHTS.decode // 解码总是需要的
  if (needsAnalysis) totalWeight += PHASE_WEIGHTS.analyze
  if (needsWave) totalWeight += PHASE_WEIGHTS.waveform
  if (totalWeight <= 0) return 0

  // 计算当前阶段完成后的累计百分比
  const decodeWeight = PHASE_WEIGHTS.decode / totalWeight
  const analyzeWeight = needsAnalysis ? PHASE_WEIGHTS.analyze / totalWeight : 0
  const waveformWeight = needsWave ? PHASE_WEIGHTS.waveform / totalWeight : 0

  switch (stage) {
    case 'job-received':
      return 0
    case 'decode-start':
      // 动画目标：解码阶段结束时的百分比
      return Math.round(decodeWeight * 100)
    case 'decode-done':
      return Math.round(decodeWeight * 100)
    case 'analyze-start':
      // 动画目标：分析阶段结束时的百分比
      return Math.round((decodeWeight + analyzeWeight) * 100)
    case 'analyze-done':
      return Math.round((decodeWeight + analyzeWeight) * 100)
    case 'waveform-start':
      // 动画目标：波形阶段结束时的百分比
      return Math.round((decodeWeight + analyzeWeight + waveformWeight) * 100)
    case 'waveform-done':
      return Math.round((decodeWeight + analyzeWeight + waveformWeight) * 100)
    case 'job-done':
      return 100
    case 'job-error':
      return 0
    default:
      return 0
  }
}

const isDisplayableProgressEntry = <T extends { stage: AnalysisStage; displayPercent: number }>(
  entry?: T | null
): entry is T => Boolean(entry && entry.stage !== 'job-received' && entry.displayPercent > 0)

/**
 * Dynamic 全曲扫描进度：按真实窗口完成比例推进，阶段之间保留合理区间。
 * fit/persist 只做收尾，保存前最高 99，只有 job-done 才到 100。
 */
const DYNAMIC_PROGRESS_RANGES = {
  scan: { start: 5, end: 55 },
  refine: { start: 55, end: 85 },
  fit: { start: 85, end: 92 },
  persist: { start: 92, end: 99 }
} as const

export const computeDynamicGridAnalysisPercent = (progress: DynamicGridPublicProgress): number => {
  if (progress.phase === 'fit') return DYNAMIC_PROGRESS_RANGES.fit.end - 4
  if (progress.phase === 'persist') return DYNAMIC_PROGRESS_RANGES.persist.end - 1
  const range = DYNAMIC_PROGRESS_RANGES[progress.phase]
  const totalWindows = progress.totalWindows
  const completedWindows = progress.completedWindows
  if (
    typeof totalWindows !== 'number' ||
    totalWindows <= 0 ||
    typeof completedWindows !== 'number'
  ) {
    return range.start
  }
  const ratio = Math.max(0, Math.min(1, completedWindows / totalWindows))
  return range.start + (range.end - range.start) * ratio
}

// 阶段内平滑过渡：估算每个阶段的持续时间（ms）
const PHASE_DURATION_MS = {
  decode: 3000,
  analyze: 8000,
  waveform: 6000
}

const STAGE_TO_PHASE: Record<string, keyof typeof PHASE_DURATION_MS | null> = {
  'job-received': null,
  'decode-start': 'decode',
  'decode-done': null,
  'analyze-start': 'analyze',
  'analyze-done': null,
  'waveform-start': 'waveform',
  'waveform-done': null,
  'job-done': null,
  'job-error': null
}

type ProgressEntry = {
  stage: AnalysisStage
  percent: number
  displayPercent: number
  needsKey?: boolean
  needsBpm?: boolean
  needsWaveform?: boolean
  needsStructure?: boolean
  isDynamic?: boolean
  dynamicGrid?: DynamicGridPublicProgress
}

// 模块级细粒度响应式状态，按归一化路径单独订阅，避免单首更新触发整张列表重渲染
const progressMap = shallowReactive(new Map<string, ProgressEntry>())

// 每首歌的平滑动画 timer
const animTimers = new Map<string, ReturnType<typeof setInterval>>()

const stopAnimTimer = (filePath: string) => {
  const timer = animTimers.get(filePath)
  if (timer) {
    clearInterval(timer)
    animTimers.delete(filePath)
  }
}

const startAnimTimer = (filePath: string, entry: ProgressEntry, phaseDurationMs: number) => {
  stopAnimTimer(filePath)
  if (entry.displayPercent >= entry.percent) return

  // 每 200ms 更新一次，每次增加一小步
  const intervalMs = 200
  const totalSteps = Math.ceil(phaseDurationMs / intervalMs)
  const startPercent = entry.displayPercent
  const remaining = entry.percent - startPercent
  let elapsedSteps = 0

  const timer = setInterval(() => {
    const current = progressMap.get(filePath)
    if (!current) {
      stopAnimTimer(filePath)
      return
    }
    elapsedSteps++
    const nextDisplayPercent =
      elapsedSteps >= totalSteps
        ? entry.percent
        : startPercent + remaining * (elapsedSteps / totalSteps)
    progressMap.set(filePath, {
      ...current,
      displayPercent: nextDisplayPercent
    })
    if (elapsedSteps >= totalSteps) stopAnimTimer(filePath)
  }, intervalMs)
  animTimers.set(filePath, timer)
}

export const applyAnalysisStageUpdate = (payload: StageUpdatePayload) => {
  const filePath = normalizePath(payload.filePath)
  if (!filePath) return

  // 终态：从 map 中移除
  if (payload.stage === 'job-done' || payload.stage === 'job-error') {
    stopAnimTimer(filePath)
    progressMap.delete(filePath)
    return
  }

  const existing = progressMap.get(filePath)
  const dynamicGrid = normalizeDynamicGridPublicProgress(payload.dynamicGrid)
  // 一旦确认是 Dynamic 任务，后续没有 dynamicGrid 的阶段也不能回到固定假动画。
  if (dynamicGrid || existing?.isDynamic === true) {
    const target = dynamicGrid
      ? computeDynamicGridAnalysisPercent(dynamicGrid)
      : (existing?.percent ?? 0)
    const bounded = Math.min(99, Math.max(0, target))
    // 精扫窗口总量增长时比例可能回退，显示值只前进不后退。
    const displayPercent = Math.max(existing?.displayPercent ?? 0, bounded)
    stopAnimTimer(filePath)
    progressMap.set(filePath, {
      stage: payload.stage,
      percent: displayPercent,
      displayPercent,
      needsKey: payload.needsKey,
      needsBpm: payload.needsBpm,
      needsWaveform: payload.needsWaveform,
      needsStructure: payload.needsStructure,
      isDynamic: true,
      dynamicGrid: dynamicGrid ?? existing?.dynamicGrid
    })
    return
  }

  const percent = computePercent(
    payload.stage,
    payload.needsKey,
    payload.needsBpm,
    payload.needsWaveform,
    payload.needsStructure
  )
  const phase = STAGE_TO_PHASE[payload.stage]

  // 阶段开始事件：从当前显示值开始，向目标值平滑过渡
  if (phase && payload.stage.endsWith('-start')) {
    const startPercent = existing?.displayPercent ?? percent
    const entry: ProgressEntry = {
      stage: payload.stage,
      percent,
      displayPercent: startPercent,
      needsKey: payload.needsKey,
      needsBpm: payload.needsBpm,
      needsWaveform: payload.needsWaveform,
      needsStructure: payload.needsStructure
    }
    progressMap.set(filePath, entry)
    startAnimTimer(filePath, entry, PHASE_DURATION_MS[phase])
  } else {
    // 阶段完成事件：跳到目标值，停止动画
    stopAnimTimer(filePath)
    const entry: ProgressEntry = {
      stage: payload.stage,
      percent,
      displayPercent: percent,
      needsKey: payload.needsKey,
      needsBpm: payload.needsBpm,
      needsWaveform: payload.needsWaveform,
      needsStructure: payload.needsStructure
    }
    progressMap.set(filePath, entry)
  }
}

// 模块加载时自动绑定 IPC listener，生命周期跟随 renderer 进程
const bindIpcListener = () => {
  if (typeof window === 'undefined' || !window.electron?.ipcRenderer) return
  window.electron.ipcRenderer.on(
    'key-analysis:stage-update',
    (_event: unknown, payload: StageUpdatePayload) => {
      applyAnalysisStageUpdate(payload)
    }
  )
}
bindIpcListener()

export const hasCompleteKeyAnalysis = (song: ISongInfo | undefined): boolean => {
  if (!song) return false
  return (
    hasRequiredSongEnergyAnalysis(song) &&
    hasUsableKeyAnalysis(song) &&
    hasUsableSongBeatGridAnalysis(song)
  )
}

const resolveProgressEntryForSong = (song: ISongInfo | null | undefined) => {
  if (!song) return undefined
  for (const alias of collectNeteaseSongPathAliases(song)) {
    const normalized = normalizePath(alias)
    if (!normalized) continue
    const entry = progressMap.get(normalized)
    if (isDisplayableProgressEntry(entry)) return entry
  }
  return undefined
}

export const getSongAnalysisProgress = (song: ISongInfo | null | undefined): number | null => {
  const entry = resolveProgressEntryForSong(song)
  return isDisplayableProgressEntry(entry) ? Math.round(entry.displayPercent) : null
}

export const getSongAnalysisDynamicGrid = (
  song: ISongInfo | null | undefined
): DynamicGridPublicProgress | null => {
  const entry = resolveProgressEntryForSong(song)
  return isDisplayableProgressEntry(entry) ? (entry.dynamicGrid ?? null) : null
}

export const hasDisplayableAnalysisProgressForSongs = (songs: ISongInfo[]): boolean => {
  if (progressMap.size === 0) return false
  for (const song of songs) {
    if (resolveProgressEntryForSong(song)) return true
  }
  return false
}

export function useKeyAnalysisProgress(params: {
  visibleSongsWithIndex: Ref<Array<{ song: ISongInfo; idx: number }>>
  isAnalysisCompleteOverride?: (filePath: string) => boolean
  requiresRuntimeAnalysis?: Ref<boolean>
}) {
  const { visibleSongsWithIndex, isAnalysisCompleteOverride } = params

  const hasRequiredAnalysis = (song: ISongInfo | undefined) => {
    if (!song) return false
    if (!hasCompleteKeyAnalysis(song)) return false
    if (params.requiresRuntimeAnalysis?.value === true) {
      return hasRequiredSongStructureAnalysis(song)
    }
    return true
  }

  const getAnalysisProgress = (filePath: string): number | null => {
    const normalized = normalizePath(filePath)
    const direct = progressMap.get(normalized)
    if (isDisplayableProgressEntry(direct)) return Math.round(direct.displayPercent)
    if (progressMap.size === 0) return null
    for (const item of visibleSongsWithIndex.value || []) {
      if (
        normalizePath(item?.song?.filePath || '') === normalized ||
        neteaseSongMatchesPath(item?.song, filePath, normalizePath)
      ) {
        const entry = resolveProgressEntryForSong(item.song)
        if (isDisplayableProgressEntry(entry)) return Math.round(entry.displayPercent)
        break
      }
    }
    return null
  }

  const getAnalysisDynamicGrid = (filePath: string): DynamicGridPublicProgress | null => {
    const normalized = normalizePath(filePath)
    const direct = progressMap.get(normalized)
    if (isDisplayableProgressEntry(direct)) return direct.dynamicGrid ?? null
    if (progressMap.size === 0) return null
    for (const item of visibleSongsWithIndex.value || []) {
      if (
        normalizePath(item?.song?.filePath || '') === normalized ||
        neteaseSongMatchesPath(item?.song, filePath, normalizePath)
      ) {
        const entry = resolveProgressEntryForSong(item.song)
        if (isDisplayableProgressEntry(entry)) return entry.dynamicGrid ?? null
        break
      }
    }
    return null
  }

  const isSongNeedsAnalysis = (filePath: string): boolean => {
    const normalized = normalizePath(filePath)
    const direct = progressMap.get(normalized)
    // 有真实进度就说明正在分析，不再算"待分析"
    if (isDisplayableProgressEntry(direct)) return false
    // 检查可见歌曲列表中是否有这首歌且需要分析
    for (const item of visibleSongsWithIndex.value || []) {
      const song = item?.song
      const songPath = normalizePath(song?.filePath || '')
      if (
        sameRendererFilePath(songPath, normalized) ||
        neteaseSongMatchesPath(song, filePath, normalizePath)
      ) {
        if (isDisplayableProgressEntry(resolveProgressEntryForSong(song))) return false
        return !hasRequiredAnalysis(song) && !isAnalysisCompleteOverride?.(filePath)
      }
    }
    return false
  }

  const hasAnyAnalysisProgress = computed(() => {
    for (const entry of progressMap.values()) {
      if (isDisplayableProgressEntry(entry)) return true
    }
    return false
  })

  return {
    getAnalysisProgress,
    getAnalysisDynamicGrid,
    isSongNeedsAnalysis,
    hasAnyAnalysisProgress
  }
}
