<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  sampleVolumeAt,
  sampleFilterHz,
  readSampleVolume,
  visibleSampleVolume,
  SAMPLE_CURVE_MAX_DB,
  SAMPLE_CURVE_MIN_DB,
  type SampleVolumePoint
} from '@shared/mixtapeSampleVolume'
import type { MixtapeSampleClip, SampleCurve } from '@shared/mixtapeSampleClips'
import { readSampleEffect } from '@shared/mixtapeSampleEffect'

const props = defineProps<{
  clip: MixtapeSampleClip
  channel: SampleCurve
  duration: number
  busy: boolean
}>()
const emit = defineEmits<{ change: [MixtapeSampleClip] }>()
const { t } = useI18n()
const stage = ref<HTMLElement>()
const draft = ref<SampleVolumePoint[]>()
const isSend = (channel: SampleCurve) => channel === 'echo' || channel === 'reverb'
const low = computed(() => (isSend(props.channel) ? 0 : SAMPLE_CURVE_MIN_DB))
const high = computed(() =>
  isSend(props.channel) ? 100 : props.channel === 'filter' ? 0 : SAMPLE_CURVE_MAX_DB
)
const active = ref<number>()
const hoverReadout = ref<string>('')
const start = computed(() => props.clip.sourceStartSec)
const end = computed(() => Number((start.value + props.duration).toFixed(4)))
const stored = computed(() => {
  const { clip, channel } = props
  if (channel === 'volume') return clip.volumePoints
  if (channel === 'filter') return clip.filterPoints
  if (isSend(channel))
    return clip.effects?.[channel]?.map(({ sec, amount }) => ({ sec, db: amount * 100 }))
  return clip.eqPoints?.[channel]
})
const points = computed(() => visibleSampleVolume(stored.value ?? [], start.value, end.value))
const visible = computed(() => draft.value ?? points.value)
const x = (p: SampleVolumePoint) => (100 * (p.sec - start.value)) / (end.value - start.value)
const y = (p: SampleVolumePoint) => (100 * (high.value - p.db)) / (high.value - low.value)
const polyline = computed(() => visible.value.map((p) => [x(p), y(p)].join(',')).join(' '))
const valueLabel = (p: SampleVolumePoint) =>
  isSend(props.channel)
    ? Math.round(p.db) + '%'
    : props.channel === 'filter'
      ? Math.round(sampleFilterHz(p.db)) + ' Hz'
      : (p.db > 0 ? '+' : '') + Number(p.db.toFixed(1)) + ' dB'
let drag:
  | {
      id: number
      index: number
      added: boolean
      x: number
      y: number
      initial: SampleVolumePoint[]
    }
  | undefined

