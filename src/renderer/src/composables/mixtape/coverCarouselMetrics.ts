import { harmonyMove, keyRelation, type HarmonyMode } from '@shared/mixtapeHarmony'
import { pairKeys } from '@shared/mixtapeKeyChange'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { findUncoveredSilenceGaps } from './mixtapeExportFlightCheck'
import { hasStudioStemAssets } from './mixtapeStudioStem'
import { summarizeInspectorTransitionMeta } from './studioInspectorSummary'
import { diagnoseTransitionAdvisor, type TransitionAdvisorReport } from './studioTransitionAdvisor'
import { detectTransitionBassClash, detectTransitionClash } from './studioTransitionClash'
import { transitionMusicalClock } from './timelineBeatNavigation'
import { sampleClipLength, sampleSourceDuration } from './timelineSampleClips'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { MixtapeTrack } from './types'

export function computeTimelineSampleSpans(
  tracks: readonly MixtapeTrack[],
  clips: readonly MixtapeSampleClip[],
  resolveTrackDurationSeconds: (track: MixtapeTrack) => number
): { startSec: number; endSec: number }[] {
  const trackById = new Map(tracks.map((track) => [track.id, track]))
  return clips.flatMap((clip) => {
    const srcTrack = trackById.get(clip.trackId)
    const dur =
      clip.externalSource?.durationSec ??
      (srcTrack ? sampleSourceDuration(srcTrack, resolveTrackDurationSeconds, clip) : 0)
    const len = sampleClipLength(clip, dur)
    return len > 0 ? [{ startSec: clip.startSec, endSec: clip.startSec + len }] : []
  })
}

export function coverPairId(row: TransitionDirectoryRow): string {
  return JSON.stringify(row.items.map(({ track }) => track.id))
}

export function computeCoverJoinGapState(
  songEndSec: number,
  nextStartSec: number | undefined,
  hasLink: boolean,
  sampleSpans: readonly { startSec: number; endSec: number }[],
  minGapSec = 0.15
): { rawGapSec: number; uncoveredGapSec: number; sampleBridge: boolean } {
  if (hasLink || nextStartSec === undefined) {
    return { rawGapSec: 0, uncoveredGapSec: 0, sampleBridge: false }
  }
  const rawGapSec = Math.max(0, nextStartSec - songEndSec)
  const uncoveredGapSec =
    rawGapSec > minGapSec
      ? findUncoveredSilenceGaps(songEndSec, nextStartSec, sampleSpans, minGapSec).reduce(
          (sum, gap) => sum + (gap.end - gap.start),
          0
        )
      : 0
  return {
    rawGapSec,
    uncoveredGapSec,
    sampleBridge: rawGapSec > minGapSec && uncoveredGapSec < minGapSec
  }
}

export function computeCoverTransitionBars(
  link: TransitionDirectoryRow | undefined,
  resolveTrackSourceDurationSeconds: (track: MixtapeTrack) => number
): number {
  if (!link) return 0
  const clock = transitionMusicalClock(link.items[0], resolveTrackSourceDurationSeconds)
  const rawBars = (clock.beatAt(link.end) - clock.beatAt(link.start)) / 4
  if (rawBars >= 100) return Math.round(rawBars)
  if (rawBars >= 10) return Number(rawBars.toFixed(1))
  return Number(rawBars.toFixed(2))
}

export function computeCoverPairMetrics(
  outTrack: Pick<MixtapeTrack, 'originalBpm' | 'bpm' | 'energyScore'>,
  inTrack: Pick<MixtapeTrack, 'originalBpm' | 'bpm' | 'energyScore'> | undefined,
  energyPrefix: string
): {
  bpmDiff: number | null
  bpmWarn: boolean
  energyLabel: string
  energyTransition: string
} {
  const firstBpm = Number(outTrack.originalBpm ?? outTrack.bpm)
  const nextBpm = inTrack ? Number(inTrack.originalBpm ?? inTrack.bpm) : NaN
  const bpmDiff =
    Number.isFinite(firstBpm) && firstBpm > 0 && Number.isFinite(nextBpm) && nextBpm > 0
      ? Number((nextBpm - firstBpm).toFixed(1))
      : null
  const bpmWarn = bpmDiff !== null && Math.abs(bpmDiff) / firstBpm > 0.08
  const outEnergy = outTrack.energyScore
  const inEnergy = inTrack?.energyScore
  const energyLabel =
    typeof outEnergy === 'number' && Number.isFinite(outEnergy)
      ? `${energyPrefix} ${Math.round(outEnergy * 100)}%`
      : ''
  let energyTransition = ''
  if (
    typeof outEnergy === 'number' &&
    Number.isFinite(outEnergy) &&
    typeof inEnergy === 'number' &&
    Number.isFinite(inEnergy)
  ) {
    const outPct = Math.round(outEnergy * 100)
    const inPct = Math.round(inEnergy * 100)
    const diff = inPct - outPct
    const arrow = diff >= 8 ? '↑' : diff <= -8 ? '↓' : '→'
    energyTransition = `${energyPrefix} ${outPct}% → ${inPct}% ${arrow}`
  }
  return { bpmDiff, bpmWarn, energyLabel, energyTransition }
}

export function describeCoverPairKeys(
  row: TransitionDirectoryRow,
  rules: HarmonyMode,
  formatArrangementKey: (track: MixtapeTrack) => string,
  t: (key: string) => string
) {
  const [a, b] = row.items.map((item) => item.track)
  const { first, second } = pairKeys(a, b)
  const mode = a.studioKeyChanges?.[b.id]?.mode
  const match = keyRelation(first, second, rules)
  const state = mode ?? match ?? 'unknown'
  const description = mode
    ? t(mode === 'swap' ? 'mixtape.studio.keySwap' : 'mixtape.studio.keyManual')
    : match
      ? t('mixtape.studio.move_' + harmonyMove(first, second, rules))
      : t('mixtape.studio.keyMissing')
  const label = [
    t('mixtape.studio.keyControl'),
    [a, b].map((track) => formatArrangementKey(track) || '—').join(' → '),
    description
  ].join(' · ')
  return { id: coverPairId(row), state, label, mode }
}

export function buildCoverAdvisorReport(input: {
  row: TransitionDirectoryRow | null | undefined
  stemsBusy: boolean
  canOverlapBars: (bars: 2 | 4 | 8 | 16) => boolean
  resolveTrackSourceDurationSeconds: (track: MixtapeTrack) => number
  resolveTrackDurationSeconds: (track: MixtapeTrack) => number
}): TransitionAdvisorReport | null {
  const { row } = input
  if (!row || row.items.length !== 2) return null
  const meta = summarizeInspectorTransitionMeta(row)
  const vocal = detectTransitionClash(
    row,
    input.resolveTrackSourceDurationSeconds,
    input.resolveTrackDurationSeconds
  )
  const bass = detectTransitionBassClash(row, input.resolveTrackDurationSeconds)
  const maxBars = ([16, 8, 4, 2] as const).find((bars) => input.canOverlapBars(bars)) ?? 2
  return diagnoseTransitionAdvisor({
    bpms: row.bpms,
    compatible: meta.compatible,
    energyTrend: meta.energyTrend,
    hasUnresolvedVocalClash: Boolean(vocal && !vocal.resolved),
    hasUnresolvedBassClash: Boolean(bass && !bass.resolved),
    stemsReady: !input.stemsBusy && row.items.every(({ track }) => hasStudioStemAssets(track)),
    maxAvailableBars: maxBars
  })
}
