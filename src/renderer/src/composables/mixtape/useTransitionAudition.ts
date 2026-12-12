import type { StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import { createStudioRegionStream, STREAM_REGION_SECONDS } from './studioRegionStream'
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
type AuditionSource = 'timeline' | 'songOrder' | 'playhead' | 'region'
type Version = 'before' | 'current'
export type ReviewPreview = TransitionRange & { buffer: AudioBuffer }
type Review = {
  next: () => TransitionRange | undefined
  complete: (prepared?: ReviewPreview) => void
}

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
        compareOriginal?: boolean
      })
    | null
  >(null)
  warmPendingTransitions(mix)
  const version = ref<Version>('current')
  const playing = ref(false)
  const busy = ref(false)
  const ready = ref(false)
  const changed = ref(false)
  const startWhenReady = ref(false)
  const playingOrStarting = computed(
    () => playing.value || (busy.value && !ready.value && startWhenReady.value)
  )
  let revision = 0
  const soloEffect = ref<StudioTransitionEffect | null>(null)
  const trackSolo = ref<{ id: string; dry: boolean } | null>(null)
  const soloPending = ref(false)
  const review = shallowRef<Review>()
  const reviewing = computed(() => !!review.value)
  let nextPreview: (ReviewPreview & { revision: number }) | undefined
  // Limit retained audio to one upcoming transition, or the last two solo comparisons.
  const comparisons = new Map<string, AudioBuffer>()
  let comparisonRevision = -1
  const maxPreviewSeconds = 60
  let soloBuffer: AudioBuffer | null = null
  let soloRequest = 0
  let resumeSolo = false
  let baseline: AudioBuffer | null = null
  let originalTracks: ReadonlyMap<string, MixtapeTrack> | undefined
  let preserveComparison = false
  let current: AudioBuffer | null = null
  let voice: { source: AudioBufferSourceNode; gain: GainNode } | null = null
  let output: ReturnType<typeof mix.transitionAudio.output> | null = null
  let stream: ReturnType<typeof createStudioRegionStream> | undefined
  let origin = 0
  let pausedAt = 0
  let frame = 0
  let movingAuditionCursor = false
  let stopWatching: WatchStopHandle | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function position() {
    const elapsed = playing.value && output ? output.context.currentTime - origin : pausedAt
    const duration = stream?.duration ?? baseline?.duration ?? 1
    return reviewing.value
      ? Math.min(duration, Math.max(0, elapsed))
      : Math.max(0, elapsed) % duration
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
    if (stream) {
      origin = stream.play(offset)
      playing.value = true
      cancelAnimationFrame(frame)
      drawCursor()
      return
    }
    const buffer = soloBuffer ?? (version.value === 'before' ? baseline : current)
    if (!buffer || !output) return
    silence()
    const { context } = output
    const source = context.createBufferSource()
    const gain = context.createGain()
    source.buffer = buffer
    source.loop = !reviewing.value
    if (!source.loop) {
      source.onended = () => {
        if (voice?.source !== source) return
        voice = null
        source.disconnect()
        gain.disconnect()
        const advance = review.value?.complete
        const prepared = nextPreview?.revision === revision ? nextPreview : undefined
        close()
        advance?.(prepared)
      }
    }
    source.connect(gain).connect(output.output)
    const now = context.currentTime
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(1, now + 0.008)
    if (!source.loop) {
      const end = now + Math.max(0, buffer.duration - offset)
      gain.gain.setValueAtTime(1, Math.max(now + 0.008, end - 0.008))
      gain.gain.linearRampToValueAtTime(0, Math.max(now + 0.009, end))
    }
    source.start(now, source.loop ? offset % buffer.duration : Math.min(offset, buffer.duration))
    origin = now - offset
    voice = { source, gain }
    playing.value = true
    cancelAnimationFrame(frame)
    drawCursor()
  }
  function stop() {
    cancelAnimationFrame(frame)
    pausedAt = position()
    stream?.stop()
    silence()
    playing.value = false
  }
  function releaseSolo() {
    ++soloRequest
    soloEffect.value = null
    trackSolo.value = null
    soloPending.value = false
    resumeSolo = false
    const restore = !!soloBuffer && playing.value
    soloBuffer = null
    if (restore) listen(position())
  }
  async function renderSolo() {
    const range = session.value,
      effect = soloEffect.value
    const isolated = trackSolo.value
    if (!range || (!isolated && !(effect && range.pair)) || !ready.value) return
    const request = ++soloRequest
    const rendering = revision
    const stale = () => request !== soloRequest || session.value !== range || rendering !== revision
    if (comparisonRevision !== revision) {
      comparisons.clear()
      comparisonRevision = revision
    }
    const key = isolated && JSON.stringify([isolated.id, isolated.dry])
    const overrides = new Map(draftTracks ?? range.trackOverrides)
    if (isolated) {
      const track = overrides.get(isolated.id) ?? mix.tracks.value.find((t) => t.id === isolated.id)
      if (!track) return releaseSolo()
      if (isolated.dry)
        overrides.set(track.id, {
          ...track,
          volumeEnvelope: undefined,
          lowEnvelope: undefined,
          midEnvelope: undefined,
          highEnvelope: undefined
        })
      soloPending.value = true
    } else if (effect && range.pair)
      for (const id of range.trackIds) {
        const track = overrides.get(id) ?? mix.tracks.value.find((t) => t.id === id)
        if (!track) continue
        overrides.set(id, {
          ...track,
          highEnvelope: undefined,
          midEnvelope: undefined,
          lowEnvelope: undefined,
          echoOuts: undefined,
          filterOuts: undefined,
          pumpRanges: undefined,
          riserRanges: undefined,
          studioTrackBlocks: undefined,
          studioKeyChanges: {},
          studioTransitionFx: id === range.pair.outgoing ? { [range.pair.incoming]: [effect] } : {}
        })
      }
    try {
      const buffer =
        (key && comparisons.get(key)) ||
        (await mix.transitionAudio.render(
          {
            ...range,
            trackOverrides: overrides,
            trackIds: isolated ? [isolated.id] : audibleTracks(range)
          },
          stale
        ))
      if (stale()) return
      if (key && buffer.duration <= maxPreviewSeconds) {
        comparisons.delete(key)
        comparisons.set(key, buffer)
        if (comparisons.size > 2) comparisons.delete(comparisons.keys().next().value!)
      }
      soloPending.value = false
      soloBuffer = buffer
      if (playing.value || effect || resumeSolo) listen(position())
      resumeSolo = false
    } catch (error) {
      if (stale()) return
      releaseSolo()
      notify(error instanceof Error ? error.message : mix.t('mixtape.outputProgressFailed'))
    }
  }
  function selectTrack(id: string | null, dry = false) {
    if (id === null) return releaseSolo()
    const active = session.value
    if (
      !active?.trackIds.includes(id) ||
      active.trackOverrides ||
      reviewing.value ||
      soloEffect.value
    )
      return
    version.value = 'current'
    trackSolo.value = { id, dry }
    resumeSolo = !playing.value
    if (ready.value) void renderSolo()
  }
  function holdSolo(row: Overlap, effect: StudioTransitionEffect) {
    const pair = session.value?.pair
    if (
      !pair ||
      pair.outgoing !== row.items[0].track.id ||
      pair.incoming !== row.items[1]?.track.id ||
      session.value?.trackOverrides
    )
      open(row, (row.start + row.end) / 2, { fullLength: true })
    if (!session.value?.pair) return
    if (reviewing.value) return
    if (trackSolo.value) releaseSolo()
    soloEffect.value = effect
    if (ready.value) void renderSolo()
  }
  let draftTracks: Map<string, MixtapeTrack> | undefined
  function previewAutomation(edits?: AutomationChange[]) {
    if (
      !session.value?.pair ||
      session.value.trackOverrides ||
      !ready.value ||
      (!draftTracks && !edits?.length)
    )
      return
    if (edits?.length) {
      draftTracks = new Map()
      for (const edit of edits) {
        const track = draftTracks.get(edit.id) ?? mix.tracks.value.find((t) => t.id === edit.id)
        if (track) draftTracks.set(edit.id, { ...track, [edit.field]: edit.after })
      }
    } else draftTracks = undefined
    const id = ++revision
    clearTimeout(timer)
    timer = setTimeout(() => void render(false, id), 100)
  }
  // Let one offline preview finish while knob input accumulates the next revision.
  let pendingRecording: AutomationChange[] | undefined
  let recordingPreviewRunning = false
  async function previewRecording(edits?: AutomationChange[]) {
    pendingRecording = edits
    if (!edits) {
      if (draftTracks) {
        draftTracks = undefined
        if (session.value && ready.value) void render(false, ++revision)
      }
      return
    }
    if (recordingPreviewRunning || !ready.value || session.value?.trackOverrides) return
    recordingPreviewRunning = true
    const range = session.value
    try {
      while (pendingRecording && range && session.value === range) {
        const changes = pendingRecording
        pendingRecording = undefined
        draftTracks = new Map()
        for (const change of changes) {
          const track =
            draftTracks.get(change.id) ?? mix.tracks.value.find((t) => t.id === change.id)
          if (track) draftTracks.set(track.id, { ...track, [change.field]: change.after })
        }
        await render(false, ++revision)
      }
    } finally {
      recordingPreviewRunning = false
    }
  }
  function suspend() {
    pendingRecording = undefined
    startWhenReady.value = false
    draftTracks = undefined
    ++soloRequest
    soloEffect.value = null
    trackSolo.value = null
    soloPending.value = false
    resumeSolo = false
    review.value = undefined
    nextPreview = undefined
    comparisons.clear()
    soloBuffer = null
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
    stream?.dispose()
    stream = undefined
    baseline = current = null
    originalTracks = undefined
    preserveComparison = false
    output = null
    changed.value = busy.value = ready.value = false
    version.value = 'current'
  }
  function choose(next: Version) {
    if (trackSolo.value) releaseSolo()
    if (!ready.value || next === version.value || (next === 'current' && !current)) return
    version.value = next
    if (playing.value) listen(position())
  }
  function toggle() {
    if (playing.value) {
      resumeSolo = false
      stop()
    } else if (ready.value) {
      resumeSolo = false
      listen(pausedAt)
    }
  }
  function audibleTracks(range: TransitionRange) {
    return rangeTrackIds(mix, range).filter((id) => !mix.laneMonitor.mutedTracks.value.has(id))
  }
  async function prepareNext(id: number) {
    nextPreview = undefined
    const next = review.value?.next()
    if (!next || next.end - next.start > maxPreviewSeconds) return
    const { start, end } = next
    const stale = () => id !== revision
    try {
      const buffer = await mix.transitionAudio.render(
        { start, end, trackIds: audibleTracks(next) },
        stale
      )
      if (!stale()) nextPreview = { start, end, buffer, revision: id }
    } catch {
      // A speculative render can be interrupted. The active request reports playback errors.
    }
  }
  async function render(
    initial: boolean,
    id: number,
    autoplay = true,
    from = 0,
    prepared?: ReviewPreview
  ) {
    const range = session.value
    if (!range || revision !== id) return
    const stale = () => revision !== id
    try {
      const renderPart = (
        part: TransitionRange,
        aborted: () => boolean,
        overrides?: ReadonlyMap<string, MixtapeTrack>
      ) => {
        const trackIds = audibleTracks(part)
        if (!trackIds.length && output) {
          const rate = output.context.sampleRate
          return Promise.resolve(
            output.context.createBuffer(
              2,
              Math.max(1, Math.ceil((part.end - part.start) * rate)),
              rate
            )
          )
        }
        return mix.transitionAudio.render(
          {
            ...range,
            ...part,
            trackIds,
            trackOverrides: overrides ?? draftTracks ?? range.trackOverrides
          },
          aborted
        )
      }
      if (range.source === 'region' && range.end - range.start > STREAM_REGION_SECONDS && output) {
        const offset = initial ? from : position()
        const nextStream = createStudioRegionStream(
          range,
          output.context,
          output.output,
          renderPart,
          (error) => {
            if (stale()) return
            close()
            notify(error instanceof Error ? error.message : mix.t('mixtape.outputProgressFailed'))
          }
        )
        try {
          await nextStream.prepare(offset)
        } catch (error) {
          nextStream.dispose()
          throw error
        }
        if (stale()) {
          nextStream.dispose()
          return
        }
        const resume = initial ? autoplay : playing.value
        const at = initial ? offset : position()
        stream?.dispose()
        stream = nextStream
        ready.value = true
        busy.value = false
        pausedAt = at
        if (resume) listen(at)
        return
      }
      if (initial && !preserveComparison) {
        const ids = new Set(rangeTrackIds(mix, range))
        originalTracks = new Map(
          mix.tracks.value
            .filter((track) => ids.has(track.id))
            .map((track) => {
              const snapshot: MixtapeTrack = JSON.parse(
                JSON.stringify(
                  range.compareOriginal ? track : (range.trackOverrides?.get(track.id) ?? track)
                )
              )
              return [track.id, snapshot]
            })
        )
      }
      const buffer =
        prepared && prepared.start === range.start && prepared.end === range.end
          ? prepared.buffer
          : await renderPart(range, stale)
      if (stale()) return
      current = buffer
      if (initial) {
        // Monitoring changes affect both sides of A/B. Never turn the edited mix into its own reference.
        const before =
          originalTracks &&
          (range.compareOriginal || (preserveComparison && (changed.value || draftTracks)))
            ? await renderPart(range, stale, originalTracks)
            : buffer
        if (stale()) return
        baseline = before
        preserveComparison = false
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
      if (reviewing.value) void prepareNext(id)
      if (soloEffect.value || trackSolo.value) void renderSolo()
      busy.value = false
    } catch (error) {
      if (stale()) return
      close()
      notify(error instanceof Error ? error.message : mix.t('mixtape.outputProgressFailed'))
    }
  }
  function refreshMaster(monitorChange = false) {
    if (!session.value || !output) return
    const resume = playingOrStarting.value
    startWhenReady.value = resume
    clearTimeout(timer)
    stop()
    preserveComparison = monitorChange && !!originalTracks
    if (!preserveComparison) {
      version.value = 'current'
      changed.value = false
    }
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
      review?: Review
      prepared?: ReviewPreview
      autoplay?: boolean
      fullLength?: boolean
      source?: AuditionSource
      trackOverrides?: ReadonlyMap<string, MixtapeTrack>
      compareOriginal?: boolean
    } = {}
  ) {
    const { autoplay = true, source = 'timeline', fullLength = source === 'songOrder' } = options
    const target = resolveTarget(overlap, time, fullLength)
    if (!target) return
    beginSession(
      target,
      overlap.items,
      source,
      autoplay,
      options.trackOverrides,
      options.review,
      options.prepared,
      options.compareOriginal
    )
  }
  function openRegion(range: TransitionRange) {
    if (
      range.start < 0 ||
      range.end <= range.start ||
      range.end > mix.timelineDurationSec.value + 0.0001
    )
      return
    beginSession({ ...range, pair: null, onBeat: false }, [], 'region', true)
  }
  function beginSession(
    target: NonNullable<ReturnType<typeof resolveTarget>>,
    items: TimelineTrackLayout[],
    source: AuditionSource,
    autoplay: boolean,
    trackOverrides?: ReadonlyMap<string, MixtapeTrack>,
    sequence?: Review,
    prepared?: ReviewPreview,
    compareOriginal = false
  ) {
    close()
    review.value = sequence
    startWhenReady.value = autoplay
    mix.handleTransportStop()
    mix.timelineRootRef.value?.focus({ preventScroll: true })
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
      trackOverrides,
      compareOriginal,
      trackIds: items.map((item) => item.track.id),
      names: items.map(({ track }) => mix.resolveTrackTitle(trackOverrides?.get(track.id) ?? track))
    }
    busy.value = true
    const id = revision
    const timing = () =>
      items.map(({ track }) => {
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
        const initial = !ready.value
        revision++
        changed.value = true
        busy.value = true
        clearTimeout(timer)
        const latest = revision
        timer = setTimeout(() => void render(initial, latest, autoplay), 160)
      },
      { deep: true }
    )
    try {
      output = mix.transitionAudio.output()
      void output.context
        .resume()
        .then(() => render(true, id, autoplay, 0, prepared))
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
    soloEffect,
    trackSolo,
    soloPending,
    selectTrack,
    reviewing,
    holdSolo,
    releaseSolo,
    previewAutomation,
    previewRecording,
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
    playingOrStarting,
    playing,
    position,
    clock: () =>
      playing.value && (stream || baseline) && session.value
        ? {
            origin,
            start: session.value.start,
            end: session.value.start + (stream?.duration ?? baseline!.duration),
            loop: !reviewing.value
          }
        : null,
    rulerStyle: computed(() => markRange(session.value)),
    filterRulerStyle: computed(() => markRange(session.value?.pair?.filterBar)),
    focusRange,
    resolveTarget,
    suspend,
    open,
    openRegion,
    close,
    choose,
    refreshMaster,
    toggle
  }
}
