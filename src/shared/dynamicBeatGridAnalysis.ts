import {
  createSongBeatGridMapV2FromClips,
  createSongBeatGridRuntimeV2,
  type SongBeatGridClipV2,
  type SongBeatGridMapV2
} from './songBeatGridMapV2'
import {
  DYNAMIC_BEAT_GRID_POLICY,
  type DynamicBeatGridTracker,
  type DynamicBeatGridPolicy,
  type DynamicBeatGridWindowPlanEntry,
  type DynamicBeatWindowEvidence,
  type DynamicGridMetrics,
  type DynamicGridSuccessOutcome,
  type DynamicGridOutcome
} from './dynamicBeatGridTypes'
import {
  inspectDynamicBeatWindows,
  mergeDynamicBeatGridWindowEvidence,
  type DynamicEvidenceMetrics
} from './dynamicBeatGridEvidence'
import {
  fitSegmentedDynamicBeatGrid,
  fitSharedDynamicPulse,
  fitSingleDynamicBeatGrid,
  type DynamicFitPoint,
  type DynamicSegmentFit
} from './dynamicBeatGridFit'
import {
  auditDynamicBeatGridRuntime,
  type DynamicRuntimeAudit
} from './dynamicBeatGridRuntimeAudit'
import { resolveSongBeatGridDriftQuality, SONG_BEAT_GRID_QUALITY_VERSION } from './beatGridQuality'
import { fitContinuousPulse } from './dynamicBeatGridContinuous'
import { mergeOnsetStrength } from './dynamicBeatGridOnsets'
import { reviewTailLimit, supportsTrackedGap, type CompletePulse } from './dynamicBeatGridReview'
import {
  hasLocalPulseConflict,
  hasUnsupportedBeatGap,
  prepareDynamicFrames,
  preservesPulseAcrossBarChange,
  supportsReviewGap,
  trackDynamicDbnEvidence,
  trackDynamicFrameEvidence,
  trackDynamicLocalPulse,
  trackReviewPulse,
  type FramePhase
} from './dynamicBeatGridFrames'

const TIME_EPSILON_SEC = 1e-6

const roundSec = (value: number): number => Number(value.toFixed(6))

const moduloFour = (value: number): number => ((value % 4) + 4) % 4

const readFiniteNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const resolveBpm = (value: unknown, fallback: number): number | null => {
  if (value === undefined) return fallback
  const numeric = readFiniteNumber(value)
  return numeric !== null && numeric > 0 ? numeric : null
}

/**
 * 30s 窗、15s 步长；尾部剩余部分不是单独的小于 8s 窗口，而是从最后一个完整窗
 * 的下一个 15s 网格点开始，生成一个结束于真实曲尾、时长在 (15, 30] 内的尾窗。
 * 所有窗口起点都落在 15s 网格上，因此可被 120s 块 + 15s 重叠的块计划容纳。
 */
export const createDynamicBeatGridWindowPlan = (
  durationAudioSec: number
): DynamicBeatGridWindowPlanEntry[] => {
  const policy = DYNAMIC_BEAT_GRID_POLICY
  const duration = readFiniteNumber(durationAudioSec)
  if (duration === null || duration < policy.minInferenceWindowSec) return []
  const totalDuration = roundSec(duration)

  const entries: DynamicBeatGridWindowPlanEntry[] = []
  if (totalDuration <= policy.windowDurationSec) {
    entries.push({
      windowId: 'dynamic-window-0',
      startAudioSec: 0,
      durationSec: totalDuration
    })
    return entries
  }

  const fullWindowCount =
    Math.floor((totalDuration - policy.windowDurationSec) / policy.windowStepSec) + 1
  for (let index = 0; index < fullWindowCount; index += 1) {
    entries.push({
      windowId: `dynamic-window-${index}`,
      startAudioSec: roundSec(index * policy.windowStepSec),
      durationSec: policy.windowDurationSec
    })
  }

  const lastFullStart = (fullWindowCount - 1) * policy.windowStepSec
  const lastFullEnd = lastFullStart + policy.windowDurationSec
  if (totalDuration - lastFullEnd > TIME_EPSILON_SEC) {
    const tailStart = lastFullStart + policy.windowStepSec
    entries.push({
      windowId: `dynamic-window-${entries.length}`,
      startAudioSec: roundSec(tailStart),
      durationSec: roundSec(totalDuration - tailStart)
    })
  }
  return entries
}

