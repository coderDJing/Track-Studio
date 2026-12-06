import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import { warmPendingTransitions } from './warmPendingTransitions'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM, sampleMixEnvelopeAtSec } from './gainEnvelope'
import {
  filterBarAt,
  presetEnvelope,
  type HandoffLane,
  type HandoffStyle
} from './transitionPresets'
import { ECHO_TAPS } from '@shared/mixtapeEchoOut'
import { zoomToTimelineRange } from './timelineRangeZoom'
import { computed, onScopeDispose, ref, shallowRef, watch, type WatchStopHandle } from 'vue'
import type { useMixtape } from '../useMixtape'
import { TIMELINE_SIDE_PADDING_PX } from './constants'
import { transitionBeatClock, transitionMusicalClock } from './timelineBeatNavigation'
import { rangeTrackIds } from './rangeTrackIds'
import {
  mixtapeGlobalTempoEnvelope,
  mixtapeGlobalTempoPhaseOffsetSec
} from './mixtapeGlobalTempoState'
import type { MixtapeTrack, TimelineTrackLayout } from './types'
import type { resolveTrackOverlap } from './trackOverlap'
import type { TransitionPair, TransitionRange } from './transitionPresets'

type Overlap = NonNullable<ReturnType<typeof resolveTrackOverlap>>
type AuditionSource = 'timeline' | 'songOrder' | 'playhead'
type Version = 'before' | 'current'

