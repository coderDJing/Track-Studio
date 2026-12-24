import type { KeyAnalysisJob } from './types'
import { structureSourceParameters } from './structureInputs'
import { resolveAudioTimeBasisOffsetMsForFile } from '../audioTimeBasisOffset'
import { resolveAnalysisBpmRange } from '../../../shared/analysisBpmRange'
import { normalizeAnalysisGridMode } from '../../../shared/analysisGridMode'
import { resolveDynamicGridAudioDurationSec } from './dynamicGridAudioDuration'
import { isSqliteReadDiagnosticsEnabled } from '../sqliteReadDiagnostics'

export const buildKeyAnalysisWorkerMessage = async (
  job: KeyAnalysisJob,
  performanceMode = false
) => {
  const analysisBpmRange = resolveAnalysisBpmRange(job.analysisBpmRange?.id)
  const analysisGridMode = normalizeAnalysisGridMode(job.analysisGridMode)
  const stat =
    job.fileSize !== undefined && job.fileMtimeMs !== undefined
      ? { size: job.fileSize, mtimeMs: job.fileMtimeMs }
      : undefined
  const variableTempo =
    (job.cachedBeatGridMap?.clips.length ?? 0) > 1 ||
    (job.needsBpm && analysisGridMode === 'dynamic')
  const source =
    job.needsStructure && stat
      ? await structureSourceParameters(job.filePath, stat, Boolean(variableTempo))
      : undefined
  const analyzedTimeBasisOffsetMs =
    source?.timeBasisOffsetMs ??
    (job.needsStructure || (job.needsBpm && analysisGridMode === 'dynamic')
      ? await resolveAudioTimeBasisOffsetMsForFile(job.filePath, stat)
      : undefined)
  const audioDurationSec =
    analysisGridMode === 'dynamic' && job.needsBpm === true
      ? await resolveDynamicGridAudioDurationSec({
          filePath: job.filePath,
          probeDurationSec: job.probe?.durationSec
        })
      : undefined
  return {
    jobId: job.jobId,
    performanceMode: performanceMode && Boolean(job.manualBatchIds?.length),
    diagnostics: isSqliteReadDiagnosticsEnabled(),
    filePath: job.filePath,
    fastAnalysis: job.fastAnalysis,
    needsKey: job.needsKey,
    needsBpm: job.needsBpm,
    needsWaveform: job.needsWaveform,
    needsEnergy: job.needsEnergy,
    needsStructure: job.needsStructure,
    analysisBpmRange,
    analysisGridMode,
    audioDurationSec,
    // 冻结的音频身份，供 worker/持久化侧复核文件未被替换。
    fileSize: job.fileSize,
    fileMtimeMs: job.fileMtimeMs,
    cachedBpm: job.cachedBpm,
    cachedBeatGridMap: job.cachedBeatGridMap,
    structureTrackBpm: source?.trackBpm,
    analyzedTimeBasisOffsetMs
  }
}