const buildMetrics = (params: {
  evidenceMetrics: DynamicEvidenceMetrics
  fits: readonly DynamicSegmentFit[]
  points: readonly DynamicFitPoint[]
  audit: DynamicRuntimeAudit
  durationAudioSec: number
  minBpm: number
  maxBpm: number
  policy: DynamicBeatGridPolicy
}): DynamicGridMetrics => {
  const { evidenceMetrics, fits, points, audit, durationAudioSec, minBpm, maxBpm, policy } = params
  const excludedBeatCount = fits.reduce((total, fit) => total + fit.excludedCount, 0)
  const firstBeatSec = points.length ? points[0].timeSec : 0
  const lastBeatSec = points.length ? points[points.length - 1].timeSec : 0
  const beatEvidenceSpanDurationAudioSec = points.length
    ? Math.max(0, lastBeatSec - firstBeatSec)
    : 0
  const unexplainedBeatCount =
    excludedBeatCount +
    evidenceMetrics.inferredMissingBeatCount +
    evidenceMetrics.extraBeatCount +
    evidenceMetrics.gapAnomalyCount +
    audit.unmatchedHeadLineCount +
    audit.unmatchedTailLineCount +
    audit.downbeatMismatchCount +
    audit.boundaryMismatchCount
  return {
    policyVersion: policy.version,
    windowCount: evidenceMetrics.windowCount,
    okWindowCount: evidenceMetrics.okWindowCount,
    noBeatWindowCount: evidenceMetrics.noBeatWindowCount,
    scannedDurationAudioSec: evidenceMetrics.scannedDurationAudioSec,
    scannedCoverageRatio: evidenceMetrics.scannedCoverageRatio,
    noBeatWindowDurationAudioSec: evidenceMetrics.noBeatWindowDurationAudioSec,
    beatEvidenceSpanDurationAudioSec,
    beatEvidenceSpanRatio: durationAudioSec
      ? beatEvidenceSpanDurationAudioSec / durationAudioSec
      : 0,
    evidenceBeatCount: evidenceMetrics.evidenceBeatCount,
    fittedBeatCount: points.length,
    runtimeLineCount: audit.runtimeLineCount,
    runtimeMatchedBeatCount: audit.matchedPairs.length,
    runtimeUnmatchedLineCount: audit.unmatchedLineIndices.length,
    runtimeUnmatchedEvidenceCount: audit.unmatchedPointIndices.length,
    runtimeHeadExtrapolatedLineCount: audit.unmatchedHeadLineCount,
    runtimeTailExtrapolatedLineCount: audit.unmatchedTailLineCount,
    runtimeDownbeatMismatchCount: audit.downbeatMismatchCount,
    runtimeBoundaryMismatchCount: audit.boundaryMismatchCount,
    excludedBeatCount,
    inferredMissingBeatCount: evidenceMetrics.inferredMissingBeatCount,
    extraBeatCount: evidenceMetrics.extraBeatCount,
    gapAnomalyCount: evidenceMetrics.gapAnomalyCount,
    unexplainedBeatCount,
    unexplainedBeatRatio: audit.runtimeLineCount
      ? unexplainedBeatCount / audit.runtimeLineCount
      : 1,
    overlapComparisonCount: evidenceMetrics.overlapComparisonCount,
    overlapMatchedCount: evidenceMetrics.overlapMatchedCount,
    overlapMatchRate: evidenceMetrics.overlapMatchRate,
    overlapResidualP95Ms: evidenceMetrics.overlapResidualP95Ms,
    overlapResidualMaxMs: evidenceMetrics.overlapResidualMaxMs,
    residualP50Ms: audit.residualP50Ms,
    residualP95Ms: audit.residualP95Ms,
    residualMaxMs: audit.residualMaxMs,
    cumulativePhaseDeviationMaxMs: audit.residualMaxMs,
    seamBoundaryErrorMaxMs: audit.boundaryErrorMaxMs,
    tailErrorMs: audit.tailErrorMs,
    downbeatObservedCount: evidenceMetrics.downbeatObservedCount,
    downbeatConflictCount: evidenceMetrics.downbeatConflictCount,
    clipCount: fits.length,
    requestedMinBpm: minBpm,
    requestedMaxBpm: maxBpm
  }
}

