import { fitSwap, studioHandoffStyle } from './studioHandoffStyle'
import { replaceOverlapFade, type OverlapFade, type OverlapPreview } from './transitionLengthFade'
import { lockedMixSpans } from '@shared/mixtapePositionLocks'
import { computed, type Ref } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { useTransitionAudition } from './useTransitionAudition'
import type { MixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'
import { planArrangementMove, reverseArrangementChange } from './arrangementMove'
import { transitionMusicalClock } from './timelineBeatNavigation'
import { resolveTrackOverlap } from './trackOverlap'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { resizeTrackAutomation, stretchOverlapBeats } from './transitionResize'
import type { ArrangementChanges } from '@shared/mixtapeSampleClips'
import type { TransitionPair } from './transitionPresets'

type EdgeEdit = 'start' | 'end' | 'auto' | { shiftBeats: number }

export function useTransitionResize(
  mix: ReturnType<typeof useMixtape>,
  audition: ReturnType<typeof useTransitionAudition>,
  editor: MixtapeGainEnvelopeEditor,
  busy: Ref<boolean>,
  notify: (s: string) => void
) {
  function plan(
    bars: number | null,
    pair?: TransitionPair | null,
    edge: EdgeEdit = 'start',
    fade: OverlapFade = 'keep'
  ):
    | { reason: NonNullable<OverlapPreview['reason']> }
    | { change: ArrangementChanges; start: number; end: number } {
    if (bars !== null && (!Number.isSafeInteger(bars) || bars < 1)) return { reason: 'space' }
    const items = mix.laneTracks.value.flat()
    const a = items.find((i) => i.track.id === pair?.outgoing),
      b = items.find((i) => i.track.id === pair?.incoming)
    if (!a || !b || !pair) return { reason: 'space' }
    const songClock = (item: typeof a, start: number) => {
      const snap = buildTrackRuntimeTempoSnapshot({
        track: start === item.track.startSec ? item.track : { ...item.track, startSec: start },
        sourceDurationSec: mix.resolveTrackSourceDurationSeconds(item.track)
      })
      return {
        start,
        duration: snap.durationSec,
        base: snap.baseDurationSec,
        cuts: snap.timeMapInput.localCuts
      }
    }
    const out = songClock(a, a.startSec),
      incoming = songClock(b, b.startSec)
    const outEnd = out.start + Math.min(out.duration, a.track.mixOutSec ?? Infinity)
    const clock = transitionMusicalClock(a, mix.resolveTrackSourceDurationSeconds)
    const oldEnd = Math.min(
      outEnd,
      incoming.start + Math.min(incoming.duration, b.track.mixOutSec ?? Infinity)
    )
    const naturalEnd = out.start + out.duration
    // In Studio keep the incoming downbeat in place while there is outgoing audio to reveal.
    // A longer blend uses the rest of that audio, then brings the downstream group forward.
    const wantedEnd = bars === null ? oldEnd : clock.timeAt(clock.beatAt(b.startSec) + bars * 4)
    const shift = typeof edge === 'object' ? edge.shiftBeats : undefined
    if (
      shift !== undefined &&
      (!Number.isSafeInteger(shift) ||
        clock.beatAt(b.startSec) + shift < clock.beatAt(a.startSec) - 0.0001)
    )
      return { reason: 'space' }
    const end =
      shift !== undefined
        ? clock.timeAt(clock.beatAt(oldEnd) + shift)
        : edge === 'start'
          ? outEnd
          : edge === 'auto'
            ? Math.min(naturalEnd, wantedEnd)
            : wantedEnd
    const moveStart = edge === 'start' || (edge === 'auto' && wantedEnd > naturalEnd + 0.0001)
    const start =
      shift !== undefined
        ? clock.timeAt(clock.beatAt(b.startSec) + shift)
        : moveStart && bars !== null
          ? clock.timeAt(clock.beatAt(end) - bars * 4)
          : b.startSec
    const delta = start - b.startSec
    const sameSpan = Math.abs(delta) < 0.0001 && Math.abs(end - oldEnd) < 0.0001
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return { reason: 'space' }
    if (sameSpan && edge !== 'auto' && fade === 'keep') return { reason: 'current' }
    const spans = items.map((i) => ({
      id: i.track.id,
      lane: i.laneIndex,
      start: i.startSec,
      duration: mix.resolveTrackDurationSeconds(i.track),
      positionLockIds: i.track.positionLockIds
    }))
    const selection = new Set(
      items
        .filter((i) => i.track.id !== a.track.id && i.startSec >= b.startSec)
        .map((i) => i.track.id)
    )
    // Free samples follow the downstream arrangement; attached ones already follow their source.
    for (const clip of mix.sampleClips.clips.value)
      if (clip.followOffsetSec === undefined && clip.startSec >= b.startSec)
        selection.add('sample:' + clip.id)
    const movement = planArrangementMove(
      spans,
      mix.sampleClips.clips.value,
      mix.sampleClips.rawClips.value,
      selection,
      b.startSec,
      false
    )
    if (movement.ids.has(a.track.id)) return { reason: 'locked' }
    const locks = lockedMixSpans(spans.map((s) => ({ ...s, end: s.start + s.duration })))
    if (
      locks.some(
        (s) =>
          s.end > s.start &&
          s.start < Math.max(oldEnd, end) - 0.0002 &&
          s.end > Math.min(start, b.startSec) + 0.0002
      )
    )
      return { reason: 'locked' }
    if (
      edge === 'auto' &&
      end < outEnd &&
      locks.some((s) => s.end > s.start && s.start < outEnd && s.end > end)
    )
      return { reason: 'locked' }
    if (
      start < a.startSec - 0.0001 ||
      start < 0 ||
      Math.abs(movement.clamp(delta) - delta) > 0.00011
    )
      return { reason: 'space' }
    if (
      (edge === 'end' || shift !== undefined) &&
      (Math.abs(oldEnd - outEnd) > 0.0002 || end > out.start + out.duration + 0.0001)
    )
      return { reason: 'space' }
    const change = movement.change(delta)
    const trim =
      edge === 'auto'
        ? Number((end - out.start).toFixed(4))
        : Math.abs(end - naturalEnd) < 0.0001
          ? null
          : Number((end - out.start).toFixed(4))
    if (edge !== 'start' && trim !== (a.track.mixOutSec ?? null))
      change.mixOut = { id: a.track.id, before: a.track.mixOutSec ?? null, after: trim }
    if (change.mixOut) {
      // Legacy arrangements infer later starts from preceding durations. Pin those starts
      // during the trim and restore their implicit placement when the edit is undone.
      const moved = new Set(change.positions.map((position) => position.id))
      for (const item of items) {
        if (
          item !== a &&
          item.track.startSec === undefined &&
          item.startSec >= b.startSec &&
          !moved.has(item.track.id)
        )
          change.positions.push({
            id: item.track.id,
            before: item.startSec,
            after: item.startSec,
            beforeImplicit: true
          })
      }
    }
    const starts = new Map(change.positions.map((p) => [p.id, p.after]))
    const placed = starts.has(b.track.id) ? songClock(b, starts.get(b.track.id)!) : incoming
    if (placed.start + Math.min(placed.duration, b.track.mixOutSec ?? Infinity) < end - 0.0002)
      return { reason: 'space' }
    // The directory can show a subrange within a three-song overlap. Never resize
    // that subrange as if it were the full two-song transition.
    for (const item of items) {
      if (item === a || item === b) continue
      const position = starts.get(item.track.id) ?? item.startSec
      if (
        (item.startSec < oldEnd - 0.0002 &&
          item.startSec + mix.resolveTrackDurationSeconds(item.track) > b.startSec + 0.0002) ||
        (position < end - 0.0002 &&
          position +
            Math.min(songClock(item, position).duration, item.track.mixOutSec ?? Infinity) >
            placed.start + 0.0002)
      )
        return { reason: 'space' }
    }
    const previous = { start: b.startSec, end: oldEnd },
      next = { start: placed.start, end }
    const stretch = stretchOverlapBeats(previous, next, clock)
    const outgoingEdits = sameSpan
      ? []
      : resizeTrackAutomation(a.track, out, out, previous, next, stretch)
    const incomingEdits = sameSpan
      ? []
      : resizeTrackAutomation(b.track, incoming, placed, previous, next, stretch)
    if (!outgoingEdits || !incomingEdits) return { reason: 'curve' }
    const automation = [...outgoingEdits, ...incomingEdits]
    if (!sameSpan) {
      const durationOf = mix.resolveTrackSourceDurationSeconds
      const old = studioHandoffStyle({ ...previous, items: [a, b] }, durationOf)
      if (old?.swaps.length) {
        const projected = studioHandoffStyle(
          { ...next, items: [a, { ...b, startSec: placed.start }] },
          durationOf
        )!
        for (const swap of old.swaps) {
          if (fade !== 'keep' && swap.param === 'volume') continue
          const timing = fitSwap(swap.timing, old.beats, projected.beats, true)
          if (!projected.planSwap(swap.param, timing, swap.strength, automation))
            return { reason: 'curve' }
        }
      }
    }
    if (
      fade !== 'keep' &&
      (!replaceOverlapFade(a.track, out, next, true, fade, automation) ||
        !replaceOverlapFade(b.track, placed, next, false, fade, automation))
    )
      return { reason: 'curve' }
    if (!change.positions.length && !change.mixOut && !automation.length)
      return { reason: 'current' }
    const implicit = new Set(
      items.filter((i) => i.track.startSec === undefined).map((i) => i.track.id)
    )
    for (const pos of change.positions) if (implicit.has(pos.id)) pos.beforeImplicit = true
    change.transition = {
      layout: items.map((i) => ({
        id: i.track.id,
        startSec: i.startSec,
        ...(implicit.has(i.track.id) && { implicitStart: true as const }),
        locks: [...(i.track.positionLockIds ?? [])]
      })),
      automation
    }
    return { change, start: placed.start, end }
  }
  const choicesFor = (pair?: TransitionPair | null) =>
    [4, 8, 16, 32].map((bars) => ({ bars, ...plan(bars, pair) }))
  const choices = computed(() => choicesFor(audition.session.value?.pair))
  async function resize(
    bars: number | null,
    selectedPair?: TransitionPair,
    edge: EdgeEdit = 'start',
    fade: OverlapFade = 'keep'
  ) {
    const pair = selectedPair ?? audition.session.value?.pair,
      project = mix.mixtapePlaylistId.value
    if (
      !pair ||
      busy.value ||
      (!selectedPair && !audition.ready.value) ||
      (bars !== null && (!Number.isSafeInteger(bars) || bars < 1))
    )
      return
    const { outgoing, incoming } = pair
    const option = plan(bars, pair, edge, fade)
    if (!('change' in option)) {
      if (option.reason !== 'current') notify(mix.t('mixtape.transitionSize.' + option.reason))
      return
    }
    async function apply(change: ArrangementChanges) {
      if (busy.value || mix.mixtapePlaylistId.value !== project) return false
      busy.value = true
      try {
        await Promise.all([
          editor.flushPendingMixEnvelopePersist(),
          editor.flushPendingVolumeMutePersist()
        ])
        if (mix.mixtapePlaylistId.value !== project) return false
        const selected = audition.session.value?.pair
        const reopen = selected?.outgoing === outgoing && selected?.incoming === incoming
        const playing = audition.playingOrStarting.value
        if (reopen) audition.suspend()
        const restart = mix.transportPlaying.value || mix.transportDecoding.value
        const success = await mix.sampleClips.apply(change)
        if (mix.mixtapePlaylistId.value !== project) return false
        mix.clearTimelineLayoutCache()
        mix.updateTimelineWidth(false)
        mix.scheduleTimelineDraw()
        mix.scheduleFullPreRender()
        mix.scheduleWorkerPreRender()
        if (success && restart && !reopen) void mix.startTransportFrom(mix.playheadSec.value)
        if (reopen && selected === audition.session.value?.pair) {
          const items = mix.laneTracks.value.flat()
          const b = items.find((i) => i.track.id === incoming)
          const overlap =
            b &&
            resolveTrackOverlap(items, b.track.id, b.startSec + 0.0002, (i) =>
              mix.resolveTrackDurationSeconds(i.track)
            )
          if (overlap?.items.some((i) => i.track.id === outgoing)) {
            audition.open(overlap, overlap.start, {
              autoplay: playing,
              fullLength: true,
              source: audition.session.value?.source
            })
            audition.focusRange()
          } else audition.close()
        }
        if (!success) notify(mix.t('mixtape.transitionMove.failed'))
        return success
      } finally {
        busy.value = false
      }
    }
    if (await apply(option.change))
      editor.pushExternalUndoStep(
        () => apply(reverseArrangementChange(option.change)),
        () => apply(option.change)
      )
  }
  function preview(
    bars: number | null,
    pair: TransitionPair | null | undefined,
    fade: OverlapFade
  ): OverlapPreview {
    const result = plan(bars, pair, 'auto', fade)
    return 'change' in result ? { start: result.start, end: result.end } : result
  }
  function previewSlide(pair: TransitionPair, shiftBeats: number): OverlapPreview {
    const result = plan(null, pair, { shiftBeats })
    return 'change' in result ? { start: result.start, end: result.end } : result
  }
  return { choices, choicesFor, resize, preview, previewSlide }
}
