<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  buildMixEnvelopePolylineByControlPoints,
  mapMixEnvelopeGainToYPercent,
  mapMixEnvelopeYPercentToGain,
  MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM,
  normalizeMixEnvelopePoints
} from '@renderer/composables/mixtape/gainEnvelope'
import {
  resolveMagneticEnvelopeTime,
  splitEnvelopeAt
} from '@renderer/composables/mixtape/gainEnvelopeEditing'
import {
  findNearestWindowPointIndex,
  hasNonUnityWindowPoints,
  nudgeEnvelopeGainByDb,
  resetWindowPointsToUnity
} from '@renderer/composables/mixtape/transitionCurveRowEdit'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import {
  curveWindows,
  windowPoints,
  commitWindowPoints,
  type CurveWindow
} from '@renderer/composables/mixtape/transitionCurveWindow'
import type { HandoffLane, TransitionRange } from '@renderer/composables/mixtape/transitionPresets'
import type { MixtapeGainPoint, TimelineTrackLayout } from '@renderer/composables/mixtape/types'

const props = defineProps<{
  item: TimelineTrackLayout
  duration: number
  cuts?: TimelineTrackLayout['track']['studioCuts']
  range: TransitionRange
  lane: HandoffLane
  beats: number[]
  snap: boolean
  preview?: MixtapeGainPoint[]
  disabled: boolean
}>()
const emit = defineEmits<{ edit: [before: MixtapeGainPoint[], after: MixtapeGainPoint[]] }>()
const { t } = useI18n()
const points = computed(() =>
  normalizeMixEnvelopePoints(
    props.lane,
    props.item.track[MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[props.lane]],
    props.duration
  )
)
const spans = computed(() =>
  curveWindows(props.item.track, props.item.startSec, props.duration, props.range, props.cuts)
)
const draft = ref<MixtapeGainPoint[]>()
const dragReadout = ref<{ leftPct: number; text: string; spanBegin: number; index: number } | null>(
  null
)
function formatGainReadout(gain: number): string {
  if (!(gain > 0.001)) return '-∞ dB'
  const db = 20 * Math.log10(gain)
  const rounded = Math.abs(db) < 0.05 ? 0 : db
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} dB`
}
let drag:
  | {
      id: number
      target: HTMLElement
      span: CurveWindow
      index: number
      before: MixtapeGainPoint[]
      inner: MixtapeGainPoint[]
      min: number
      max: number
      latched: number | null
      x: number
      y: number
      added: boolean
    }
  | undefined
const visible = computed(() =>
  spans.value.map((span) => {
    const inner = windowPoints(props.lane, draft.value ?? props.preview ?? points.value, span)
    const length = span.end - span.start
    const local = inner.map((p) => ({ ...p, sec: p.sec - span.start }))
    const path = buildMixEnvelopePolylineByControlPoints({
      param: props.lane,
      points: local,
      durationSec: length,
      normalize: false
    })
    return {
      span,
      path,
      dots: local.map((p) => ({
        x: (100 * p.sec) / length,
        y: mapMixEnvelopeGainToYPercent(props.lane, p.gain)
      }))
    }
  })
)
let wheelReadoutTimer: number | undefined
const focusedPointIndex = ref<number | null>(null)
onBeforeUnmount(() => {
  window.clearTimeout(wheelReadoutTimer)
})
function flashWindowPointReadout(span: CurveWindow, inner: MixtapeGainPoint[], index: number) {
  const pt = inner[index]
  if (!pt) return
  const rangeSpan = props.range.end - props.range.start
  const globalSec = span.begin + (pt.sec - span.start)
  dragReadout.value = {
    leftPct:
      rangeSpan > 0
        ? Math.max(4, Math.min(96, ((globalSec - props.range.start) / rangeSpan) * 100))
        : 50,
    text: formatGainReadout(pt.gain),
    spanBegin: span.begin,
    index
  }
  window.clearTimeout(wheelReadoutTimer)
  wheelReadoutTimer = window.setTimeout(() => {
    if (!drag) dragReadout.value = null
  }, 900)
}
function onPieceKeydown(e: KeyboardEvent, span: CurveWindow) {
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    cancel()
    return
  }
  if (props.disabled || drag || e.ctrlKey || e.metaKey || e.altKey) return
  const inner = windowPoints(props.lane, points.value, span).map((p) => ({ ...p }))
  if (!inner.length) return
  if (e.code === 'BracketLeft' || e.code === 'BracketRight' || e.key === '[' || e.key === ']') {
    e.preventDefault()
    e.stopPropagation()
    const forward = e.code === 'BracketRight' || e.key === ']'
    const cur = focusedPointIndex.value ?? (forward ? -1 : inner.length)
    const nextIdx = Math.max(0, Math.min(inner.length - 1, cur + (forward ? 1 : -1)))
    focusedPointIndex.value = nextIdx
    flashWindowPointReadout(span, inner, nextIdx)
    return
  }
  if (e.key === 'Home' || (!e.shiftKey && (e.key === '0' || e.code === 'KeyR'))) {
    e.preventDefault()
    e.stopPropagation()
    resetRowWindowsToUnity()
    return
  }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'PageUp' || e.key === 'PageDown') {
    e.preventDefault()
    e.stopPropagation()
    const targetIdx = Math.max(
      0,
      Math.min(inner.length - 1, focusedPointIndex.value ?? Math.floor(inner.length / 2))
    )
    focusedPointIndex.value = targetIdx
    const isPage = e.key === 'PageUp' || e.key === 'PageDown'
    const dir = e.key === 'ArrowUp' || e.key === 'PageUp' ? 1 : -1
    const stepDb = dir * (isPage ? 2 : e.shiftKey ? 0.1 : 0.5)
    const nextGain = nudgeEnvelopeGainByDb(props.lane, inner[targetIdx].gain, stepDb)
    if (Math.abs(nextGain - inner[targetIdx].gain) < 0.00001) return
    const before = points.value
    inner[targetIdx] = { ...inner[targetIdx], gain: nextGain }
    const after = commitWindowPoints(props.lane, before, span, inner, props.duration)
    flashWindowPointReadout(span, inner, targetIdx)
    emit('edit', before, after)
  }
}
const hasWindowEdit = computed(() =>
  spans.value.some((span) => hasNonUnityWindowPoints(windowPoints(props.lane, points.value, span)))
)
function resetRowWindowsToUnity() {
  if (props.disabled || drag || !hasWindowEdit.value) return
  const before = points.value
  let current = before
  for (const span of spans.value) {
    const inner = windowPoints(props.lane, current, span)
    if (!hasNonUnityWindowPoints(inner)) continue
    current = commitWindowPoints(
      props.lane,
      current,
      span,
      resetWindowPointsToUnity(inner),
      props.duration
    )
  }
  if (current !== before) emit('edit', before, current)
}
function wheelPoint(e: WheelEvent, span: CurveWindow) {
  if (props.disabled || drag || !e.deltaY) return
  const target = e.currentTarget as HTMLElement
  const r = target.getBoundingClientRect()
  if (!(r.width > 0) || !(r.height > 0)) return
  const inner = windowPoints(props.lane, points.value, span).map((p) => ({ ...p }))
  const index = findNearestWindowPointIndex({
    points: inner,
    spanStart: span.start,
    spanEnd: span.end,
    lane: props.lane,
    widthPx: r.width,
    heightPx: r.height,
    offsetX: e.clientX - r.left,
    offsetY: e.clientY - r.top
  })
  if (index < 0) return
  const stepDb = (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.1 : 0.5)
  const nextGain = nudgeEnvelopeGainByDb(props.lane, inner[index].gain, stepDb)
  if (Math.abs(nextGain - inner[index].gain) < 0.00001) return
  const before = points.value
  inner[index] = { ...inner[index], gain: nextGain }
  const after = commitWindowPoints(props.lane, before, span, inner, props.duration)
  focusedPointIndex.value = index
  flashWindowPointReadout(span, inner, index)
  emit('edit', before, after)
}
function cancel() {
  window.clearTimeout(wheelReadoutTimer)
  const g = drag
  drag = undefined
  draft.value = undefined
  dragReadout.value = null
  if (g?.target.hasPointerCapture(g.id)) g.target.releasePointerCapture(g.id)
}
function motion(e: PointerEvent) {
  const g = drag
  if (!g || g.id !== e.pointerId) return
  const r = g.target.getBoundingClientRect(),
    s = g.span
  const sec = s.start + ((e.clientX - r.left) / r.width) * (s.end - s.start)
  const grid = props.beats.map((beat) => ({ sec: s.start + beat - s.begin }))
  const snapped = resolveMagneticEnvelopeTime({
    sec,
    grid,
    pxPerSec: r.width / (s.end - s.start),
    enabled: props.snap && !e.altKey,
    latched: g.latched,
    min: g.min,
    max: g.max
  })
  g.latched = snapped.latched
  const nextGain = mapMixEnvelopeYPercentToGain(props.lane, (100 * (e.clientY - r.top)) / r.height)
  const inner = g.inner.slice()
  inner[g.index] = {
    ...inner[g.index],
    sec: Number(snapped.sec.toFixed(4)),
    gain: nextGain
  }
  const rangeSpan = props.range.end - props.range.start
  const globalSec = s.begin + (snapped.sec - s.start)
  dragReadout.value = {
    leftPct:
      rangeSpan > 0
        ? Math.max(4, Math.min(96, ((globalSec - props.range.start) / rangeSpan) * 100))
        : 50,
    text: formatGainReadout(nextGain),
    spanBegin: s.begin,
    index: g.index
  }
  draft.value = commitWindowPoints(props.lane, g.before, s, inner, props.duration)
}
function begin(e: PointerEvent, span: CurveWindow) {
  if (!e.isPrimary || e.button !== 0 || props.disabled || drag) return
  const target = e.currentTarget as HTMLElement,
    r = target.getBoundingClientRect()
  let inner = windowPoints(props.lane, points.value, span).map((p) => ({ ...p }))
  const x = e.clientX - r.left,
    y = e.clientY - r.top,
    length = span.end - span.start
  let index = -1,
    nearest = 8
  inner.forEach((p, i) => {
    const dist = Math.hypot(
      x - ((p.sec - span.start) * r.width) / length,
      y - (r.height * mapMixEnvelopeGainToYPercent(props.lane, p.gain)) / 100
    )
    if (dist < nearest) {
      nearest = dist
      index = i
    }
  })
  const added = index < 0
  if (added) {
    const sec = Math.min(span.end, Math.max(span.start, span.start + (x / r.width) * length))
    index = inner.findIndex((p) => p.sec >= sec)
    if (index === 0 || index < 0 || Math.abs(inner[index].sec - sec) < 0.0002) return
    inner = splitEnvelopeAt(inner, sec)
  }
  const sec = inner[index].sec
  const fixed =
    index === 0 ||
    index === inner.length - 1 ||
    inner[index - 1]?.sec === sec ||
    inner[index + 1]?.sec === sec
  const min = fixed ? sec : inner[index - 1].sec + 0.0002,
    max = fixed ? sec : inner[index + 1].sec - 0.0002
  if (min > max) return
  target.focus({ preventScroll: true })
  drag = {
    target,
    id: e.pointerId,
    span,
    index,
    before: points.value,
    inner,
    min,
    max,
    latched: null,
    x: e.clientX,
    y: e.clientY,
    added
  }
  target.setPointerCapture(e.pointerId)
  if (added) motion(e)
}
function end(e: PointerEvent) {
  const g = drag
  if (!g || g.id !== e.pointerId) return
  if (g.added || e.clientX !== g.x || e.clientY !== g.y) motion(e)
  const after = draft.value
  cancel()
  if (after) emit('edit', g.before, after)
}
function editPointAction(e: MouseEvent, span: CurveWindow) {
  if (props.disabled || drag) return
  const target = e.currentTarget as HTMLElement
  const r = target.getBoundingClientRect()
  const length = span.end - span.start
  if (!(r.width > 0) || !(r.height > 0) || !(length > 0)) return
  const inner = windowPoints(props.lane, points.value, span).map((p) => ({ ...p }))
  const x = e.clientX - r.left
  const y = e.clientY - r.top
  let index = -1
  let nearest = 10
  inner.forEach((p, i) => {
    const dist = Math.hypot(
      x - ((p.sec - span.start) * r.width) / length,
      y - (r.height * mapMixEnvelopeGainToYPercent(props.lane, p.gain)) / 100
    )
    if (dist < nearest) {
      nearest = dist
      index = i
    }
  })
  if (index < 0) return
  const before = points.value
  let nextInner: MixtapeGainPoint[]
  if (index > 0 && index < inner.length - 1) {
    nextInner = inner.filter((_, i) => i !== index)
  } else {
    if (Math.abs(inner[index].gain - 1) < 0.0001) return
    nextInner = inner.map((p, i) => (i === index ? { ...p, gain: 1 } : p))
  }
  const after = commitWindowPoints(props.lane, before, span, nextInner, props.duration)
  emit('edit', before, after)
}
watch([points, spans, () => props.disabled], cancel, { flush: 'sync' })
</script>
<template>
  <div class="curve-row" :data-handoff-stem="lane">
    <BubbleBoxTrigger
      tag="span"
      class="curve-name"
      :class="{ 'is-edited': !disabled && hasWindowEdit }"
      :title="!disabled && hasWindowEdit ? t('mixtape.studio.curveRowResetHint') : ''"
      @dblclick.stop.prevent="resetRowWindowsToUnity"
      >{{ t('mixtape.laneNames.' + lane) }}</BubbleBoxTrigger
    >
    <div class="curve-plot">
      <i
        v-for="beat in beats"
        :key="beat"
        class="curve-beat"
        :style="{ left: ((beat - range.start) / (range.end - range.start)) * 100 + '%' }"
      />
      <div
        v-for="{ span, path, dots } in visible"
        :key="span.begin"
        class="curve-piece"
        :tabindex="disabled ? -1 : 0"
        :aria-label="t('mixtape.laneNames.' + lane)"
        :style="{
          left: ((span.begin - range.start) / (range.end - range.start)) * 100 + '%',
          width: ((span.finish - span.begin) / (range.end - range.start)) * 100 + '%'
        }"
        @pointerdown.prevent="begin($event, span)"
        @dblclick.prevent.stop="editPointAction($event, span)"
        @contextmenu.prevent.stop="editPointAction($event, span)"
        @wheel.prevent.stop="wheelPoint($event, span)"
        @pointermove="motion"
        @pointerup="end"
        @pointercancel="cancel"
        @lostpointercapture="cancel"
        @keydown="onPieceKeydown($event, span)"
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polyline :points="path" />
        </svg>
        <b
          v-for="(p, i) in dots"
          :key="i"
          :class="{
            'is-dragging': dragReadout?.spanBegin === span.begin && dragReadout?.index === i
          }"
          :style="{ left: p.x + '%', top: p.y + '%' }"
        />
      </div>
      <output
        v-if="dragReadout"
        class="curve-drag-readout"
        :style="{ left: dragReadout.leftPct + '%' }"
        >{{ dragReadout.text }}</output
      >
      <slot />
    </div>
  </div>
</template>
<style scoped>
.curve-row {
  display: flex;
  align-items: stretch;
  min-width: 0;
  height: 25px;
}
.curve-name {
  width: 52px;
  flex: none;
  align-self: center;
  text-align: right;
  padding-right: 8px;
  box-sizing: border-box;
  font-size: 11px;
  color: var(--text-weak);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  user-select: none;
}
.curve-name.is-edited {
  color: var(--text-secondary);
  cursor: pointer;
}
.curve-name.is-edited:hover {
  color: var(--text);
}
.curve-plot {
  flex: 1;
  position: relative;
  overflow: hidden;
  border-bottom: 1px solid var(--mixtape-panel-border-soft);
  background: var(--waveform-bg);
}
.curve-beat {
  position: absolute;
  inset-block: 0;
  border-left: 1px solid var(--mixtape-grid-line-beat);
  pointer-events: none;
}
.curve-piece {
  position: absolute;
  inset-block: 3px;
  touch-action: none;
  cursor: crosshair;
  color: var(--mix-tab-accent, var(--accent));
  outline: none;
}
.curve-piece svg {
  width: 100%;
  height: 100%;
  overflow: visible;
}
.curve-piece polyline {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}
.curve-piece b {
  position: absolute;
  transform: translate(-50%, -50%);
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0;
  pointer-events: none;
}
.curve-piece:hover b,
.curve-piece:focus b,
.curve-piece b.is-dragging {
  opacity: 1;
}
.curve-piece:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.curve-piece b.is-dragging {
  width: 7px;
  height: 7px;
  box-shadow: 0 0 0 2px color-mix(in srgb, currentColor 28%, transparent);
}
.curve-drag-readout {
  position: absolute;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 4;
  pointer-events: none;
  padding: 1px 5px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  box-shadow: 0 2px 6px var(--mixtape-menu-shadow);
}
</style>