/**
 * 边界不是“右段首拍”本身，而是左右拍线之间的一段半开区间：
 * - 左裁剪到 left.lastGrid + epsilon，避免左段向接缝外推一根假拍；
 * - 右 start 必须早于 right.firstGrid - epsilon，避免右段向接缝回填一根假拍；
 * - 同时 start 必须落在右段前一根网格线之后，保证 runtime 首线就是右段 anchor。
 * 速度下降、正向相位跳变和普通变速都通过这个可行区间表达；不可表达时才拒绝。
 */
const buildClips = (
  fits: readonly DynamicSegmentFit[],
  downbeatPhases: readonly number[],
  durationAudioSec: number,
  policy: DynamicBeatGridPolicy
): { status: 'ok'; clips: SongBeatGridClipV2[] } | { status: 'error'; reason: string } => {
  const clips: SongBeatGridClipV2[] = []
  for (let index = 0; index < fits.length; index += 1) {
    const fit = fits[index]
    let startSec = 0
    if (index > 0) {
      const leftFit = fits[index - 1]
      const marginSec = policy.segmentBoundaryEpsilonSec
      const rightFirstGridSec = fit.anchorTimeSec
      const lowerBoundSec = Math.max(
        leftFit.lastGridTimeSec + marginSec,
        rightFirstGridSec - fit.periodSec + marginSec
      )
      const upperBoundSec = Math.min(
        rightFirstGridSec - marginSec,
        fit.firstBeatTimeSec - marginSec,
        leftFit.lastGridTimeSec + leftFit.periodSec - marginSec
      )
      if (lowerBoundSec > upperBoundSec) {
        return { status: 'error', reason: `segment-boundary-unrepresentable:${index}` }
      }
      startSec = lowerBoundSec + (upperBoundSec - lowerBoundSec) / 2
      if (startSec >= fit.firstBeatTimeSec - 1e-9) {
        return { status: 'error', reason: `segment-boundary-overlap:${index}` }
      }
    }
    let anchorSec = fit.anchorTimeSec
    if (index > 0) {
      if (anchorSec <= startSec + 1e-9) anchorSec = fit.firstBeatTimeSec
      if (anchorSec <= startSec + 1e-9) {
        return { status: 'error', reason: `segment-anchor-not-after-start:${index}` }
      }
    }
    if (anchorSec >= durationAudioSec - TIME_EPSILON_SEC) {
      return { status: 'error', reason: `anchor-outside-duration:${index}` }
    }
    if (index > 0 && startSec <= clips[index - 1].startSec + TIME_EPSILON_SEC) {
      return { status: 'error', reason: `clip-start-not-increasing:${index}` }
    }
    clips.push({
      startSec,
      anchorSec,
      bpm: fit.bpm,
      downbeatBeatOffset: moduloFour(downbeatPhases[index] - fit.anchorOrdinal)
    })
  }
  return { status: 'ok', clips }
}

const validateRuntimeShape = (
  map: SongBeatGridMapV2,
  durationAudioSec: number
): { status: 'ok' } | { status: 'error'; reason: string } => {
  const runtime = createSongBeatGridRuntimeV2(map, durationAudioSec)
  if (!runtime) return { status: 'error', reason: 'runtime-grid-failed' }
  let previousLine: { sec: number; clipIndex: number } | null = null
  for (const line of runtime.lines) {
    if (line.sec < -TIME_EPSILON_SEC || line.sec > durationAudioSec + TIME_EPSILON_SEC) {
      return { status: 'error', reason: 'runtime-line-outside-duration' }
    }
    if (previousLine) {
      const delta = line.sec - previousLine.sec
      if (delta <= TIME_EPSILON_SEC) {
        return { status: 'error', reason: 'runtime-line-duplicate' }
      }
      if (line.clipIndex === previousLine.clipIndex) {
        const expected = 60 / line.bpm
        if (delta > expected * 3 + TIME_EPSILON_SEC) {
          return { status: 'error', reason: 'runtime-line-gap' }
        }
      }
    }
    previousLine = { sec: line.sec, clipIndex: line.clipIndex }
  }
  if (!runtime.lines.length) return { status: 'error', reason: 'runtime-grid-empty' }
  return { status: 'ok' }
}

