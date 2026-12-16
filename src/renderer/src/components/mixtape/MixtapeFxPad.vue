<script setup lang="ts">
import {
  useStudioFxTrial,
  placePadPoint,
  type TrialSettings
} from '../../composables/mixtape/studioFxTrial'
import { zoomToTimelineRange } from '../../composables/mixtape/timelineRangeZoom'
import { freeFxRamp, cropFreeFxTake } from '../../composables/mixtape/studioFreeFxTake'
import { traceFxCurve } from '../../composables/mixtape/studioFxBend'
import { blockSoloKey } from '../../composables/mixtape/studioBlockSolo'
import { inject, computed, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  studioFxGroups,
  defaultDelaySettings,
  STUDIO_FILTER_MIN_Q as lo,
  STUDIO_FILTER_MAX_Q as hi,
  type StudioFxRange,
  type StudioFxPoint
} from '@shared/mixtapeStudioTransitionFx'
import type { useMixtape } from '../../composables/useMixtape'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import type { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
import { defaultFxCurve } from '../../composables/mixtape/studioTransitionFxPlan'
import { auditionFxWindow } from '../../composables/mixtape/studioFxAudition'
import { armFxMonitor, neutralFxWindow } from '../../composables/mixtape/studioFxMonitor'
import {
  filterPosition,
  punchFilterMotion,
  captureFilterPosition
} from '../../composables/mixtape/studioFilterMotion'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  row: Pick<TransitionDirectoryRow, 'start' | 'end'>
  trackId: string
  browsing?: boolean
  fx: StudioTransitionFxControls
  range: StudioFxRange
  timing: { clock: ReturnType<typeof transitionMusicalClock>; origin: number; length: number }
}>()
const emit = defineEmits<{ curve: []; beforeRecord: [] }>()
const { t } = useI18n()
const trackId = props.trackId
const playing = props.mix.transportPlaying
const solo = inject(blockSoloKey)
let disarm: (() => void) | undefined
let run = 0
const pending = ref<StudioFxRange>()
const timing = computed(() => {
  if (!pending.value) return props.timing
  const { start, end } = props.row
  const { clock } = props.timing
  const beat = (at: number) => clock.beatAt(start + at * (end - start))
  const origin = beat(pending.value.start)
  return { clock, origin, length: beat(pending.value.end) - origin }
})
const current = computed(() => {
  const { clock, origin, length } = timing.value
  const delta = clock.beatAt(props.mix.playheadSec.value) - origin
  // Round trips via seconds and the stored seven-decimal beat position should
  // still hit the exact edge, not create a second point a fraction of a sample away.
  if (Math.abs(delta) < 1e-7) return 0
  if (Math.abs(delta - length) < 1e-7) return 1
  return delta / length
})
const effect = props.fx.selected
const monitorTarget = props.fx.soloTarget?.(effect)?.blockId ?? null
const previewId = crypto.randomUUID()
const free = ref(false)
const first = ref<number>()
const last = ref(0)
const trial = useStudioFxTrial(trackId, effect, () => props.range)
const { held, sample, settings } = trial
const previewMix = computed(() => Math.round(100 * (settings.value.mix ?? 1)))
const bipolar = effect === 'filter'
const delay = studioFxGroups.time.some((key) => key === effect)
const feedback = computed(() => (props.range.delay ?? defaultDelaySettings(effect)).feedback)
const pitch = effect === 'pitch'
const trans = effect === 'trans'
const xy = bipolar || delay || pitch || trans
const pitchUnit = (p: StudioFxPoint) => ((p.pitch ?? 7) + 12) / 24
const exists = computed(() => props.fx.active.includes(effect))
const recording = ref(false)
const loading = ref(false)
const outside = computed(() => {
  const sec = props.mix.playheadSec.value
  return (
    !!props.fx.insertBlock &&
    sec >= props.row.start &&
    sec < props.row.end &&
    (current.value < 0 || current.value > 1)
  )
})
const auditioning = computed(
  () => !exists.value || (!recording.value && !loading.value && outside.value)
)
const target = () => (pending.value || auditioning.value ? previewId : monitorTarget)
watch(
  [auditioning, pending, () => props.timing.origin, () => props.timing.length],
  ([temporary, armed], _, cleanup) => {
    if (!temporary || armed) return
    const { clock } = props.timing
    const origin = clock.beatAt(props.row.start)
    const length = clock.beatAt(props.row.end) - origin
    if (length > 0)
      cleanup(
        auditionFxWindow(trackId, {
          ...neutralFxWindow(effect, clock, origin, length),
          blockId: previewId,
          ...(props.range.delay && { delays: { [effect]: { ...props.range.delay } } })
        })
      )
  },
  { immediate: true, flush: 'sync' }
)
const path = computed(() =>
  pending.value
    ? [
        { at: 0, amount: 0 },
        { at: 1, amount: 0 }
      ]
    : (props.range.curve ?? defaultFxCurve(effect, props.timing.length))
)
const point = ref<ReturnType<typeof filterPosition>>()
const motion = ref<StudioFxPoint[]>([])
const touched = ref<StudioFxPoint[]>()
const recordedCurve = computed(() =>
  punchFilterMotion(
    touched.value ?? path.value,
    motion.value,
    true,
    free.value ? freeFxRamp(timing.value.length) : undefined
  )
)
function takeRange() {
  const range = pending.value ?? settings.value
  const curve = recordedCurve.value
  if (!free.value || first.value === undefined) return { ...range, curve }
  const { clock, origin, length } = timing.value
  const { start, end } = props.row
  return cropFreeFxTake(range, curve, first.value, last.value, length, (at) =>
    Math.min(1, Math.max(0, (clock.timeAt(origin + length * at) - start) / (end - start)))
  )
}
const at = () => Math.max(0, Math.min(1, current.value))
const underlying = computed(() => filterPosition(touched.value ?? path.value, at()))
const value = computed(
  () =>
    point.value ??
    (!recording.value && (held.value || !playing.value) ? sample.value : undefined) ??
    underlying.value
)
function setTrial(change: TrialSettings) {
  if (recording.value || loading.value || props.fx.busy) return
  trial.changes.value = { ...trial.changes.value, ...change }
  if (!playing.value) return
  held.value = true
  trial.listen(target(), point.value ?? sample.value ?? underlying.value, false)
}
function wheelTrialMix(event: WheelEvent) {
  if (recording.value || loading.value || props.fx.busy || !event.deltaY) return
  const step = event.shiftKey ? 1 : 5
  const next = Math.max(0, Math.min(100, previewMix.value + (event.deltaY < 0 ? step : -step)))
  if (next !== previewMix.value) setTrial({ mix: next / 100 })
}
function toggleHold() {
  held.value = !held.value
  if (!held.value) trial.silence()
  else if (sample.value) trial.listen(target(), sample.value, false)
}
watch(auditioning, () => {
  if (!recording.value && !loading.value) {
    trial.silence()
    if (playing.value && (held.value || point.value) && sample.value)
      trial.listen(target(), sample.value, false)
  }
})
type Axis = 'amount' | 'q' | 'feedbackScale' | 'pitch' | 'gateWidth'
let fader: { axis: Axis; value: number } | undefined
function slide(axis: Axis, v: number) {
  if (!playing.value || loading.value || props.fx.busy || pointer !== undefined) return
  fader = { axis, value: v }
  const p = held.value && sample.value ? sample.value : underlying.value
  change(
    axis === 'amount' ? v : p.amount,
    axis === 'q' ? v : p.q,
    trans
      ? axis === 'gateWidth'
        ? v
        : (p.gateWidth ?? 0.5)
      : pitch
        ? axis === 'pitch'
          ? (v + 12) / 24
          : pitchUnit(p)
        : axis === 'feedbackScale'
          ? v
          : p.feedbackScale
  )
}
function stopSlide() {
  if (fader) release()
}
const y = (q: number) => (100 * (hi - q)) / (hi - lo)
const xPos = (p: StudioFxPoint) =>
  bipolar
    ? (1 + p.amount) * 50
    : pitch
      ? 100 * pitchUnit(p)
      : delay
        ? (p.feedbackScale ?? 1) * 100
        : trans
          ? (p.gateWidth ?? 0.5) * 100
          : p.at * 100
