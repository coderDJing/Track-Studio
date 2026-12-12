import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { useStudioAutomationRecorder } from './useStudioAutomationRecorder'
import { recordedKnobGain, recordedKnobValue, type RecordedParam } from './studioAutomationTake'
import { cloneEnvelope } from './gainEnvelopeEditing'
import { useStudioDeckFilter } from './useStudioDeckFilter'
import type { useStudioTrackFx } from './useStudioTrackFx'
import { adjustDeckCurve } from './studioDeckCurve'
import { liveRecordedEnvelopes } from './studioAutomationLive'
import {
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  buildFlatMixEnvelope,
  linearGainToDb
} from './gainEnvelope'
import type { MixtapeTrack } from './types'

export function useStudioDeckKnobs(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  recorder: ReturnType<typeof useStudioAutomationRecorder>,
  trackFx: ReturnType<typeof useStudioTrackFx>,
  save: (edits: AutomationChange[]) => Promise<boolean | undefined>,
  select: (id: string, param: RecordedParam) => void,
  notify: (message: string) => void
) {
  const { audition } = ui
  const { slots, playing, armed } = recorder
  const pending = shallowRef<{ change: AutomationChange; param: RecordedParam; gain: number }>()
  const preview = shallowRef(
    new Map<
      string,
      { track: MixtapeTrack; param: RecordedParam; gain: number; change: AutomationChange }
    >()
  )
  const key = (id: string, param: RecordedParam) => JSON.stringify([id, param])
  const blocked = computed(
    () =>
      armed.value ||
      recorder.busy.value ||
      ui.projectGainBusy.value ||
      mix.outputRunning.value ||
      mix.transportDecoding.value ||
      ui.envelopeEditor.isEnvelopeGestureActive.value ||
      ui.envelopeEditor.savingStemEdit.value ||
      !!audition.session.value?.trackOverrides ||
      !!audition.soloEffect.value ||
      audition.reviewing.value ||
      !!audition.trackSolo.value?.dry ||
      !!mix.laneMonitor.trackSolo.value?.dry ||
      audition.version.value === 'before' ||
      (!!audition.session.value && (!audition.session.value.pair || !audition.ready.value))
  )
  function current(lane: number, param: RecordedParam) {
    const id = slots.value[lane]?.track.id
    if (!id) return
    const edit = pending.value
    if (edit?.change.id === id && edit.param === param) return edit.gain
    return preview.value.get(key(id, param))?.gain
  }
  function syncPreview() {
    if (audition.session.value)
      audition.previewAutomation(Array.from(preview.value.values(), (entry) => entry.change))
  }
  function stopPreview() {
    if (!preview.value.size) return
    for (const { track } of preview.value.values()) liveRecordedEnvelopes.delete(track)
    preview.value = new Map()
    syncPreview()
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let drag: { pointer: number; id: string; playing: boolean } | undefined
  let saving: Promise<boolean> | undefined
  let closing = false
  function commit(): Promise<boolean> {
    clearTimeout(timer)
    if (saving) return saving.then((ok) => (ok ? commit() : false))
    const edit = pending.value
    if (!edit) return Promise.resolve(true)
    const project = mix.mixtapePlaylistId.value
    pending.value = undefined
    if (JSON.stringify(edit.change.before) === JSON.stringify(edit.change.after))
      return Promise.resolve(true)
    saving = save([edit.change])
      .then((ok) => {
        if (!ok && project === mix.mixtapePlaylistId.value)
          notify(mix.t('mixtape.studio.knobSaveError'))
        return !!ok
      })
      .finally(() => {
        saving = undefined
      })
    return saving
  }
  function beforeClose(event: BeforeUnloadEvent) {
    if (!pending.value && !saving) return
    event.preventDefault()
    event.returnValue = false
    if (closing) return
    closing = true
    const project = mix.mixtapePlaylistId.value
    void commit().then((ok) => {
      closing = false
      if (ok && mix.mixtapePlaylistId.value === project) window.close()
    })
  }
  function begin(lane: number, event: PointerEvent) {
    const id = slots.value[lane]?.track.id
    if (!id || blocked.value || event.button !== 0 || !event.isPrimary) return
    drag = { pointer: event.pointerId, id, playing: playing.value }
  }
  function finish(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return
    drag = undefined
    if (event.type === 'pointercancel') pending.value = undefined
    else void commit()
  }
  function release() {
    drag = undefined
    void commit()
  }
  function write(lane: number, param: RecordedParam, value: number) {
    if (blocked.value) return
    const point = recorder.atPlayhead(lane)
    if (!point || (drag && (drag.id !== point.id || drag.playing !== playing.value))) return
    const track = mix.tracks.value.find((item) => item.id === point.id)
    if (!track) return
    const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[param]
    const before = cloneEnvelope(track[field] ?? [])
    const gain = recordedKnobGain(param, value)
    const id = point.id
    if (playing.value) {
      const after = buildFlatMixEnvelope(param, point.duration, gain)
      const changes = new Map(preview.value)
      changes.set(key(id, param), { track, param, gain, change: { id, field, before, after } })
      preview.value = changes
      liveRecordedEnvelopes.set(track, { ...liveRecordedEnvelopes.get(track), [param]: after })
      syncPreview()
      return
    }
    const old = pending.value
    if (old && (old.change.id !== id || old.param !== param)) void commit()
    const after = adjustDeckCurve(param, before, point.duration, point.sec, gain)
    pending.value = { change: { id, field, before, after }, gain, param }
    if (!old || old.change.id !== id || old.param !== param) select(id, param)
    clearTimeout(timer)
    if (!drag) timer = setTimeout(commit, 240)
  }
  watch(
    [playing, armed, audition.session],
    () => {
      stopPreview()
      if (playing.value || armed.value) void commit()
    },
    { flush: 'sync' }
  )
  watch(slots, (current) => {
    const keep = new Set(current.map((slot) => slot?.track.id))
    const next = new Map(preview.value)
    for (const [key, entry] of preview.value) {
      if (keep.has(entry.track.id)) continue
      liveRecordedEnvelopes.delete(entry.track)
      next.delete(key)
    }
    if (next.size === preview.value.size) return
    preview.value = next
    syncPreview()
  })
  watch(
    mix.mixtapePlaylistId,
    () => {
      pending.value = undefined
      drag = undefined
      stopPreview()
    },
    { flush: 'sync' }
  )
  window.addEventListener('beforeunload', beforeClose)
  window.addEventListener('pointerup', finish)
  window.addEventListener('pointercancel', finish)
  window.addEventListener('blur', release)
  onScopeDispose(() => {
    clearTimeout(timer)
    window.removeEventListener('beforeunload', beforeClose)
    window.removeEventListener('pointerup', finish)
    window.removeEventListener('pointercancel', finish)
    window.removeEventListener('blur', release)
    stopPreview()
  })
  return {
    blocked,
    filter: useStudioDeckFilter(mix, ui, recorder, trackFx),
    begin,
    write,
    pending,
    value(lane: number, param: RecordedParam) {
      const gain = current(lane, param)
      return gain === undefined ? recorder.value(lane, param) : recordedKnobValue(param, gain)
    },
    label(lane: number, param: RecordedParam) {
      const gain = current(lane, param)
      return gain === undefined
        ? recorder.label(lane, param)
        : linearGainToDb(gain).toFixed(1) + ' dB'
    }
  }
}