const auditFailureReason = (params: {
  audit: DynamicRuntimeAudit
  disputedDownbeat?: boolean
  reviewTailBeats?: number
  points: readonly DynamicFitPoint[]
  inferredMissingBeatCount: number
  excludedBeatCount: number
  policy: DynamicBeatGridPolicy
}): string | null => {
  const { audit, points, inferredMissingBeatCount, excludedBeatCount, policy } = params
  const expectedRuntimeLineCount =
    points.length +
    inferredMissingBeatCount +
    audit.unmatchedHeadLineCount +
    audit.unmatchedTailLineCount
  if (audit.runtimeLineCount !== expectedRuntimeLineCount) {
    return `runtime-line-count:${audit.runtimeLineCount}!=${expectedRuntimeLineCount}`
  }
  if (audit.unmatchedMiddleLineCount !== inferredMissingBeatCount + excludedBeatCount) {
    return `runtime-unmatched-lines:${audit.unmatchedMiddleLineCount}!=${inferredMissingBeatCount + excludedBeatCount}`
  }
  if (audit.unmatchedPointIndices.length > excludedBeatCount) {
    return `runtime-unmatched-evidence:${audit.unmatchedPointIndices.length}>${excludedBeatCount}`
  }
  if (
    audit.unmatchedHeadLineCount > policy.maxHeadTailExtrapolatedBeats ||
    audit.unmatchedTailLineCount >
      (params.reviewTailBeats ?? policy.maxHeadTailExtrapolatedBeats) ||
    audit.headTailInvalidCount > 0
  ) {
    return `runtime-head-tail-extrapolation:${audit.unmatchedHeadLineCount}/${audit.unmatchedTailLineCount}/${audit.headTailInvalidCount}`
  }
  if (audit.ordinalMismatchCount > 0) {
    return `runtime-ordinal-mismatch:${audit.ordinalMismatchCount}`
  }
  // downbeat 相位错配按占比判定：个别 downbeat 对不上是检测噪声，占比过高才说明
  // 小节线整体错位。
  const downbeatMismatchRatio =
    audit.downbeatComparisonCount > 0
      ? audit.downbeatMismatchCount / audit.downbeatComparisonCount
      : 0
  if (!params.disputedDownbeat && downbeatMismatchRatio > policy.maxDownbeatMismatchRatio) {
    return (
      `runtime-downbeat-mismatch:${audit.downbeatMismatchCount}` +
      `/${audit.downbeatComparisonCount}`
    )
  }
  if (audit.boundaryMismatchCount > 0) {
    return `runtime-boundary-mismatch:${audit.boundaryMismatchCount}`
  }
  if (!audit.lastPointMatched) return 'runtime-last-beat-unmatched'
  if (audit.residualP95Ms > policy.p95ResidualMs + 1e-9) {
    return `runtime-residual-p95:${audit.residualP95Ms.toFixed(3)}`
  }
  if (audit.residualMaxMs > policy.maxResidualMs + 1e-9) {
    return `runtime-residual-max:${audit.residualMaxMs.toFixed(3)}`
  }
  if (audit.tailErrorMs > policy.maxResidualMs + 1e-9) {
    return `runtime-tail-error:${audit.tailErrorMs.toFixed(3)}`
  }
  return null
}