const yPos = (p: StudioFxPoint) => (bipolar ? y(p.q ?? lo) : 100 * (1 - p.amount))
const line = (points: StudioFxPoint[]) => points.map((p) => [xPos(p), yPos(p)].join(',')).join(' ')
const trails = ref<string[]>([])
const capturedLength = computed(() => {
  if (!free.value || first.value === undefined || !take.value) return
  const seconds = (take.value.end - take.value.start) * (props.row.end - props.row.start)
  return seconds.toFixed(2) + ' s'
})
const trace = computed(() =>
  line(xy ? motion.value : recording.value ? traceFxCurve(recordedCurve.value) : [])
)
const status = computed(() =>
  bipolar
    ? (value.value.amount < 0 ? 'LPF ' : 'HPF ') +
      Math.round(Math.abs(value.value.amount * 100)) +
      '% · Q ' +
      value.value.q.toFixed(2)
    : pitch
      ? (value.value.pitch ?? 7).toFixed(2) +
        ' ' +
        t('mixtape.studio.pitchAxis') +
        ' · ' +
        Math.round(value.value.amount * 100) +
        '%'
      : trans
        ? t('mixtape.studio.gateWidth') +
          ' ' +
          Math.round((value.value.gateWidth ?? 0.5) * 100) +
          '% · ' +
          Math.round(value.value.amount * 100) +
          '%'
        : delay
          ? t('mixtape.studio.delayFeedback') +
            ' ' +
            Math.round((value.value.feedbackScale ?? 1) * feedback.value * 100) +
            '% · ' +
            t('mixtape.studio.delaySend') +
            ' ' +
            Math.round(value.value.amount * 100) +
            '%'
          : t('mixtape.studio.transitionEffects.' + effect) +
            ' · ' +
            Math.round(value.value.amount * 100) +
            '%'
)
let pointer: number | undefined
let startedHere = false
function release() {
  // Each press punches into a separate interval, all in one undo step.
  if (recording.value && motion.value.length) {
    if (xy) trails.value = [...trails.value.slice(-7), line(motion.value)]
    touched.value = recordedCurve.value
    motion.value = []
  }
  pointer = undefined
  fader = undefined
  if (!held.value || recording.value) trial.silence()
  point.value = undefined
}
function finish(save: boolean) {
  run++
  loading.value = false
  held.value = false
  recording.value = false
  release()
  disarm?.()
  disarm = undefined
  if (startedHere) {
    startedHere = false
    props.mix.handleTransportStop()
  }
  const target = pending.value
  if (save && (motion.value.length || touched.value) && !props.fx.busy) {
    const range = takeRange()
    if (target && props.fx.insertBlock) props.fx.insertBlock(effect, range)
    else props.fx.apply(effect, range)
  }
  trial.reset()
  trails.value = []
  free.value = false
  first.value = undefined
  last.value = 0
  pending.value = undefined
  touched.value = undefined
  motion.value = []
}
function showCurve() {
  finish(true)
  emit('curve')
}
async function toggle(freeLength = false) {
  if (recording.value) return finish(true)
  if (props.fx.busy || loading.value || solo?.target.value) return
  const carry = playing.value && held.value ? sample.value : undefined
  trial.silence()
  held.value = false
  sample.value = undefined
  release()
  const version = ++run
  emit('beforeRecord')
  if (freeLength && props.fx.insertBlock && props.fx.newRange) {
    free.value = true
    const { mix, period, delay, bands } = settings.value
    pending.value = { start: props.fx.newRange().start, end: 1, mix, period, delay, bands }
  } else if (auditioning.value)
    pending.value = {
      ...settings.value,
      ...(props.fx.newRange?.() ?? { start: 0, end: 1 }),
      curve: undefined
    }
  const { clock, origin, length } = timing.value
  if (!(length > 0)) return finish(false)
  const inPlace =
    !!pending.value &&
    playing.value &&
    props.mix.playheadSec.value >= clock.timeAt(origin) - 0.0001 &&
    current.value < 1
  if (pending.value) {
    const { bands, delay, period } = pending.value
    const window = {
      ...neutralFxWindow(effect, clock, origin, length),
      blockId: previewId,
      ...(bands && { bands: { [effect]: bands } }),
      ...(delay && { delays: { [effect]: { ...delay } } }),
      ...(period && { periods: { [effect]: period } })
    }
    disarm = inPlace ? auditionFxWindow(trackId, window) : armFxMonitor(trackId, window)
  }
  if (!inPlace && (pending.value || !playing.value || current.value < 0 || current.value >= 1)) {
    startedHere = true
    loading.value = true
    await props.mix.startTransportFrom(clock.timeAt(origin))
    if (version !== run) return
    loading.value = false
  }
  if (!playing.value) return finish(false)
  recording.value = true
  if (!freeLength) {
    const start = clock.timeAt(origin),
      end = clock.timeAt(origin + length)
    if ((end - start) * props.mix.resolveSampleTimelineScale() < 80)
      void zoomToTimelineRange(props.mix, start, end, 0.45)
  }
  if (carry) {
    // A newly created song block starts at this gesture. Pin its first
    // value even if the beat-to-time conversion rounded to a nearby frame.
    const startAt = pending.value && props.fx.newRange ? 0 : at()
    point.value = { ...carry, at: startAt }
    trial.listen(target(), point.value, true)
    capture(startAt)
  }
}
const take = computed(() => (recording.value ? takeRange() : undefined))
defineExpose({
  toggle,
  take,
  slide,
  stopSlide,
  position: value,
  settings,
  setTrial,
  clearTrial: trial.reset,
  trialPreset: computed(() => {
    if (!sample.value) return
    const p = storedPoint(sample.value)
    return {
      ...settings.value,
      curve: [
        { ...p, at: 0 },
        { ...p, at: 1 }
      ]
    }
  }),
  hasTrial: computed(() => !!sample.value || !!trial.changes.value),
  recording,
  loading,
  busy: computed(() => recording.value || loading.value)
})
function capture(position = at()) {
  if (!recording.value || !point.value) return
  if (free.value) {
    first.value ??= position
    last.value = position
  }
  captureFilterPosition(motion.value, { ...storedPoint(), at: position })
}
function storedPoint(p = value.value): StudioFxPoint {
  const { at, amount, q } = p
  return {
    at,
    amount,
    ...(bipolar && { q }),
    ...(pitch && { pitch: p.pitch ?? 7 }),
    ...(trans && { gateWidth: p.gateWidth ?? 0.5 }),
    ...(delay && { feedbackScale: p.feedbackScale ?? 1 })
  }
}
function change(amount: number, q: number, horizontal = 1) {
  const unit = Math.max(0, Math.min(1, horizontal))
  point.value = {
    at: at(),
    amount: Number(Math.max(bipolar ? -1 : 0, Math.min(1, amount)).toFixed(4)),
    ...(pitch && { pitch: Number((24 * unit - 12).toFixed(2)) }),
    ...(trans && { gateWidth: Number(unit.toFixed(4)) }),
    ...(delay && { feedbackScale: Number(unit.toFixed(4)) }),
    q: Number(Math.max(lo, Math.min(hi, q)).toFixed(3))
  }
  if (playing.value) {
    trial.listen(target(), point.value, recording.value)
    capture()
  }
}
function move(event: PointerEvent) {
  if (pointer !== event.pointerId) return
  const r = (event.currentTarget as HTMLElement).getBoundingClientRect()
  change(
    bipolar ? (2 * (event.clientX - r.left)) / r.width - 1 : (r.bottom - event.clientY) / r.height,
    lo + ((hi - lo) * (r.bottom - event.clientY)) / r.height,
    (event.clientX - r.left) / r.width
  )
}
function begin(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0 || props.fx.busy || loading.value) return
  pointer = event.pointerId
  const el = event.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  el.setPointerCapture(pointer)
  move(event)
}
function place() {
  if (playing.value || recording.value || loading.value || props.fx.busy) return
  placePadPoint(
    props.fx,
    effect,
    settings.value,
    path.value,
    storedPoint(),
    outside.value ? current.value : at()
  )
  trial.reset()
}
function commit() {
  if (point.value && !playing.value) place()
  release()
}
function end(event: PointerEvent) {
  if (pointer !== event.pointerId) return
  if (event.type === 'pointerup') commit()
  else release()
}
function resetCenter() {
  if (recording.value || loading.value || props.fx.busy) return
  change(0, lo, pitch || trans ? 0.5 : 1)
  if (!playing.value) place()
  release()
}
function onPadWheel(event: WheelEvent) {
  if (props.fx.busy || loading.value || pointer !== undefined) return
  const raw = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!raw) return
  const dir = raw < 0 ? 1 : -1
  const step = event.shiftKey ? 0.01 : 0.05
  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.altKey
  if (bipolar) {
    if (horizontal) change(value.value.amount + dir * step, value.value.q)
    else change(value.value.amount, value.value.q + dir * step * (hi - lo))
  } else if (delay || pitch || trans) {
    if (horizontal) {
      const hStep = pitch ? (event.shiftKey ? 0.1 : 1) / 24 : step
      change(value.value.amount, lo, xPos(value.value) / 100 + dir * hStep)
    } else {
      change(value.value.amount + dir * step, lo, xPos(value.value) / 100)
    }
  } else {
    change(value.value.amount + dir * step, lo)
  }
  if (!playing.value) place()
  release()
}
function key(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    finish(false)
    return
  }
  if (!event.ctrlKey && !event.metaKey && !event.altKey && !props.fx.busy) {
    if (event.key === 'Home' || (!event.shiftKey && (event.key === '0' || event.code === 'KeyR'))) {
      event.preventDefault()
      resetCenter()
      return
    }
    if (!event.repeat && !event.shiftKey && event.code === 'KeyC') {
      event.preventDefault()
      showCurve()
      return
    }
    if (
      !event.repeat &&
      event.code === 'KeyH' &&
      playing.value &&
      !recording.value &&
      !loading.value
    ) {
      event.preventDefault()
      toggleHold()
      return
    }
    if (
      !event.repeat &&
      event.key === 'Enter' &&
      !playing.value &&
      !recording.value &&
      !loading.value &&
      sample.value
    ) {
      event.preventDefault()
      place()
      return
    }
  }
  const isPadNudge =
    event.key.startsWith('Arrow') ||
    event.key === '[' ||
    event.key === ']' ||
    event.key === 'PageUp' ||
    event.key === 'PageDown'
  if (!isPadNudge || props.fx.busy) return
  event.stopPropagation()
  event.preventDefault()
  const isPage = event.key === 'PageUp' || event.key === 'PageDown'
  const step = isPage ? 0.2 : event.shiftKey ? 0.01 : 0.05
  const up = event.key === 'ArrowUp' || event.key === 'PageUp'
  const down = event.key === 'ArrowDown' || event.key === 'PageDown'
  const left = event.key === 'ArrowLeft' || event.key === '['
  const right = event.key === 'ArrowRight' || event.key === ']'
  if (delay || pitch || trans) {
    const horizontalStep = pitch ? (event.shiftKey ? 0.1 : 1) / 24 : step
    change(
      value.value.amount + (up ? step : down ? -step : 0),
      lo,
      xPos(value.value) / 100 + (right ? horizontalStep : left ? -horizontalStep : 0)
    )
    return
  }
  if (!bipolar) {
    change(value.value.amount + (up || right ? step : -step), lo)
    return
  }
  change(
    value.value.amount + (left ? -step : right ? step : 0),
    value.value.q + (up ? step : down ? -step : 0)
  )
}
// Starting a take at the playhead changes the pad's normalized origin to zero.
// Only a backwards transport jump should end recording.
watch(
  () => props.mix.playheadSec.value,
  (now, prev) => {
    if (recording.value && (current.value >= 1 || now < prev - 0.001)) return finish(true)
    if (fader) slide(fader.axis, fader.value)
    else capture()
  }
)
watch(playing, (on) => {
  if (!on && !loading.value) {
    startedHere = false
    if (recording.value) finish(true)
    else {
      held.value = false
      release()
    }
  }
})
watch(
  () => props.browsing,
  (open) => {
    if (open) {
      held.value = false
      release()
    }
  }
)
function transportKey(event: KeyboardEvent) {
  if (props.browsing) return
  if (!recording.value && !loading.value) {
    if (event.key === 'Escape' && (held.value || sample.value || trial.changes.value)) {
      event.preventDefault()
      event.stopImmediatePropagation()
      release()
      trial.reset()
    }
    return
  }
  if (event.key === 'Escape' || event.code === 'Space') {
    event.preventDefault()
    event.stopImmediatePropagation()
    const stop = event.code === 'Space' && !startedHere
    finish(event.code === 'Space')
    if (stop) props.mix.handleTransportStop()
  }
}
window.addEventListener('keydown', transportKey, true)
onScopeDispose(() => {
  window.removeEventListener('keydown', transportKey, true)
  finish(recording.value)
})
</script>
<template>
  <div class="xy">
    <header>
      <BubbleBoxTrigger tag="output" :title="status" only-when-overflow>{{
        status
      }}</BubbleBoxTrigger>
      <template v-if="!recording && !loading">
        <template v-if="playing">
          <BubbleBoxTrigger
            tag="label"
            class="trial-mix"
            :title="t('mixtape.studio.trialMixHint')"
            @wheel.prevent="wheelTrialMix"
          >
            {{ t('mixtape.studio.fxMix') }}
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              data-trial-mix
              :disabled="fx.busy"
              :value="previewMix"
              :aria-label="t('mixtape.studio.fxMix')"
              @input="setTrial({ mix: ($event.target as HTMLInputElement).valueAsNumber / 100 })"
              @wheel.prevent.stop="wheelTrialMix"
              @dblclick="setTrial({ mix: 1 })"
              @keydown.home.prevent="setTrial({ mix: 1 })"
            />
            <b @dblclick="setTrial({ mix: 1 })">{{ previewMix }}%</b>
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            data-trial-hold
            :title="t('mixtape.studio.trialHoldHint')"
            shortcut="H"
            :aria-pressed="held"
            type="button"
            :disabled="fx.busy"
            @click="toggleHold"
            >{{ t('mixtape.studio.trialHold') }}</BubbleBoxTrigger
          >
        </template>
        <template v-else-if="sample">
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            class="place"
            data-trial-place
            :title="t('mixtape.studio.trialPlaceHint')"
            shortcut="Enter"
            type="button"
            :disabled="fx.busy"
            @click="place"
            >{{
              t(auditioning ? 'mixtape.studio.trialPlace' : 'mixtape.studio.trialApply')
            }}</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            data-trial-reset
            :title="t('mixtape.studio.trialReset')"
            shortcut="Esc"
            :aria-label="t('mixtape.studio.trialReset')"
            type="button"
            @click="trial.reset"
            >×</BubbleBoxTrigger
          >
        </template>
      </template>
      <span v-if="capturedLength" class="take-length">{{ capturedLength }}</span>
      <BubbleBoxTrigger
        v-if="!free"
        tag="button"
        type="button"
        wrapper-tag="span"
        :title="
          t(
            exists
              ? trans
                ? 'mixtape.studio.transMotionHint'
                : pitch
                  ? 'mixtape.studio.pitchMotionHint'
                  : delay
                    ? 'mixtape.studio.delayMotionHint'
                    : bipolar
                      ? 'mixtape.studio.xyRecordHint'
                      : 'mixtape.studio.motionRecordHint'
              : 'mixtape.studio.motionStart'
          )
        "
        :disabled="loading || fx.busy || !!solo?.target.value"
        :aria-pressed="recording"
        data-pad-record
        @click="toggle()"
        >{{ recording ? '■' : '●' }} {{ t('mixtape.studio.xyRecord') }}</BubbleBoxTrigger
      >
      <BubbleBoxTrigger
        v-if="fx.insertBlock && (!recording || free)"
        tag="button"
        type="button"
        wrapper-tag="span"
        data-free-record
        :title="t('mixtape.studio.fxFreeHint')"
        :aria-pressed="free"
        :disabled="loading || fx.busy || !!solo?.target.value"
        @click="toggle(true)"
        >{{ free ? '■ ' : '＋ ' }}{{ t('mixtape.studio.fxFree') }}</BubbleBoxTrigger
      >
      <BubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        data-filter-curve
        :title="t('mixtape.studio.xyCurveHint')"
        @click="showCurve"
      >
        {{ t('mixtape.studio.xyCurve') }}
      </BubbleBoxTrigger>
    </header>
    <div
      role="group"
      tabindex="0"
      :aria-label="
        t(
          trans
            ? 'mixtape.studio.transMotionHint'
            : pitch
              ? 'mixtape.studio.pitchMotionHint'
              : delay
                ? 'mixtape.studio.delayMotionHint'
                : bipolar
                  ? 'mixtape.studio.xyHint'
                  : 'mixtape.studio.motionRecordHint'
        )
      "
      class="xy-pad"
      :class="{ recording, held }"
      @pointerdown.prevent="begin"
      @pointermove="move"
      @pointerup="end"
      @pointercancel="end"
      @lostpointercapture="end"
      @dblclick.prevent="resetCenter"
      @wheel.prevent="onPadWheel"
      @keydown="key"
      @keyup="
        ($event.key.startsWith('Arrow') ||
          $event.key === '[' ||
          $event.key === ']' ||
          $event.key === 'PageUp' ||
          $event.key === 'PageDown') &&
        commit()
      "
      @blur="release"
    >
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path
          d="M25 0V100M75 0V100M0 25H100M0 50H100M0 75H100"
          stroke="var(--border)"
          fill="none"
          vector-effect="non-scaling-stroke"
        />
        <path d="M50 0V100" stroke="var(--text-weak)" vector-effect="non-scaling-stroke" />
        <line
          :x1="xPos(value)"
          :x2="xPos(value)"
          y1="0"
          y2="100"
          :stroke="held ? 'var(--studio-sample)' : 'var(--studio-amber)'"
          stroke-dasharray="2 2"
          opacity="0.4"
          vector-effect="non-scaling-stroke"
        />
        <line
          x1="0"
          x2="100"
          :y1="yPos(value)"
          :y2="yPos(value)"
          :stroke="held ? 'var(--studio-sample)' : 'var(--studio-amber)'"
          stroke-dasharray="2 2"
          opacity="0.4"
          vector-effect="non-scaling-stroke"
        />
        <polyline
          v-if="!xy"
          :points="line(traceFxCurve(path))"
          fill="none"
          stroke="var(--text-weak)"
          stroke-dasharray="3 2"
          vector-effect="non-scaling-stroke"
        />
        <polyline
          v-for="(trail, i) in trails"
          :key="i"
          :points="trail"
          fill="none"
          stroke="var(--studio-amber)"
          :opacity="0.35 + (0.5 * (i + 1)) / trails.length"
          vector-effect="non-scaling-stroke"
        />
        <polyline
          :points="trace"
          fill="none"
          stroke="var(--studio-amber)"
          vector-effect="non-scaling-stroke"
        />
      </svg>
      <span>{{ bipolar ? 'Q ↑' : delay ? t('mixtape.studio.delaySend') + ' ↑' : '100%' }}</span>
      <span>{{ bipolar ? 'LPF' : pitch ? '−12' : '0%' }}</span
      ><span>{{
        bipolar
          ? 'HPF'
          : pitch
            ? '+12 ' + t('mixtape.studio.pitchAxis')
            : delay
              ? t('mixtape.studio.delayFeedback') + ' → ' + Math.round(feedback * 100) + '%'
              : trans
                ? t('mixtape.studio.gateWidth') + ' → 100%'
                : t('mixtape.studio.motionAxis')
      }}</span>
      <i :style="{ left: xPos(value) + '%', top: yPos(value) + '%' }" />
    </div>
  </div>