function write(next: SampleVolumePoint[]) {
  if (props.busy) return
  const outside = (stored.value ?? []).filter((p) => p.sec < start.value || p.sec > end.value)
  const clip = { ...props.clip }
  if (isSend(props.channel)) {
    const effects = { ...clip.effects }
    const steps = readSampleEffect(
      [...outside, ...next].map(({ sec, db }) => ({ sec, amount: db / 100 }))
    )
    if (steps.some(({ amount }) => amount > 0)) effects[props.channel] = steps
    else delete effects[props.channel]
    if (Object.keys(effects).length) clip.effects = effects
    else delete clip.effects
    emit('change', clip)
    return
  }
  const all = readSampleVolume([...outside, ...next])
  const keep = all.length > 2 || all.some((p) => p.db !== 0)
  if (props.channel === 'volume') {
    if (keep) clip.volumePoints = all
    else delete clip.volumePoints
  } else {
    if (props.channel === 'filter') {
      if (keep) clip.filterPoints = all
      else delete clip.filterPoints
      emit('change', clip)
      return
    }
    const eq = { ...clip.eqPoints }
    if (keep) eq[props.channel] = all
    else delete eq[props.channel]
    if (Object.keys(eq).length) clip.eqPoints = eq
    else delete clip.eqPoints
  }
  emit('change', clip)
}
async function insertAt(offset: number) {
  if (props.busy || drag) return
  const sec = Number((start.value + offset).toFixed(4))
  if (sec < start.value || sec > end.value) return
  const list = points.value.map((p) => ({ ...p }))
  const existing = list.findIndex((p) => Math.abs(p.sec - sec) < 0.0001)
  const emptySend = isSend(props.channel) && !list.some((p) => p.db > 0)
  let index = existing
  if (existing < 0) {
    index = list.findIndex((p) => p.sec > sec)
    if (index < 0) return
    list.splice(index, 0, { sec, db: emptySend ? 50 : sampleVolumeAt(list, sec) })
  } else if (emptySend) list[index].db = 50
  if (existing < 0 || emptySend) write(list)
  active.value = index
  await nextTick()
  stage.value?.focus({ preventScroll: true })
}
defineExpose({ insertAt })
function fromPointer(event: PointerEvent) {
  const rect = stage.value!.getBoundingClientRect()
  const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
  const db = high.value - ((event.clientY - rect.top) / rect.height) * (high.value - low.value)
  return {
    sec: Number((start.value + fraction * (end.value - start.value)).toFixed(4)),
    db: Math.max(low.value, Math.min(high.value, Math.round(db * 2) / 2))
  }
}
function begin(event: PointerEvent) {
  if (!stage.value || drag || props.busy || event.button !== 0 || !event.isPrimary) return
  const node = (event.target as Element).closest<HTMLElement>('[data-volume-point]')
  const initial = points.value.map((p) => ({ ...p }))
  let index: number
  let added = false
  if (node) index = Number(node.dataset.volumePoint)
  else {
    const p = fromPointer(event)
    index = initial.findIndex((it) => it.sec >= p.sec)
    if (index < 0) index = initial.length - 1
    if (initial[index].sec !== p.sec) {
      initial.splice(index, 0, p)
      added = true
    }
  }
  const focusTarget = node ?? stage.value
  focusTarget.focus({ preventScroll: true })
  stage.value.setPointerCapture(event.pointerId)
  drag = { id: event.pointerId, index, added, initial, x: event.clientX, y: event.clientY }
  active.value = index
  draft.value = initial
}
function move(event: PointerEvent) {
  if (stage.value) {
    const p = fromPointer(event)
    hoverReadout.value = `${Number((p.sec - start.value).toFixed(2))}s · ${valueLabel(p)}`
  }
  if (!drag || drag.id !== event.pointerId || !stage.value) return
  const { index, initial } = drag
  if (event.clientX === drag.x && event.clientY === drag.y) {
    draft.value = initial
    return
  }
  const p = fromPointer(event)
  p.sec =
    index === 0 || index === initial.length - 1
      ? initial[index].sec
      : Number(
          Math.max(
            initial[index - 1].sec + 0.0001,
            Math.min(initial[index + 1].sec - 0.0001, p.sec)
          ).toFixed(4)
        )
  draft.value = initial.map((v, i) => (i === index ? p : v))
}
function cancel() {
  const id = drag?.id
  drag = undefined
  draft.value = undefined
  if (id !== undefined && stage.value?.hasPointerCapture(id)) stage.value.releasePointerCapture(id)
}
function finish(event: PointerEvent) {
  if (drag?.id !== event.pointerId) return
  move(event)
  const next = draft.value,
    changed = drag.added || next !== drag.initial
  cancel()
  if (next && changed) write(next)
}
function removeOrResetPoint(index: number) {
  if (props.busy || drag) return
  const next = points.value.map((p) => ({ ...p }))
  const p = next[index]
  if (!p) return
  if (index > 0 && index < next.length - 1) {
    next.splice(index, 1)
    active.value = undefined
    stage.value?.focus({ preventScroll: true })
  } else {
    if (p.db === 0) return
    p.db = 0
  }
  write(next)
}
function wheelPoint(index: number, event: WheelEvent) {
  if (props.busy || drag || !event.deltaY) return
  const next = points.value.map((p) => ({ ...p }))
  const p = next[index]
  if (!p) return
  const step = isSend(props.channel) ? (event.shiftKey ? 1 : 5) : event.shiftKey ? 0.5 : 1
  const db = Math.max(
    low.value,
    Math.min(high.value, Number((p.db + (event.deltaY < 0 ? step : -step)).toFixed(1)))
  )
  if (db === p.db) return
  p.db = db
  active.value = index
  write(next)
}
function leavePoint(index: number, event: PointerEvent) {
  if (drag || active.value !== index) return
  if (document.activeElement === event.currentTarget) return
  active.value = undefined
}
function key(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (drag) cancel()
    return
  }
  if (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    visible.value.length > 0 &&
    (event.key === 'Home' || event.key === 'End')
  ) {
    event.preventDefault()
    event.stopPropagation()
    const targetIdx = event.key === 'Home' ? 0 : visible.value.length - 1
    active.value = targetIdx
    stage.value
      ?.querySelector<HTMLButtonElement>(`[data-volume-point="${targetIdx}"]`)
      ?.focus({ preventScroll: true })
    return
  }
  const handle = event.target instanceof HTMLElement ? event.target.dataset.volumePoint : undefined
  const i = handle === undefined ? active.value : Number(handle)
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    visible.value.length > 0 &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    event.preventDefault()
    event.stopPropagation()
    const forward = event.code === 'BracketRight' || event.key === ']'
    const baseIdx = i ?? (forward ? -1 : visible.value.length)
    const nextIdx = Math.max(0, Math.min(visible.value.length - 1, baseIdx + (forward ? 1 : -1)))
    active.value = nextIdx
    stage.value
      ?.querySelector<HTMLButtonElement>(`[data-volume-point="${nextIdx}"]`)
      ?.focus({ preventScroll: true })
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    event.stopPropagation()
    if (i === undefined || props.busy || drag) return
    const next = points.value.map((p) => ({ ...p }))
    const p = next[i]
    if (!p) return
    if (i > 0 && i < next.length - 1) next.splice(i, 1)
    else p.db = 0
    active.value = undefined
    stage.value?.focus({ preventScroll: true })
    write(next)
    return
  }
  if (i === undefined || props.busy || drag) return
  const next = points.value.map((p) => ({ ...p }))
  const p = next[i]
  if (!p) return
  if (
    event.key === 'Home' ||
    (!event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      (event.key === '0' || event.code === 'KeyR'))
  ) {
    if (p.db === 0) return
    p.db = 0
  } else if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    event.key === 'End'
  ) {
    if (p.db === high.value) return
    p.db = high.value
  } else if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    event.code === 'KeyM'
  ) {
    if (p.db === low.value) return
    p.db = low.value
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    if (!i || i === next.length - 1) return
    const delta = (event.shiftKey ? 0.001 : 0.01) * (event.key === 'ArrowRight' ? 1 : -1)
    p.sec = Math.min(next[i + 1].sec - 0.0001, Math.max(next[i - 1].sec + 0.0001, p.sec + delta))
  } else if (
    event.key === 'ArrowUp' ||
    event.key === 'ArrowDown' ||
    event.key === 'PageUp' ||
    event.key === 'PageDown'
  ) {
    const isPage = event.key === 'PageUp' || event.key === 'PageDown'
    const step = isSend(props.channel)
      ? isPage
        ? 15
        : event.shiftKey
          ? 1
          : 5
      : isPage
        ? 3
        : event.shiftKey
          ? 0.5
          : 1
    const dir = event.key === 'ArrowUp' || event.key === 'PageUp' ? 1 : -1
    p.db = Math.max(low.value, Math.min(high.value, Number((p.db + dir * step).toFixed(1))))
  } else return
  event.preventDefault()
  event.stopPropagation()
  write(next)
}
watch([() => props.clip, () => props.duration], cancel)
watch(
  () => props.channel,
  () => {
    if (stage.value?.contains(document.activeElement)) stage.value.focus({ preventScroll: true })
    cancel()
    active.value = undefined
  }
)
</script>