const success = (params: {
  reviewReason?: 'downbeat' | 'pulse'
  fits: readonly DynamicSegmentFit[]
  points: readonly DynamicFitPoint[]
  map: SongBeatGridMapV2
  durationAudioSec: number
  evidenceMetrics: DynamicEvidenceMetrics
  audit: DynamicRuntimeAudit
  minBpm: number
  maxBpm: number
  policy: DynamicBeatGridPolicy
}): DynamicGridOutcome => {
  const { fits, points, map, durationAudioSec, evidenceMetrics, audit, minBpm, maxBpm, policy } =
    params
  const metrics = buildMetrics({
    evidenceMetrics,
    fits,
    points,
    audit,
    durationAudioSec,
    minBpm,
    maxBpm,
    policy
  })
  // fit 与 clip 一一对应（调用方已校验 clip 数量），所以 fit 序号就是 clip 序号。
  const quality = params.reviewReason
    ? {
        status: 'unsure' as const,
        reason: params.reviewReason,
        version: SONG_BEAT_GRID_QUALITY_VERSION
      }
    : resolveSongBeatGridDriftQuality({
        unexplainedBeatRatio: metrics.unexplainedBeatRatio,
        segments: fits.map((fit, clipIndex) => ({
          clipIndex,
          residualP95Ms: fit.residualP95Ms,
          residualMaxMs: fit.residualMaxMs
        })),
        rejectThresholds: {
          p95ResidualMs: policy.p95ResidualMs,
          maxResidualMs: policy.maxResidualMs,
          maxUnexplainedBeatRatio: policy.maxUnexplainedBeatRatio
        }
      })
  return {
    status: fits.length === 1 ? 'fixed' : 'dynamic',
    coordinate: 'audio',
    beatGridMap: map,
    durationAudioSec,
    policyVersion: policy.version,
    metrics,
    ...(quality ? { quality } : {})
  }
}

const fitBarSections = (
  points: DynamicFitPoint[],
  phases: readonly FramePhase[],
  policy: DynamicBeatGridPolicy,
  minBpm: number,
  maxBpm: number
) => {
  const options = { policy, minBpm, maxBpm }
  if (phases.length > 1) {
    const shared = fitSharedDynamicPulse({
      ...options,
      points,
      starts: phases.map((p) => p.startIndex)
    })
    if (shared)
      return { status: 'ok' as const, fits: shared, downbeatPhases: phases.map((p) => p.phase) }
  }
  const fits: DynamicSegmentFit[] = []
  const downbeatPhases: number[] = []
  for (const [i, { startIndex, phase }] of phases.entries()) {
    const section =
      phases.length === 1 ? points : points.slice(startIndex, phases[i + 1]?.startIndex)
    const single = fitSingleDynamicBeatGrid({ ...options, points: section })
    let sectionFits: DynamicSegmentFit[]
    if (single.status === 'ok') {
      sectionFits = [single.fit]
    } else {
      const segmented = fitSegmentedDynamicBeatGrid({ ...options, points: section })
      if (segmented.status !== 'ok') {
        return {
          status: segmented.status,
          reason: `single:${single.reason};segmented:${segmented.reason}`
        }
      }
      sectionFits = segmented.fits
    }
    for (const fit of sectionFits) {
      fits.push({
        ...fit,
        startIndex: fit.startIndex + startIndex,
        endIndexExclusive: fit.endIndexExclusive + startIndex
      })
      downbeatPhases.push(phase)
    }
    if (fits.length > policy.maxClips)
      return {
        status: 'unsupported' as const,
        reason: `clip-limit:${fits.length}>${policy.maxClips}`
      }
  }
  return { status: 'ok' as const, fits, downbeatPhases }
}

/**
 * 纯 TS 全曲分析：窗口证据校验 → 重叠多拍匹配/拍序 → 单调拟合 → 分段 → 最终
 * runtime.lines 对证据的一对一审计。输入和输出都是 audio 坐标。
 */
