import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { normalizeAnalysisBpmRangeId } from '@shared/analysisBpmRange'
import { normalizeAnalysisGridMode } from '@shared/analysisGridMode'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { rendererFilePathKey } from '@renderer/utils/filePathComparison'
import { queueManualKeyAnalysisBatch } from '@renderer/utils/manualKeyAnalysis'
import { ensureAnalysisRuntimeForTrackReanalysis } from '@renderer/utils/trackReanalysisRuntimeGate'
import { checkSetHealth, planSetAnalysis, type SetHealthReport } from '../setHealth'

type BatchEnd = {
  batchId: string
  filePaths?: string[]
  canceled?: boolean
  failed?: number
}

type Progress = { id: string; now: number; total: number }
type Notice =
  'complete' | 'remaining' | 'canceled' | 'failed' | 'queueFailed' | 'skipped' | 'runtime'

export function useSetHealthCheck(playlistUuid: string) {
  const runtime = useRuntimeStore()
  const ipc = window.electron.ipcRenderer
  const state = ref<'checking' | 'ready' | 'failed' | 'changed'>('checking')
  const report = shallowRef<SetHealthReport>()
  const plan = computed(() => planSetAnalysis(report.value?.issues ?? []))
  const fillCount = computed(() => plan.value.size)
  const phase = ref<'idle' | 'preparing' | 'running' | 'rechecking'>('idle')
  const progress = shallowRef<Progress>()
  const notice = ref<Notice>()
  let revision = 0
  let disposed = false
  // 极快的缓存命中会在 invoke 回包前结束。仅在提交期间暂存终态，拿到批次 ID 后再匹配。
  let earlyEnds: Map<string, BatchEnd> | undefined

  function reset() {
    revision++
    phase.value = 'idle'
    progress.value = undefined
    notice.value = undefined
    earlyEnds = undefined
  }

  function changed() {
    reset()
    report.value = undefined
    state.value = 'changed'
  }

  async function scan(current: number) {
    try {
      const result = await checkSetHealth(playlistUuid)
      if (current !== revision) return false
      report.value = result
      state.value = 'ready'
      return true
    } catch {
      if (current === revision) {
        reset()
        report.value = undefined
        state.value = 'failed'
      }
      return false
    }
  }

  async function run() {
    if (disposed || phase.value !== 'idle') return
    reset()
    state.value = 'checking'
    report.value = undefined
    await scan(revision)
  }

  async function recheck(end?: BatchEnd) {
    progress.value = undefined
    phase.value = 'rechecking'
    const current = ++revision
    if (!(await scan(current)) || current !== revision) return
    phase.value = 'idle'
    if (end?.canceled) notice.value = 'canceled'
    else if (end?.failed) notice.value = 'failed'
    else if (!report.value?.counts.analysis) notice.value = 'complete'
    else notice.value = end ? 'remaining' : 'skipped'
  }

  const offProgress = ipc.on('progressSet', (_event, update: Progress) => {
    if (!progress.value || update?.id !== progress.value.id) return
    if (Number.isFinite(update.now) && update.total === progress.value.total) {
      progress.value = update
    }
  })
  const offEnd = ipc.on('key-analysis:manual-batch-end', (_event, end: BatchEnd) => {
    if (!end?.batchId) return
    if (earlyEnds) {
      earlyEnds.set(end.batchId, end)
    } else if (end.batchId === progress.value?.id) {
      void recheck(end)
    } else if (
      phase.value === 'idle' &&
      end.filePaths?.some((filePath) => plan.value.has(rendererFilePathKey(filePath)))
    ) {
      // 关闭后批次会继续运行。再次打开检查时也能收到这些文件的完成通知。
      void recheck(end)
    }
  })

  async function fill() {
    if (disposed || phase.value !== 'idle' || state.value !== 'ready' || !fillCount.value) return
    const requested = plan.value
    const current = ++revision
    phase.value = 'preparing'
    notice.value = undefined
    try {
      // 只对点击时可补全的文件工作。提交前重新核对磁盘、缓存和锁，不能沿用旧报告写入。
      if (!(await scan(current)) || current !== revision) return
      const candidates = [...plan.value].filter(([key]) => requested.has(key))
      if (!candidates.length) {
        phase.value = 'idle'
        notice.value = report.value?.counts.analysis ? 'skipped' : 'complete'
        return
      }
      const pending: { filePaths: string[] } = await ipc.invoke(
        'key-analysis:manual-batch-pending',
        {
          filePaths: candidates.map(([, file]) => file.filePath)
        }
      )
      if (current !== revision) return
      const waiting = new Set(pending.filePaths.map(rendererFilePathKey))
      const files = candidates.filter(([key]) => !waiting.has(key)).map(([, file]) => file)
      if (!files.length) return await recheck()

      const needsGrid = files.find((file) => file.targets.bpm)
      if (needsGrid) {
        const { bpm, ...selection } = needsGrid.targets
        const ready = await ensureAnalysisRuntimeForTrackReanalysis({ ...selection, beatGrid: bpm })
        if (current !== revision) return
        if (!ready) {
          phase.value = 'idle'
          notice.value = 'runtime'
          return
        }
      }

      earlyEnds = new Map()
      const result = await queueManualKeyAnalysisBatch(
        files.map((file) => file.filePath),
        'tracks.analyzingMissingTracks',
        normalizeAnalysisBpmRangeId(runtime.setting.analysisBpmRange),
        {
          analysisGridMode: normalizeAnalysisGridMode(runtime.setting.analysisGridMode),
          analysisTargetsByFile: files.map((file) => file.targets)
        }
      )
      if (current !== revision) return
      const completed = earlyEnds.get(result.batchId)
      earlyEnds = undefined
      if (result.blocked) {
        phase.value = 'idle'
        notice.value = 'queueFailed'
      } else if (!result.queued || !result.batchId || completed) {
        await recheck(completed)
      } else {
        progress.value = { id: result.batchId, now: 0, total: result.queued }
        phase.value = 'running'
      }
    } catch {
      if (current !== revision) return
      reset()
      notice.value = 'queueFailed'
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    reset()
    offProgress()
    offEnd()
  }
  onScopeDispose(dispose)
  return { state, report, fillCount, phase, progress, notice, run, fill, changed, dispose }
}
