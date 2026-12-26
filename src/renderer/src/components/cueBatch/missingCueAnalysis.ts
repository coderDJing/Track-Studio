import type { CueBatchPreview, CueTarget } from '@shared/cueBatch'
import { isAnalysisLocked } from '@renderer/utils/analysisLockState'
import { queueManualKeyAnalysisBatch } from '@renderer/utils/manualKeyAnalysis'
import { normalizeAnalysisBpmRangeId } from '@shared/analysisBpmRange'
import { useRuntimeStore } from '@renderer/stores/runtime'

export function groupMissingAnalysis(
  rows: Array<CueBatchPreview & CueTarget & { index: number }>,
  excluded: ReadonlySet<number>
) {
  const groups = new Map<string, Set<string>>()
  for (const { filePath, missing, index } of rows) {
    if (excluded.has(index) || !missing.length || isAnalysisLocked(filePath)) continue
    const key = [...missing].sort().join(',')
    const group = groups.get(key) ?? new Set<string>()
    group.add(filePath)
    groups.set(key, group)
  }
  return groups
}

export async function analyzeMissing(groups: Map<string, Set<string>>, signal: AbortSignal) {
  const { setting } = useRuntimeStore()
  type End = { batchId: string; canceled?: boolean; failed?: number }
  const early = new Map<string, End>()
  let pendingId = ''
  let finish: ((payload: End) => void) | undefined
  const onEnd = (_event: unknown, result: End) => {
    if (result.batchId === pendingId && finish) finish(result)
    else early.set(result.batchId, result)
  }
  const cancel = (id: string) => {
    // Only cancel the analysis batch started by this preview, never the global queue.
    void window.electron.ipcRenderer
      .invoke('key-analysis:cancel-manual-batch', id)
      .catch(() => undefined)
  }
  const abort = () => {
    if (finish && pendingId) {
      cancel(pendingId)
      finish({ batchId: pendingId, canceled: true })
    }
  }
  signal.addEventListener('abort', abort)
  window.electron.ipcRenderer.on('key-analysis:manual-batch-end', onEnd)
  let successful = true
  try {
    for (const [key, group] of groups) {
      if (signal.aborted) return false
      const structure = key.includes('structure')
      const bpm = key.includes('grid')
      const queued = await queueManualKeyAnalysisBatch(
        [...group],
        'cueBatch.analyzing',
        normalizeAnalysisBpmRangeId(setting.analysisBpmRange),
        {
          includeStructure: structure,
          analysisGridMode: setting.analysisGridMode,
          analysisTargets: { bpm, structure, key: false, energy: false, waveform: false }
        }
      )
      if (queued.blocked || !queued.batchId || !queued.queued) return false
      if (signal.aborted) {
        cancel(queued.batchId)
        return false
      }
      pendingId = queued.batchId
      const end =
        early.get(pendingId) ??
        (await new Promise<End>((resolve) => {
          finish = resolve
        }))
      if (end.canceled) return false
      if (end.failed) successful = false
      finish = undefined
    }
    return successful
  } finally {
    signal.removeEventListener('abort', abort)
    window.electron.ipcRenderer.removeListener('key-analysis:manual-batch-end', onEnd)
  }
}