export const analyzeDynamicBeatGridEvidence = (params: {
  windows: DynamicBeatWindowEvidence[]
  durationAudioSec: number
  tracker?: DynamicBeatGridTracker
  frameCache?: {
    prepared?: {
      windows: readonly DynamicBeatWindowEvidence[]
      durationAudioSec: number
      minBpm: number
      maxBpm: number
      frames: NonNullable<ReturnType<typeof prepareDynamicFrames>>
    }
  }
  minBpm?: number
  maxBpm?: number
}): DynamicGridOutcome => {
  const policy = DYNAMIC_BEAT_GRID_POLICY
  const durationAudioSec = readFiniteNumber(params.durationAudioSec)
  if (durationAudioSec === null || durationAudioSec <= 0) {
    return { status: 'error', reason: 'invalid-audio-duration' }
  }
  if (durationAudioSec < policy.minInferenceWindowSec) {
    return {
      status: 'unsupported',
      reason: `audio-too-short:${durationAudioSec}<${policy.minInferenceWindowSec}`
    }
  }
  if (!Array.isArray(params.windows) || !params.windows.length) {
    return { status: 'unresolved', reason: 'no-window-evidence' }
  }
  const minBpm = resolveBpm(params.minBpm, policy.defaultMinBpm)
  const maxBpm = resolveBpm(params.maxBpm, policy.defaultMaxBpm)
  if (minBpm === null || maxBpm === null) {
    return { status: 'error', reason: 'invalid-bpm-range' }
  }
  if (minBpm >= maxBpm) {
    return { status: 'error', reason: `invalid-bpm-range:${minBpm}>=${maxBpm}` }
  }

  const windowInput = { windows: params.windows, durationAudioSec, policy }
  const options = { durationAudioSec, policy, minBpm, maxBpm }
  const complete = params.tracker === 'complete'
  const continuous = params.tracker === 'continuous' || complete
  if (params.tracker === 'dbn' || params.tracker === 'plp' || continuous) {
    const inspected = inspectDynamicBeatWindows({ ...windowInput, reviewCompleteGrid: complete })
    if (inspected.status !== 'ok') return inspected
    const cached = params.frameCache?.prepared
    const frames =
      cached &&
      cached.durationAudioSec === durationAudioSec &&
      cached.minBpm === minBpm &&
      cached.maxBpm === maxBpm &&
      cached.windows.length === params.windows.length &&
      cached.windows.every((w, i) => w === params.windows[i])
        ? cached.frames
        : prepareDynamicFrames(params.windows, durationAudioSec, policy, minBpm, maxBpm)
    if (!frames) return { status: 'unresolved', reason: `${params.tracker}-insufficient-frames` }
    if (params.frameCache && cached?.frames !== frames)
      params.frameCache.prepared = {
        windows: [...params.windows],
        durationAudioSec,
        minBpm,
        maxBpm,
        frames
      }
    const local = params.tracker === 'plp'
    const onsets = continuous ? mergeOnsetStrength(params.windows, durationAudioSec) : undefined
    if (complete && !onsets) return { status: 'unresolved', reason: 'complete-missing-onsets' }
    const attempt = (
      tracked: ReturnType<typeof trackDynamicDbnEvidence>,
      source?: 'dbn' | 'plp'
    ): DynamicGridOutcome => {
      if (tracked.status !== 'ok') return tracked
      return fitAndAudit({
        ...options,
        continuous,
        onsets,
        review: source
          ? {
              reason: tracked.disputed ? 'downbeat' : 'pulse',
              complete:
                complete && onsets
                  ? {
                      beats: source === 'dbn' ? frames.decode().beats : frames.localPulse(),
                      firstStep: tracked.firstStep,
                      onsets
                    }
                  : undefined,
              otherBeats: () => (source === 'dbn' ? frames.localPulse() : frames.decode().beats)
            }
          : undefined,
        localPeaks: local || continuous ? frames.peaks : undefined,
        points: tracked.points,
        phases: tracked.phases,
        evidenceMetrics: {
          ...inspected.metrics,
          fittedBeatCount: tracked.points.length,
          inferredMissingBeatCount: tracked.missing,
          extraBeatCount: tracked.rejected,
          gapAnomalyCount: 0,
          downbeatObservedCount: tracked.observed,
          downbeatConflictCount: tracked.conflicts
        }
      })
    }
    let primary: DynamicGridOutcome = { status: 'unresolved', reason: 'complete-no-supported-grid' }
    if (!complete) {
      const tracked = local
        ? trackDynamicLocalPulse(frames, policy)
        : trackDynamicDbnEvidence(frames, policy, continuous)
      primary = attempt(tracked)
      if (
        continuous &&
        tracked.status === 'ok' &&
        tracked.missing &&
        (primary.status === 'fixed' || primary.status === 'dynamic')
      ) {
        const pulse = trackReviewPulse(frames, policy, 'plp')
        if (
          pulse.status === 'ok' &&
          pulse.phases.length > 1 &&
          preservesPulseAcrossBarChange(tracked.points, pulse.points, policy)
        ) {
          const verified = attempt(pulse, 'plp')
          if (verified.status === 'fixed' || verified.status === 'dynamic') return verified
        }
      }
      if (!continuous || primary.status !== 'unresolved' || primary.reason.startsWith('dbn-meter:'))
        return primary
    }

    // 只处理常规路径未通过的曲目。按真实匹配拍数选网格，推算拍不加分。
    let best: DynamicGridSuccessOutcome | undefined
    for (const source of ['dbn', 'plp'] as const) {
      let candidate = attempt(trackReviewPulse(frames, policy, source), source)
      // 量化拍序附近的偏峰可能造成局部超速。收窄到最终时间容差后重新匹配，
      // 未采用的峰仍计入全曲、局部竞争节奏复查，绝不扩大用户选定的 BPM 范围。
      if (candidate.status === 'unresolved' && candidate.reason === 'continuous-tempo-range')
        candidate = attempt(trackReviewPulse(frames, policy, source, true), source)
      if (candidate.status !== 'fixed' && candidate.status !== 'dynamic') continue
      if (!best || candidate.metrics.runtimeMatchedBeatCount > best.metrics.runtimeMatchedBeatCount)
        best = candidate
    }
    return best ?? primary
  }
  const evidence = mergeDynamicBeatGridWindowEvidence(windowInput)
  if (evidence.status !== 'ok') {
    return { status: evidence.status, reason: evidence.reason }
  }
  const { sequence } = evidence
  if (sequence.beats.length > policy.maxBeats) {
    return {
      status: 'unsupported',
      reason: `beat-limit:${sequence.beats.length}>${policy.maxBeats}`
    }
  }
  if (sequence.beats.length < policy.minTotalBeats) {
    return {
      status: 'unresolved',
      reason: `insufficient-beat-evidence:${sequence.beats.length}<${policy.minTotalBeats}`
    }
  }
  if (sequence.downbeatObservedCount < policy.minDownbeatEvidenceCount) {
    return {
      status: 'unresolved',
      reason: `insufficient-downbeat-evidence:${sequence.downbeatObservedCount}<${policy.minDownbeatEvidenceCount}`
    }
  }
  // downbeat 相位冲突按占比判定：个别 downbeat 相位对不上是检测噪声，
  // 占比过高才说明整条网格的小节线是错的。零容忍会把正常曲目判死。
  const downbeatConflictRatio =
    sequence.metrics.downbeatObservedCount > 0
      ? sequence.metrics.downbeatConflictCount / sequence.metrics.downbeatObservedCount
      : 0
  const conflicted = downbeatConflictRatio > policy.maxDownbeatConflictRatio
  const frames =
    conflicted && params.tracker !== 'peaks'
      ? trackDynamicFrameEvidence(params.windows, durationAudioSec, policy, minBpm, maxBpm)
      : null
  if (conflicted && !frames) {
    return {
      status: 'unresolved',
      reason:
        `downbeat-phase-conflict:${sequence.metrics.downbeatConflictCount}` +
        `/${sequence.metrics.downbeatObservedCount}`
    }
  }

  const points: DynamicFitPoint[] =
    frames?.points ??
    sequence.beats.map((beat) => ({
      ordinal: beat.ordinal,
      timeSec: beat.timeSec,
      isDownbeat: beat.isDownbeat
    }))

  const evidenceMetrics = frames
    ? {
        ...sequence.metrics,
        fittedBeatCount: points.length,
        inferredMissingBeatCount: frames.missing,
        extraBeatCount: frames.rejected,
        gapAnomalyCount: 0,
        downbeatObservedCount: frames.observed,
        downbeatConflictCount: frames.conflicts
      }
    : sequence.metrics
  const phases = frames?.phases ?? [{ startIndex: 0, phase: sequence.downbeatPhase }]
  return fitAndAudit({ ...options, points, phases, evidenceMetrics })
}