</template>
<style scoped>
.xy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 6px;
  padding: 0 6px 6px;
}
header {
  display: flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
header :deep(button) {
  white-space: nowrap;
}
.trial-mix {
  display: flex;
  align-items: center;
  font-size: 10px;
  gap: 3px;
  font-variant-numeric: tabular-nums;
}
.trial-mix b {
  min-width: 3.4ch;
  text-align: right;
  font-weight: normal;
}
.trial-mix input {
  margin: 0;
  width: clamp(44px, 7vw, 110px);
  height: 14px;
  accent-color: var(--studio-sample);
}
button.place,
.xy-pad.held {
  border-color: var(--studio-sample);
  outline-color: var(--studio-sample);
}
output {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-right: auto;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
button {
  font: inherit;
  cursor: pointer;
  color: var(--text);
  border: 1px solid var(--border);
  background: var(--bg-elev);
  border-radius: 3px;
  padding: 0 6px;
  line-height: 16px;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
button[aria-pressed='true'],
button:enabled:hover {
  color: var(--studio-amber);
  border-color: currentColor;
}
.take-length {
  color: var(--studio-amber);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.xy-pad {
  position: relative;
  flex: 1;
  min-height: 52px;
  color: var(--text-secondary);
  background: var(--waveform-bg);
  touch-action: none;
  cursor: crosshair;
  outline: 1px solid var(--border);
}
.xy-pad.held i {
  box-shadow: 0 0 0 3px var(--studio-sample);
}
@media (max-width: 620px) {
  header {
    flex-wrap: wrap;
    row-gap: 2px;
  }
}
@media (max-width: 820px) {
  header {
    gap: 2px;
  }
  .trial-mix input {
    width: 40px;
  }
  header button {
    padding-inline: 3px;
  }
}
.xy-pad.recording {
  outline-color: var(--studio-amber);
}
.xy-pad:focus-visible {
  outline-color: var(--studio-transition);
}
svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
span {
  font-size: 9px;
}
.xy-pad span {
  position: absolute;
  left: 5px;
  top: 4px;
  pointer-events: none;
}
.xy-pad span:nth-of-type(2) {
  top: auto;
  bottom: 3px;
}
.xy-pad span:last-of-type {
  left: auto;
  right: 5px;
  top: auto;
  bottom: 3px;
}
i {
  position: absolute;
  width: 9px;
  height: 9px;
  background: var(--studio-amber);
  border-radius: 50%;
  border: 1px solid var(--bg);
  transform: translate(-50%, -50%);
  pointer-events: none;
}
</style>
