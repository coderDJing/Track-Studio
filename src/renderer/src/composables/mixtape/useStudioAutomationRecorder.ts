import { computed, onScopeDispose, ref, watch } from 'vue'
import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import {
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  sampleMixEnvelopeAtSec,
  linearGainToDb
} from './gainEnvelope'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { buildMixtapeTrackLoopSections } from './mixtapeTrackLoop'
import { sliceEnvelope } from './gainEnvelopeEditing'
import {
  createRecordedLane,
  recordedKnobGain,
  recordedKnobValue,
  type RecordedParam
} from './studioAutomationTake'
import { liveRecordedEnvelopes } from './studioAutomationLive'
import type { MixtapeGainPoint, MixtapeTrack, TimelineTrackLayout } from './types'

export function useStudioAutomationRecorder(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  save: (edits: AutomationChange[]) => Promise<boolean | undefined>,
  notify: (message: string) => void
) {
  const armed = ref(false),
    busy = ref(false),
    revision = ref(0)
  const saveFailed = ref(false)
  const playing = computed(() => mix.transportPlaying.value || ui.audition.playing.value)
  const layout = computed(() =>
    mix.laneTracks.value.map((lane) =>
      lane.map((item) => ({
        item,
        end: item.startSec + mix.resolveTrackDurationSeconds(item.track)
      }))
    )
  )
  const slots = computed<(TimelineTrackLayout | undefined)[]>((previous) => {
    const here = mix.playheadSec.value
    const next = layout.value.map((lane) => {
      for (let i = lane.length - 1; i >= 0; i--) {
        const { item, end } = lane[i]
        if (here >= item.startSec && here < end) return item
      }
      return undefined
    })
    return previous &&
      previous.length === next.length &&
      next.every((item, i) => item === previous[i])
      ? previous
      : next
  })
  function geometry(item: TimelineTrackLayout) {
    const track =
      item.track.startSec === item.startSec
        ? item.track
        : { ...item.track, startSec: item.startSec }
    const snap = buildTrackRuntimeTempoSnapshot({
      track,
      sourceDurationSec: mix.resolveTrackSourceDurationSeconds(track)
    })
    return {
      duration: snap.baseDurationSec,
      sections: buildMixtapeTrackLoopSections(
        snap.baseDurationSec,
        snap.timeMapInput.loopSegments,
        snap.timeMapInput.localCuts
      )
    }
  }
  type Lane = {
    track: MixtapeTrack
    param: RecordedParam
    before: MixtapeGainPoint[]
    punch: ReturnType<typeof createRecordedLane>
    geometry: ReturnType<typeof geometry>
    start: number
  }
  const lanes = new Map<string, Lane>()
  let project = ''
  const key = (id: string, param: RecordedParam) => JSON.stringify([id, param])
  function position(clock: ReturnType<typeof geometry>, start: number) {
    const local = mix.playheadSec.value - start
    const section = clock.sections.find(
      (s) => s.displayStartSec <= local && local < s.displayEndSec
    )
    return (
      section && {
        sec: section.baseStartSec + local - section.displayStartSec,
        end: section.baseEndSec,
        part: section.key
      }
    )
  }
  function edits(preview: boolean): AutomationChange[] {
    return Array.from(lanes.values(), (lane) => {
      const point = preview && lane.punch.held ? position(lane.geometry, lane.start) : undefined
      const after = lane.punch.curve(point?.end)
      if (preview) {
        const drafts = liveRecordedEnvelopes.get(lane.track) ?? {}
        drafts[lane.param] = after
        liveRecordedEnvelopes.set(lane.track, drafts)
      }
      return {
        id: lane.track.id,
        field: MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[lane.param],
        before: lane.before,
        after
      }
    })
  }
  function preview() {
    const changes = edits(true)
    if (ui.audition.session.value) void ui.audition.previewRecording(changes)
    revision.value++
  }
  const currentClocks = computed(() => slots.value.map((item) => item && geometry(item)))
  function gain(lane: number, param: RecordedParam) {
    // Drafts are intentionally nonreactive during audio processing.
    void revision.value
    const item = slots.value[lane],
      clock = currentClocks.value[lane]
    if (!item || !clock) return 1
    const point = position(clock, item.startSec)
    const take = lanes.get(key(item.track.id, param))
    const source = take && liveRecordedEnvelopes.get(take.track)?.[param]
    return sampleMixEnvelopeAtSec(
      param,
      source ?? item.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]],
      point?.sec ?? 0
    )
  }
  function write(lane: number, param: RecordedParam, value: number) {
    if (!armed.value || busy.value || !playing.value) return
    const item = slots.value[lane]
    if (!item) return
    const id = key(item.track.id, param)
    let channel = lanes.get(id)
    if (!channel) {
      const track = mix.tracks.value.find((t) => t.id === item.track.id)
      if (!track) return
      const clock = geometry(item)
      const before = (track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]] ?? []).map((p) => ({
        ...p
      }))
      channel = {
        track,
        param,
        before,
        geometry: clock,
        start: item.startSec,
        punch: createRecordedLane(param, before, clock.duration)
      }
      lanes.set(id, channel)
    }
    const point = position(channel.geometry, channel.start)
    if (!point) return
    channel.punch.set(point.sec, recordedKnobGain(param, value), point.part)
    ui.selectedMixParam.value = param
    preview()
  }
  let lastPaint = 0
  watch(
    mix.playheadSec,
    (now, previous) => {
      if (!armed.value || busy.value) return
      let released = false
      for (const lane of lanes.values()) {
        if (!lane.punch.held) continue
        const pos = position(lane.geometry, lane.start)
        if (!pos || now < previous || now - previous > 0.75) lane.punch.release()
        else lane.punch.advance(pos.sec, pos.part)
        if (!lane.punch.held) released = true
      }
      if (released) preview()
      else if (lanes.size && performance.now() - lastPaint >= 100) {
        lastPaint = performance.now()
        revision.value++
      }
    },
    { flush: 'sync' }
  )
  function displayCurve(trackId: string, param: RecordedParam) {
    void revision.value
    const lane = lanes.get(key(trackId, param))
    if (!lane) return
    const curve = lane.punch.curve()
    return lane.geometry.sections.flatMap((section) =>
      sliceEnvelope(param, curve, section.baseStartSec, section.baseEndSec).map((point) => ({
        ...point,
        sec: point.sec + section.displayStartSec - section.baseStartSec
      }))
    )
  }
  function clear() {
    for (const lane of lanes.values()) liveRecordedEnvelopes.delete(lane.track)
    lanes.clear()
    saveFailed.value = false
    armed.value = false
    void ui.audition.previewRecording()
    revision.value++
  }
  async function finish() {
    if (!armed.value || busy.value) return
    if (!lanes.size || project !== mix.mixtapePlaylistId.value) {
      clear()
      return
    }
    busy.value = true
    try {
      for (const lane of lanes.values()) lane.punch.release()
      if (await save(edits(false))) clear()
      else {
        saveFailed.value = true
        notify(mix.t('mixtape.studio.recordError'))
      }
    } finally {
      busy.value = false
    }
  }
  function toggle() {
    if (armed.value) {
      void finish()
      return
    }
    if (
      busy.value ||
      mix.outputRunning.value ||
      ui.projectGainBusy.value ||
      ui.audition.session.value?.trackOverrides
    )
      return
    project = mix.mixtapePlaylistId.value
    armed.value = true
    if (ui.audition.session.value) {
      ui.audition.releaseSolo()
      ui.audition.choose('current')
      if (!ui.audition.playingOrStarting.value) ui.audition.toggle()
    } else if (!playing.value && !mix.transportDecoding.value)
      void mix.startTransportFrom(mix.playheadSec.value)
  }
  watch(playing, (on, was) => {
    if (!on && was) void finish()
  })
  watch(mix.mixtapePlaylistId, clear, { flush: 'sync' })
  let closeRequested = false
  function beforeClose(event: BeforeUnloadEvent) {
    if (!armed.value || !lanes.size) return
    event.preventDefault()
    event.returnValue = false
    closeRequested = true
    void finish()
  }
  watch(busy, (saving) => {
    if (saving || !closeRequested) return
    closeRequested = false
    if (!armed.value) window.close()
  })
  window.addEventListener('beforeunload', beforeClose)
  onScopeDispose(() => {
    window.removeEventListener('beforeunload', beforeClose)
    clear()
  })
  return {
    armed,
    busy,
    slots,
    atPlayhead(lane: number) {
      const item = slots.value[lane]
      const clock = currentClocks.value[lane]
      if (!item || !clock) return
      const point = position(clock, item.startSec)
      if (!point) return
      return { id: item.track.id, sec: point.sec, duration: clock.duration }
    },
    displayCurve,
    saveFailed,
    discardFailedTake() {
      if (saveFailed.value && !busy.value) clear()
    },
    playing,
    toggle,
    finish,
    write,
    value: (lane: number, param: RecordedParam) => recordedKnobValue(param, gain(lane, param)),
    label: (lane: number, param: RecordedParam) =>
      linearGainToDb(gain(lane, param)).toFixed(1) + ' dB'
  }
}