const fitAndAudit = (params: {
  continuous?: boolean
  review?: {
    reason: 'downbeat' | 'pulse'
    otherBeats: () => readonly number[]
    complete?: CompletePulse
  }
  onsets?: Float32Array
  localPeaks?: Parameters<typeof hasLocalPulseConflict>[0]
  durationAudioSec: number
  policy: DynamicBeatGridPolicy
  minBpm: number
  maxBpm: number
  points: DynamicFitPoint[]
  phases: FramePhase[]
  evidenceMetrics: DynamicEvidenceMetrics
}): DynamicGridOutcome => {
  const { durationAudioSec, policy, minBpm, maxBpm, points, phases, evidenceMetrics } = params
  const sections = params.continuous
    ? fitContinuousPulse(points, phases, policy, minBpm, maxBpm, durationAudioSec, params.onsets)
    : fitBarSections(points, phases, policy, minBpm, maxBpm)
  if (sections.status !== 'ok') return sections
  const { fits, downbeatPhases } = sections
  const clipsResult = buildClips(fits, downbeatPhases, durationAudioSec, policy)
  if (clipsResult.status !== 'ok') {
    return { status: 'unresolved', reason: clipsResult.reason }
  }
  const map = createSongBeatGridMapV2FromClips(clipsResult.clips, 'analysis', {
    allowSingleClip: true,
    durationSec: durationAudioSec
  })
  if (!map) {
    return { status: 'unresolved', reason: 'grid-map-normalization-failed' }
  }
  if (map.clips.length !== fits.length) {
    return { status: 'unresolved', reason: 'grid-map-clip-count-mismatch' }
  }
  const runtimeShape = validateRuntimeShape(map, durationAudioSec)
  if (runtimeShape.status !== 'ok') {
    return { status: 'unresolved', reason: runtimeShape.reason }
  }
  const runtime = createSongBeatGridRuntimeV2(map, durationAudioSec)
  if (!runtime) return { status: 'unresolved', reason: 'runtime-grid-failed' }
  const complete = params.review?.complete
  const reviewTailBeats = complete
    ? reviewTailLimit(policy, durationAudioSec, fits[fits.length - 1].bpm)
    : undefined
  const auditResult = auditDynamicBeatGridRuntime({
    continuous: params.continuous,
    completeReview: reviewTailBeats === undefined ? undefined : { maxTailBeats: reviewTailBeats },
    lines: runtime.lines,
    points,
    policy
  })
  if (auditResult.status !== 'ok') {
    return { status: 'unresolved', reason: auditResult.reason }
  }
  const excludedBeatCount = fits.reduce((total, fit) => total + fit.excludedCount, 0)
  const auditReason = auditFailureReason({
    audit: auditResult.audit,
    disputedDownbeat: params.review?.reason === 'downbeat',
    reviewTailBeats,
    points,
    inferredMissingBeatCount: evidenceMetrics.inferredMissingBeatCount,
    excludedBeatCount,
    policy
  })
  if (auditReason) return { status: 'unresolved', reason: auditReason }
  if (params.localPeaks) {
    const tracker = params.continuous ? 'continuous' : 'plp'
    if (
      hasLocalPulseConflict(
        params.localPeaks,
        runtime.lines,
        policy,
        complete ? 'complete' : params.review ? 'review' : 'strict'
      )
    )
      return { status: 'unresolved', reason: `${tracker}-local-pulse-conflict` }
    // 稀疏段可能没有足够的峰参加局部复核。按最终匹配到实测峰的拍序限制内部空档。
    const pairs = auditResult.audit.matchedPairs
    for (let i = 1; i < pairs.length; i++) {
      const start = pairs[i - 1].lineIndex
      const end = pairs[i].lineIndex
      const unsupported = params.continuous
        ? hasUnsupportedBeatGap(params.localPeaks, runtime.lines, start, end, policy)
        : end - start > policy.maxInferredGapBeats
      if (!unsupported) continue
      if (
        params.review &&
        supportsReviewGap(
          runtime.lines,
          start,
          end,
          points,
          pairs[i].pointIndex,
          params.review.otherBeats(),
          policy
        )
      )
        continue
      if (
        complete &&
        supportsTrackedGap({
          pulse: complete,
          peaks: params.localPeaks,
          lines: runtime.lines,
          start,
          end,
          ordinal: points[pairs[i - 1].pointIndex].ordinal,
          minBpm,
          policy
        })
      )
        continue
      return { status: 'unresolved', reason: `${tracker}-unobserved-gap` }
    }
  }

  return success({
    reviewReason: params.review?.reason,
    fits,
    points,
    map,
    durationAudioSec,
    evidenceMetrics,
    audit: auditResult.audit,
    minBpm,
    maxBpm,
    policy
  })
}
