import { onScopeDispose, ref, watch, type WatchStopHandle } from 'vue'
import type { useMixtape } from '../useMixtape'
import {
  mixtapeGlobalTempoEnvelope,
  mixtapeGlobalTempoPhaseOffsetSec
} from './mixtapeGlobalTempoState'
import type { resolveTrackOverlap } from './trackOverlap'
import { transitionBeatClock } from './timelineBeatNavigation'
import {
  findTransitionLevelDrop,
  measureBeatLevels,
  transitionBeatIntervals,
  type LevelResult
} from './transitionLevels'

export type CheckState = { title: string; detail?: string; preview: number; start: number } & (
  { kind: 'busy' } | { kind: 'error'; message: string } | LevelResult
)

export function useTransitionLevelCheck(mixtape: ReturnType<typeof useMixtape>) {
  const result = ref<CheckState | null>(null)
  let generation = 0
  let unwatch: WatchStopHandle | undefined
  const close = () => {
    generation++
    unwatch?.()
    unwatch = undefined
    result.value = null
  }
  onScopeDispose(close)
  const check = async (overlap: NonNullable<ReturnType<typeof resolveTrackOverlap>>) => {
    close()
    const request = generation
    const stale = () => request !== generation
    const layout = mixtape.laneTracks.value.flat()
    const spans = layout.map((item) => ({
      id: item.track.id,
      start: item.startSec,
      end: item.startSec + mixtape.resolveTrackDurationSeconds(item.track)
    }))
    const min = Math.min(0, ...spans.map((span) => span.start))
    const timeAt = transitionBeatClock(
      overlap.items[0],
      overlap.start,
      mixtape.resolveTrackSourceDurationSeconds
    )
    const base = {
      title: overlap.items.map((item) => mixtape.resolveTrackTitle(item.track)).join(' → '),
      preview: Math.max(min, timeAt(-4)),
      start: overlap.start
    }
    result.value = { ...base, kind: 'busy' }
    unwatch = watch(
      [
        mixtape.tracks,
        mixtape.mixtapeMixMode,
        mixtape.mixtapePlaylistId,
        mixtapeGlobalTempoEnvelope,
        mixtapeGlobalTempoPhaseOffsetSec
      ],
      close,
      { deep: true }
    )
    try {
      const intervals = transitionBeatIntervals(timeAt, min, overlap.end)
      const levels: ReturnType<typeof measureBeatLevels> = []
      if (intervals.filter((interval) => interval.beat > 0).length >= 2) {
        for (let i = 0; i < intervals.length; i += 64) {
          const chunk = intervals.slice(i, i + 64)
          // Give filters and time stretch a lead-in before measuring the first sample.
          const start = Math.max(min, chunk[0].start - 0.25)
          const end = chunk[chunk.length - 1].end
          const trackIds = spans
            .filter((span) => span.start < end && span.end > start)
            .map((span) => span.id)
          const audio = await mixtape.transitionAudio.render({ start, end, trackIds }, stale)
          if (stale()) return
          levels.push(...measureBeatLevels(audio, start, chunk))
        }
      }
      const drop = findTransitionLevelDrop(levels)
      if (drop.kind === 'drop' && overlap.items.length === 2) {
        const focused = intervals.filter((b) => b.beat >= drop.first - 4 && b.beat <= drop.last)
        const start = focused[0].start,
          end = focused[focused.length - 1].end
        const readings = []
        for (const { track, startSec } of overlap.items) {
          const from = Math.max(start, startSec)
          if (from >= end) {
            readings.push({ before: -120, during: -120 })
            continue
          }
          const audio = await mixtape.transitionAudio.render(
            { start: from, end, trackIds: [track.id] },
            stale
          )
          if (stale()) return
          const bars = measureBeatLevels(audio, from, focused)
          readings.push({
            before: Math.max(-120, ...bars.filter((b) => b.beat < drop.first).map((b) => b.db)),
            during: Math.max(-120, ...bars.filter((b) => b.beat >= drop.first).map((b) => b.db))
          })
        }
        const [a, b] = readings
        const detail =
          a.before - a.during >= 6 && b.during < a.before - 6
            ? mixtape.t('mixtape.levelCheck.gap', {
                a: overlap.items[0].track.title,
                b: overlap.items[1].track.title
              })
            : mixtape.t('mixtape.levelCheck.sides', {
                a: Math.round(a.during),
                b: Math.round(b.during)
              })
        result.value = { ...base, ...drop, detail, preview: Math.max(min, timeAt(drop.first - 3)) }
      } else result.value = { ...base, ...drop }
    } catch (error) {
      if (!stale())
        result.value = {
          ...base,
          kind: 'error',
          message:
            error instanceof Error ? error.message : mixtape.t('mixtape.outputProgressFailed')
        }
    }
  }
  const audition = () => {
    const state = result.value
    if (state) void mixtape.startTransportFrom(state.preview, state.start)
  }
  return { result, close, check, audition }
}
