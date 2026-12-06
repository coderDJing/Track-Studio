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

export function useTransitionResize(
  mix: ReturnType<typeof useMixtape>,
  audition: ReturnType<typeof useTransitionAudition>,
  editor: MixtapeGainEnvelopeEditor,
  busy: Ref<boolean>,
  notify: (s: string) => void
) {
  function plan(
    bars: number,
    pair?: TransitionPair | null
  ): { reason: 'current' | 'locked' | 'space' | 'curve' } | { change: ArrangementChanges } {
    const items = mix.laneTracks.value.flat()
    const a = items.find((i) => i.track.id === pair?.outgoing),
      b = items.find((i) => i.track.id === pair?.incoming)
    if (!a || !b || !pair) return { reason: 'space' }
    const songClock = (item: typeof a, start: number) => {
      const snap = buildTrackRuntimeTempoSnapshot({
        track: start === item.startSec ? item.track : { ...item.track, startSec: start },
        sourceDurationSec: mix.resolveTrackSourceDurationSeconds(item.track)
      })
      return { start, duration: snap.durationSec, base: snap.baseDurationSec }
    }
    const out = songClock(a, a.startSec),
      incoming = songClock(b, b.startSec)
    const end = out.start + out.duration
    const clock = transitionMusicalClock(a, mix.resolveTrackSourceDurationSeconds)
    const start = clock.timeAt(clock.beatAt(end) - bars * 4)
    const delta = start - b.startSec
    const oldEnd = Math.min(end, incoming.start + incoming.duration)
    const currentStart = clock.timeAt(clock.beatAt(oldEnd) - bars * 4)
    if (Math.abs(currentStart - b.startSec) < 0.001) return { reason: 'current' }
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
    if (
      start < a.startSec - 0.0001 ||
      start < 0 ||
      Math.abs(movement.clamp(delta) - delta) > 0.00011
    )
      return { reason: 'space' }
    const change = movement.change(delta)
    const starts = new Map(change.positions.map((p) => [p.id, p.after]))
    const placed = songClock(b, starts.get(b.track.id)!)
    if (placed.start + placed.duration < end - 0.0002) return { reason: 'space' }
    // The directory can show a subrange within a three-song overlap. Never resize
    // that subrange as if it were the full two-song transition.
    for (const item of items) {
      if (item === a || item === b) continue
      const position = starts.get(item.track.id) ?? item.startSec
      if (
        (item.startSec < oldEnd - 0.0002 &&
          item.startSec + mix.resolveTrackDurationSeconds(item.track) > b.startSec + 0.0002) ||
        (position < end - 0.0002 &&
          position + songClock(item, position).duration > placed.start + 0.0002)
      )
        return { reason: 'space' }
    }
    const previous = { start: b.startSec, end: oldEnd },
      next = { start: placed.start, end }
    const stretch = stretchOverlapBeats(previous, next, clock)
    const outgoingEdits = resizeTrackAutomation(a.track, out, out, previous, next, stretch)
    const incomingEdits = resizeTrackAutomation(b.track, incoming, placed, previous, next, stretch)
    if (!outgoingEdits || !incomingEdits) return { reason: 'curve' }
    change.transition = {
      layout: items.map((i) => ({
        id: i.track.id,
        startSec: i.startSec,
        locks: [...(i.track.positionLockIds ?? [])]
      })),
      automation: [...outgoingEdits, ...incomingEdits]
    }
    return { change }
  }
  const choicesFor = (pair?: TransitionPair | null) =>
    [4, 8, 16, 32].map((bars) => ({ bars, ...plan(bars, pair) }))
  const choices = computed(() => choicesFor(audition.session.value?.pair))
  async function resize(bars: number, selectedPair?: TransitionPair) {
    const pair = selectedPair ?? audition.session.value?.pair,
      project = mix.mixtapePlaylistId.value
    if (
      !pair ||
      busy.value ||
      (!selectedPair && !audition.ready.value) ||
      ![4, 8, 16, 32].includes(bars)
    )
      return
    const { outgoing, incoming } = pair
    const option = plan(bars, pair)
    if (!('change' in option)) return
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
        const playing = audition.playing.value
        if (reopen) audition.suspend()
        const success = await mix.sampleClips.apply(change)
        if (mix.mixtapePlaylistId.value !== project) return false
        mix.clearTimelineLayoutCache()
        mix.updateTimelineWidth(false)
        mix.scheduleTimelineDraw()
        mix.scheduleFullPreRender()
        mix.scheduleWorkerPreRender()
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
  return { choices, choicesFor, resize }
}