<template>
  <div
    ref="stage"
    class="sample-volume-editor"
    role="group"
    tabindex="-1"
    :aria-label="t('mixtape.sampleCurve.' + channel)"
    @pointerdown.stop.prevent="begin"
    @pointermove="move"
    @pointerleave="hoverReadout = ''"
    @pointerup.stop="finish"
    @lostpointercapture="cancel"
    @pointercancel="cancel"
    @contextmenu.stop.prevent
    @mousedown.stop
    @keydown="key"
  >
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polyline
        :points="polyline"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        vector-effect="non-scaling-stroke"
      />
    </svg>
    <button
      v-for="(p, i) in visible"
      :key="i"
      type="button"
      class="sample-volume-point"
      :data-volume-point="i"
      :class="{ 'is-active': i === active }"
      :style="{ left: x(p) + '%', top: y(p) + '%' }"
      role="slider"
      :aria-label="
        t('mixtape.sampleCurve.point', {
          channel: t('mixtape.sampleCurve.' + channel),
          sec: Number((p.sec - start).toFixed(2))
        })
      "
      aria-orientation="vertical"
      :aria-valuemin="low"
      :aria-valuemax="high"
      :aria-valuenow="Number(p.db.toFixed(1))"
      :aria-valuetext="valueLabel(p)"
      @focus="active = i"
      @blur="active === i && !drag && (active = undefined)"
      @pointerenter="active = i"
      @pointerleave="leavePoint(i, $event)"
      @wheel.stop.prevent="wheelPoint(i, $event)"
      @contextmenu.stop.prevent="removeOrResetPoint(i)"
      @dblclick.stop.prevent="removeOrResetPoint(i)"
    />
    <span v-if="active !== undefined && visible[active]" class="sample-volume-value"
      >{{ Number((visible[active].sec - start).toFixed(2)) }}s ·
      {{ valueLabel(visible[active]) }}</span
    >
    <span v-else-if="hoverReadout" class="sample-volume-value">{{ hoverReadout }}</span>
  </div>
</template>

<style scoped>
.sample-volume-editor {
  position: absolute;
  inset: var(--sample-curve-insets, 17px 6px 6px);
  touch-action: none;
  color: var(--text);
  outline: none;
  cursor: crosshair;
  z-index: 1;
}
.sample-volume-editor svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  overflow: visible;
}
button.sample-volume-point {
  position: absolute;
  width: 12px;
  height: 12px;
  padding: 0;
  border: 0;
  background: transparent;
  transform: translate(-50%, -50%);
  cursor: ns-resize;
  touch-action: none;
}
.sample-volume-point::after {
  content: '';
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background: var(--text);
  box-shadow: 0 0 0 1px var(--waveform-bg);
}
.sample-volume-point:hover::after,
.sample-volume-point:focus-visible::after {
  background: var(--accent);
}
.sample-volume-value {
  position: absolute;
  right: 2px;
  top: -15px;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--text);
  background: var(--waveform-bg);
  border-radius: 3px;
  padding-inline: 3px;
  pointer-events: none;
}
.sample-volume-point.is-active {
  outline: 2px solid var(--studio-amber);
  outline-offset: 1px;
  z-index: 2;
}
</style>