export function useTransitionAudition(
  mix: ReturnType<typeof useMixtape>,
  notify: (message: string) => void,
  trackBeats: (item: TimelineTrackLayout, duration: number, downbeatsOnly?: boolean) => number[]
) {
  const session = shallowRef<
    | (TransitionRange & {
        source: AuditionSource
        trackIds: string[]
        names: string[]
        onBeat: boolean
        pair: TransitionPair | null
        trackOverrides?: ReadonlyMap<string, MixtapeTrack>
      })
    | null
  >(null)
  warmPendingTransitions(mix)
  const version = ref<Version>('current')
  const playing = ref(false)
  const busy = ref(false)
  const ready = ref(false)
  const changed = ref(false)
  let revision = 0
  let baseline: AudioBuffer | null = null
  let current: AudioBuffer | null = null
  let voice: { source: AudioBufferSourceNode; gain: GainNode } | null = null
  let output: ReturnType<typeof mix.transitionAudio.output> | null = null
  let origin = 0
  let pausedAt = 0
  let frame = 0
  let movingAuditionCursor = false
  let stopWatching: WatchStopHandle | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function position() {
    const elapsed = playing.value && output ? output.context.currentTime - origin : pausedAt
    return Math.max(0, elapsed) % (baseline?.duration || 1)
  }
  function drawCursor() {
    if (!session.value || !playing.value) return
    movingAuditionCursor = true
    mix.playheadSec.value = session.value.start + position()
    movingAuditionCursor = false
    mix.playheadVisible.value = true
    frame = requestAnimationFrame(drawCursor)
  }
  function silence() {
    if (!voice) return
    const { source, gain } = voice
    voice = null
    const now = gain.context.currentTime
    gain.gain.cancelAndHoldAtTime(now)
    gain.gain.linearRampToValueAtTime(0, now + 0.008)
    source.onended = () => {
      source.disconnect()
      gain.disconnect()
    }
    source.stop(now + 0.009)
  }
  function listen(offset: number) {
    const buffer = version.value === 'before' ? baseline : current
    if (!buffer || !output) return
    silence()
    const { context } = output
    const source = context.createBufferSource()
    const gain = context.createGain()
    source.buffer = buffer
    source.loop = true
    source.connect(gain).connect(output.output)
    const now = context.currentTime
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(1, now + 0.008)
    source.start(now, offset % buffer.duration)
    origin = now - offset
    voice = { source, gain }
    playing.value = true
    cancelAnimationFrame(frame)
    drawCursor()
  }
  function stop() {
    cancelAnimationFrame(frame)
    pausedAt = position()
    silence()
    playing.value = false
  }
  function suspend() {
    revision++
    clearTimeout(timer)
    stopWatching?.()
    stopWatching = undefined
    stop()
    ready.value = false
    busy.value = true
  }
  function close() {
    suspend()
    pausedAt = 0
    session.value = null
    baseline = current = null
    output = null
    changed.value = busy.value = ready.value = false
    version.value = 'current'
  }
  function choose(next: Version) {
    if (!ready.value || next === version.value || (next === 'current' && !current)) return
    version.value = next
    if (playing.value) listen(position())
  }
  function toggle() {
    if (playing.value) stop()
    else if (ready.value) listen(pausedAt)
  }
  async function render(initial: boolean, id: number, autoplay = true, from = 0) {
    const range = session.value
    if (!range || revision !== id) return
    const stale = () => revision !== id
    try {
      const buffer = await mix.transitionAudio.render(
        { ...range, trackIds: rangeTrackIds(mix, range) },
        stale
      )
      if (stale()) return
      current = buffer
      if (initial) {
        baseline = buffer
        ready.value = true
        if (autoplay) listen(from)
        else {
          pausedAt = from
          movingAuditionCursor = true
          mix.playheadSec.value = range.start + from
          mix.playheadVisible.value = true
          movingAuditionCursor = false
        }
      } else if (playing.value && version.value === 'current') listen(position())
      busy.value = false
    } catch (error) {
      if (stale()) return
      close()
      notify(error instanceof Error ? error.message : mix.t('mixtape.outputProgressFailed'))
    }
  }
  function refreshMaster() {
    if (!session.value || !output) return
    const resume = playing.value
    clearTimeout(timer)
    stop()
    version.value = 'current'
    changed.value = false
    ready.value = false
    busy.value = true
    void render(true, ++revision, resume, pausedAt)
  }
  function resolveTarget(overlap: Overlap, time: number, fullLength = false) {
    const [outgoing, incoming] = overlap.items
    const clock = (sec: number) =>
      transitionBeatClock(outgoing, sec, mix.resolveTrackSourceDurationSeconds)
    // Long overlaps are auditioned in eight-bar phrases around the clicked beat.
    const at = clock(overlap.start)
    let lo = 0,
      hi = 1
    while (at(hi * 32) <= time && hi < 65536) hi *= 2
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2)
      if (at(mid * 32) <= time) lo = mid
      else hi = mid
    }
    const start = fullLength ? overlap.start : Math.max(overlap.start, at(lo * 32))
    const end = fullLength ? overlap.end : Math.min(overlap.end, at((lo + 1) * 32))
    if (!(end - start > 0.001)) return
    const grid = trackBeats(outgoing, mix.resolveTrackDurationSeconds(outgoing.track)).filter(
      (beat) => beat > start + 0.0002 && beat < end - 0.0002
    )
    const middle = (start + end) / 2
    const pivot = grid.length
      ? grid.reduce((a, b) => (Math.abs(a - middle) <= Math.abs(b - middle) ? a : b))
      : middle
    const fromPivot = clock(pivot)
    const origin = outgoing.startSec
    const inWindow = (sec: number) => sec >= start - 0.0002 && sec <= end + 0.0002
    const echoPivot =
      outgoing.track.echoOuts
        ?.map((r) => origin + r.startSec)
        .filter(inWindow)
        .sort((a, b) => Math.abs(a - time) - Math.abs(b - time))[0] ?? pivot
    const echoClock = clock(echoPivot)
    const savedBar = outgoing.track.filterOuts
      ?.map((r) => ({ start: origin + r.startSec, end: origin + r.cutSec }))
      .filter((r) => inWindow(r.start) && inWindow(r.end))
      .sort((a, b) => Math.abs(a.start - time) - Math.abs(b.start - time))[0]
    const pair =
      overlap.items.length === 2
        ? {
            start,
            end,
            overlap: { start: overlap.start, end: overlap.end },
            outgoing: outgoing.track.id,
            incoming: incoming.track.id,
            beatClock: transitionMusicalClock(outgoing, mix.resolveTrackSourceDurationSeconds),
            pivot,
            echoPivot,
            filterBar:
              savedBar ??
              filterBarAt(
                trackBeats(outgoing, mix.resolveTrackDurationSeconds(outgoing.track), true),
                { start, end },
                time,
                (sec) => clock(sec)(4)
              ),
            echoBeatSec:
              echoClock(-1) >= outgoing.startSec - 0.0001 ? echoPivot - echoClock(-1) : undefined,
            fadeStart: Math.max(start, fromPivot(-1)),
            fadeEnd: Math.min(end, fromPivot(1))
          }
        : null
    return { start, end, pair, onBeat: grid.length > 0 }
  }
  function open(
    overlap: Overlap,
    time: number,
    options: {
      autoplay?: boolean
      fullLength?: boolean
      source?: AuditionSource
      trackOverrides?: ReadonlyMap<string, MixtapeTrack>
    } = {}
  ) {
    const { autoplay = true, source = 'timeline', fullLength = source === 'songOrder' } = options
    close()
    mix.handleTransportStop()
    mix.timelineRootRef.value?.focus({ preventScroll: true })
    const target = resolveTarget(overlap, time, fullLength)
    if (!target) return
    const { start, end, pair, onBeat } = target
    session.value = {
      start,
      source,
      end:
        source === 'timeline' && pair?.echoBeatSec && pair.echoPivot !== undefined && onBeat
          ? Math.max(end, pair.echoPivot + Math.max(2.4, ECHO_TAPS * pair.echoBeatSec))
          : end,
      pair,
      onBeat,
      trackOverrides: options.trackOverrides,
      trackIds: overlap.items.map((item) => item.track.id),
      names: overlap.items.map((item) => mix.resolveTrackTitle(item.track))
    }
    busy.value = true
    const id = revision
    const timing = () =>
      overlap.items.map(({ track }) => {
        const item = mix.laneTracks.value.flat().find((it) => it.track.id === track.id)
        return item && [item.startSec, item.laneIndex, mix.resolveTrackDurationSeconds(item.track)]
      })
    const originalTiming = JSON.stringify(timing())
    stopWatching = watch(
      [
        mix.tracks,
        mix.sampleClips.clips,
        mixtapeGlobalTempoEnvelope,
        mixtapeGlobalTempoPhaseOffsetSec
      ],
      () => {
        if (JSON.stringify(timing()) !== originalTiming) {
          close()
          notify(mix.t('mixtape.audition.reopen'))
          return
        }
        if (!ready.value) return
        revision++
        changed.value = true
        busy.value = true
        clearTimeout(timer)
        const latest = revision
        timer = setTimeout(() => void render(false, latest), 160)
      },
      { deep: true }
    )
    try {
      output = mix.transitionAudio.output()
      void output.context
        .resume()
        .then(() => render(true, id, autoplay))
        .catch(() => {
          if (revision !== id) return
          close()
          notify(mix.t('mixtape.transportNoPlayableTracks'))
        })
    } catch {
      close()
      notify(mix.t('mixtape.transportNoPlayableTracks'))
    }
  }
  function focusRange() {
    const range = session.value
    if (range) void zoomToTimelineRange(mix, range.start, range.end, 0.78)
  }
  function markRange(range: TransitionRange | null | undefined) {
    if (!range) return undefined
    const scale = mix.resolveSampleTimelineScale()
    return {
      left: `${TIMELINE_SIDE_PADDING_PX + range.start * scale - mix.timelineScrollLeft.value}px`,
      width: `${(range.end - range.start) * scale}px`
    }
  }
  watch(
    mix.playheadSec,
    () => {
      if (session.value && !movingAuditionCursor) close()
    },
    { flush: 'sync' }
  )
  watch([mix.mixtapeMixMode, mix.mixtapePlaylistId], close, { flush: 'sync' })
  watch(
    [
      mix.transportPlaying,
      mix.transportDecoding,
      mix.outputDialogVisible,
      mix.beatAlignDialogVisible,
      mix.autoGainDialogVisible,
      mix.chapterDialogVisible
    ],
    (flags) => {
      if (session.value && flags.some(Boolean)) close()
    },
    { flush: 'sync' }
  )
  onScopeDispose(close)
  return {
    session,
    markRange,
    laneStyle(lane: HandoffLane): HandoffStyle | null {
      const pair = session.value?.pair
      if (!pair) return null
      const layout = mix.laneTracks.value.flat()
      const out = layout.find((i) => i.track.id === pair.outgoing),
        incoming = layout.find((i) => i.track.id === pair.incoming)
      if (!out || !incoming) return null
      const clock = transitionBeatClock(out, pair.pivot, mix.resolveTrackSourceDurationSeconds)
      const interval = {
        ...pair,
        fadeStart: Math.max(pair.start, clock(-4)),
        fadeEnd: Math.min(pair.end, clock(4))
      }
      const styles: HandoffStyle[] = ['cut', 'hold', 'off', 'crossfade', 'twoBars']
      for (const style of styles) {
        const matches = [out, incoming].every((item) => {
          const saved = item.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[lane]] ?? []
          const expected = presetEnvelope(
            style === 'crossfade' || style === 'twoBars' ? 'crossfade' : 'cut',
            interval,
            item === out,
            item.startSec,
            mix.resolveTrackDurationSeconds(item.track),
            saved,
            lane,
            style
          )
          return [0.02, 0.2, 0.4, 0.6, 0.8, 0.98].every((f) => {
            const sec = pair.start + (pair.end - pair.start) * f - item.startSec
            return (
              Math.abs(
                sampleMixEnvelopeAtSec(lane, saved, sec) -
                  sampleMixEnvelopeAtSec(lane, expected, sec)
              ) < 0.001
            )
          })
        })
        if (matches) return style
      }
      return null
    },
    followMovedEffects(changes: AutomationChange[]) {
      const active = session.value
      if (!active?.pair) return
      const pair = { ...active.pair }
      const item = mix.laneTracks.value.flat().find((it) => it.track.id === pair.outgoing)
      if (!item) return
      for (const c of changes) {
        if (c.id !== pair.outgoing || (c.field !== 'filterOuts' && c.field !== 'echoOuts')) continue
        const anchor =
          c.field === 'filterOuts' ? pair.filterBar?.start : (pair.echoPivot ?? pair.pivot)
        if (anchor === undefined) continue
        const index = c.before.findIndex(
          (p) => 'startSec' in p && Math.abs(item.startSec + p.startSec - anchor) < 0.001
        )
        const p = c.after[index]
        if (!p || !('startSec' in p)) continue
        if (p.cutSec !== undefined)
          pair.filterBar = { start: item.startSec + p.startSec, end: item.startSec + p.cutSec }
        else {
          pair.echoPivot = item.startSec + p.startSec
          pair.echoBeatSec =
            pair.echoPivot -
            transitionBeatClock(item, pair.echoPivot, mix.resolveTrackSourceDurationSeconds)(-1)
        }
      }
      session.value = { ...active, pair }
    },
    version,
    filterActive: computed(() => {
      const pair = session.value?.pair
      if (!pair?.filterBar) return false
      const start = pair.filterBar.start
      const item = mix.laneTracks.value.flat().find((it) => it.track.id === pair.outgoing)
      return !!item?.track.filterOuts?.some(
        (r) => Math.abs(item.startSec + r.startSec - start) < 0.001
      )
    }),
    echoActive: computed(() => {
      const pair = session.value?.pair
      const item = pair && mix.laneTracks.value.flat().find((it) => it.track.id === pair.outgoing)
      const active =
        pair &&
        item?.track.echoOuts?.find(
          (r) => Math.abs(item.startSec + r.startSec - (pair.echoPivot ?? pair.pivot)) < 0.001
        )
      return active && (active.kind ?? 'echo')
    }),
    ready,
    busy,
    changed,
    playing,
    position,
    rulerStyle: computed(() => markRange(session.value)),
    filterRulerStyle: computed(() => markRange(session.value?.pair?.filterBar)),
    focusRange,
    resolveTarget,
    suspend,
    open,
    close,
    choose,
    refreshMaster,
    toggle
  }
}
