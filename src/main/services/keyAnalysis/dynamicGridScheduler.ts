import type { KeyAnalysisJob } from './types'

// prepareJob 前还没有 needsBpm，先按入队时冻结的分项预留设备名额。
export const mayAnalyzeBeatGrid = (
  job: Pick<KeyAnalysisJob, 'waveformOnly' | 'needsBpm' | 'forceAnalysis' | 'analysisTargets'>
): boolean => {
  if (job.needsBpm === true) return true
  if (job.forceAnalysis === true) return true
  if (job.waveformOnly) return false
  if (job.analysisTargets) {
    return job.analysisTargets.bpm === true || job.analysisTargets.energy === true
  }
  // 未指定分项（后台/可见补缺）可能补全网格，按重任务处理。
  return true
}

/** 仅实际可能扫描全曲的 Dynamic 任务受单首限制。 */
export const isDynamicGridHeavyJob = (
  job: Pick<
    KeyAnalysisJob,
    'analysisGridMode' | 'needsBpm' | 'forceAnalysis' | 'analysisTargets' | 'waveformOnly'
  >
): boolean => job.analysisGridMode === 'dynamic' && mayAnalyzeBeatGrid(job)

// 每次派发前从 inFlight 计算占用，避免切回流畅优先时漏掉尚未完成的并发任务。
// 等待者尚未开始预解码，不会提前占用 PCM 内存或加载模型。
export const createGridDispatchFilter = (
  inFlight: Iterable<KeyAnalysisJob>,
  gridLimit: number,
  parallelDynamic: boolean
) => {
  let grids = 0
  let dynamicBusy = false
  for (const job of inFlight) {
    if (!mayAnalyzeBeatGrid(job)) continue
    grids++
    if (job.analysisGridMode === 'dynamic') dynamicBusy = true
  }
  return (job: KeyAnalysisJob) => {
    if (grids >= gridLimit && mayAnalyzeBeatGrid(job)) return false
    if (!dynamicBusy || !isDynamicGridHeavyJob(job)) return true
    return parallelDynamic && Boolean(job.manualBatchIds?.length)
  }
}
