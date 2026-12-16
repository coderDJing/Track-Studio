<script setup lang="ts">
import type { VstPoint } from '@shared/mixtapeVst'
import openContextMenu from '../rightClickMenu'
import {
  moveVstPoints,
  pasteVstPoints,
  selectVstPoints,
  type VstSelection
} from '../../composables/mixtape/studioVstSelection'
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import { vstStep, vstWrite } from '../../composables/mixtape/studioVstCurve'
import type { useStudioVst } from '../../composables/mixtape/useStudioVst'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { formatTransitionTime } from '@shared/playerTime'
const props = defineProps<{
  model: ReturnType<typeof useStudioVst>
  overlay?: boolean
  recording?: boolean
}>()
const { t } = useI18n()
const { display, points, param, timeline, cursor, locked, draft, setCurve } = props.model
const { view, frame } = props.model
function scroll(e: WheelEvent) {
  if (props.overlay) return
  e.preventDefault()
  e.stopPropagation()
  if (drag || !el.value) return
  const { left, width } = view.value
  const delta = e.deltaY || e.deltaX
  const r = el.value.getBoundingClientRect()
  const fraction = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    frame(left + width * 0.16 * Math.sign(e.deltaX || e.deltaY), width)
  } else {
    const next = Math.max(0.25, width * Math.pow(1.5, Math.sign(delta)))
    frame(left + fraction * (width - next), next)
  }
}
const el = ref<HTMLElement>()
const width = ref(0)
watch(el, (element, _, cleanup) => {
  if (!element || !props.overlay) return
  const observer = new ResizeObserver(([entry]) => {
    width.value = entry.contentRect.width
  })
  observer.observe(element)
  cleanup(() => observer.disconnect())
})
// At overview scale, keep the continuous line exact and thin only the handles.
// Indices stay tied to the full envelope so edits still target the original point.
const handles = computed(() => {
  let previous = -Infinity
  return display.value.flatMap(([sec, v], i) => {
    const left = x(sec)
    if (left < 0 || left > 100) return []
    if (props.overlay) {
      const pixel = (width.value * left) / 100
      if (pixel - previous < 10) return []
      previous = pixel
    }
    return [{ sec, v, i, style: { left: left + '%', top: 100 * (1 - v) + '%' } }]
  })
})
const disabled = computed(() => locked.value || props.recording || !param.value?.automate)
function x(sec: number) {
  const snap = timeline.value?.snap
  if (!snap) return 0
  return (
    100 *
    (props.overlay
      ? snap.timeMap.mapSourceToLocal(sec) / snap.durationSec
      : (sec - view.value.left) / view.value.width)
  )
}
const outside = computed(() => {
  const r = props.model.block.value
  if (!r) return []
  const left = Math.min(100, Math.max(0, x(r.start))),
    right = Math.min(100, Math.max(0, x(r.end)))
  return [
    { left: '0', width: left + '%' },
    { left: right + '%', width: 100 - right + '%' }
  ]
})
const line = computed(() => {
  const p = display.value
  if (!p.length) return ''
  const y = (v: number) => 100 * (1 - v)
  return [
    '0,' + y(p[0][1]),
    ...p.map(([sec, v]) => x(sec) + ',' + y(v)),
    '100,' + y(p[p.length - 1][1])
  ].join(' ')
})
const { selection, pointClipboard } = props.model
const brush = ref<{ from: number; to: number }>()
const band = computed(() => {
  const picked = selection.value
  const from = brush.value?.from ?? (picked && display.value[picked.first]?.[0])
  const to = brush.value?.to ?? (picked && display.value[picked.last]?.[0])
  if (from === undefined || to === undefined) return
  const a = x(from),
    b = x(to)
  const left = Math.max(0, Math.min(a, b)),
    right = Math.min(100, Math.max(a, b))
  if (right <= left) return
  return { left: left + '%', width: right - left + '%' }
})
const duration = () => Math.min(86400, timeline.value?.snap.sourceDurationSec ?? 0)
const steps = () => param.value?.steps ?? 0
function selected(i: number) {
  const r = selection.value
  return !!r && i >= r.first && i <= r.last
}
function time(e: MouseEvent) {
  const box = el.value!.getBoundingClientRect()
  const snap = timeline.value!.snap
  const fraction = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width))
  return Math.min(
    duration(),
    props.overlay
      ? snap.timeMap.mapLocalToSource(fraction * snap.durationSec)
      : view.value.left + fraction * view.value.width
  )
}
type Drag = {
  id: number
  x: number
  y: number
  at: number
  group?: VstSelection
  originals: VstPoint[]
  previous?: VstSelection
}
let drag: Drag | undefined
function cancel() {
  if (drag) {
    draft.value = undefined
    selection.value = drag.previous
  }
  drag = undefined
  brush.value = undefined
}
const hover = ref<{ time: string; pct: string } | null>(null)
function showPointReadout(pt: VstPoint | undefined) {
  if (props.overlay || !pt || !timeline.value) return
  const line = timeline.value
  const sec = line.start + line.snap.timeMap.mapSourceToLocal(pt[0])
  hover.value = { time: formatTransitionTime(sec), pct: `${(pt[1] * 100).toFixed(1)}%` }
}
function updateHover(e: PointerEvent) {
  if (props.overlay || !el.value || !timeline.value) return
  const box = el.value.getBoundingClientRect()
  if (!(box.width > 0) || !(box.height > 0)) return
  const at = time(e)
  const v = vstStep(Math.max(0, Math.min(1, (box.bottom - e.clientY) / box.height)), steps())
  const line = timeline.value
  const sec = line.start + line.snap.timeMap.mapSourceToLocal(at)
  hover.value = { time: formatTransitionTime(sec), pct: `${(v * 100).toFixed(1)}%` }
}
function wheelPoint(i: number, e: WheelEvent) {
  if (disabled.value || drag || !e.deltaY) return
  if (!selected(i)) selection.value = { first: i, last: i }
  if (!selection.value) return
  const dy = (e.deltaY < 0 ? 1 : -1) * (steps() ? 1 / steps() : e.shiftKey ? 0.01 : 0.05)
  const result = moveVstPoints(points.value, selection.value, 0, dy, duration(), steps())
  void setCurve(result.points, result.selection)
}
watch([() => param.value?.id, () => props.model.slot.value?.id, disabled, points], () => {
  cancel()
  if (props.recording || (selection.value && selection.value.last >= points.value.length))
    selection.value = undefined
})
onBeforeUnmount(cancel)
function begin(e: PointerEvent, index?: number) {
  const root = el.value
  if (!e.isPrimary || e.button !== 0 || disabled.value || !root || !timeline.value || drag) return
  const at = time(e)
  const previous = selection.value
  const list = points.value
  root.focus({ preventScroll: true })
  root.setPointerCapture(e.pointerId)
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, at, originals: list, previous }
  if (e.shiftKey) {
    const pos = index === undefined ? at : list[index][0]
    const from = index !== undefined && previous ? list[previous.first][0] : pos
    brush.value = { from, to: pos }
    selection.value = selectVstPoints(list, from, pos)
  } else if (index !== undefined) {
    drag.group = selected(index) ? previous : { first: index, last: index }
    selection.value = drag.group
  } else {
    selection.value = undefined
    move(e)
  }
}
function move(e: PointerEvent) {
  updateHover(e)
  const root = el.value
  if (!drag || drag.id !== e.pointerId || !root || !timeline.value) return
  const at = time(e)
  const box = root.getBoundingClientRect()
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y
  if (brush.value) {
    if (e.type === 'pointerup' && Math.abs(dx) < 2) return
    brush.value.to = at
    selection.value = selectVstPoints(drag.originals, brush.value.from, at)
  } else if (drag.group) {
    if (Math.hypot(dx, dy) < 2) {
      selection.value = drag.group
      draft.value = undefined
      return
    }
    const result = moveVstPoints(
      drag.originals,
      drag.group,
      Math.abs(dx) < 2 ? 0 : at - drag.at,
      -dy / box.height,
      duration(),
      steps()
    )
    draft.value = result.points
    selection.value = result.selection
  } else {
    const next = vstWrite(
      drag.originals,
      at,
      vstStep((box.bottom - e.clientY) / box.height, steps())
    )
    if (next === drag.originals) return
    draft.value = next
    const i = next.findIndex(([sec]) => Math.abs(sec - at) < 0.00001)
    if (i >= 0) selection.value = { first: i, last: i }
  }
}
function end(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId) return
  move(e)
  const edit = draft.value
  if (!drag.group && !brush.value && !edit) props.model.tooManyPoints()
  drag = undefined
  brush.value = undefined
  draft.value = undefined
  if (edit) void setCurve(edit, selection.value)
}
function pointMenu(e: MouseEvent, i: number) {
  if (selected(i) && selection.value?.first !== selection.value?.last) void menu(e)
  else remove(i)
}
function remove(i?: number) {
  if (disabled.value) return
  if (i !== undefined && !selected(i)) selection.value = { first: i, last: i }
  if (!selection.value) return
  void setCurve(points.value.filter((_, j) => !selected(j)))
  selection.value = undefined
}
function copy() {
  const range = selection.value
  if (range) pointClipboard.write(points.value.slice(range.first, range.last + 1))
}
async function paste(at: number) {
  const fragment = pointClipboard.read()
  if (!fragment) return
  const range = props.model.block.value ?? { start: 0, end: duration() }
  const result = pasteVstPoints(points.value, fragment, at, range, steps())
  if (!result) return props.model.tooManyPoints()
  const { first, last } = result.selection
  const start = result.points[first][0],
    end = result.points[last][0]
  if (await setCurve(result.points, result.selection)) {
    const { left, width } = view.value
    if (start < left || end > left + width) {
      // Keep the original gesture in sight when pasting just beyond the view.
      const a = Math.min(start, left),
        b = Math.max(end, left + width)
      if (b - a <= width * 2) props.model.focusRange(a, b)
      else props.model.focusRange(start, end)
    }
  }
}
function key(e: KeyboardEvent, i?: number) {
  if (e.key === 'Escape') {
    e.preventDefault()
    if (drag) cancel()
    else selection.value = undefined
    return
  }
  if (disabled.value || drag || e.isComposing || props.model.historyKey(e)) return
  if (i !== undefined && !selected(i)) selection.value = { first: i, last: i }
  if (e.ctrlKey || e.metaKey) {
    if (!['KeyA', 'KeyC', 'KeyV', 'KeyX'].includes(e.code)) return
    e.preventDefault()
    if (e.repeat) return
    if (e.code === 'KeyA') selection.value = { first: 0, last: points.value.length - 1 }
    else if (e.code === 'KeyV') void paste(cursor.value)
    else {
      copy()
      if (e.code === 'KeyX') remove()
    }
    return
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault()
    if (!e.repeat) remove()
    return
  }
  if (
    (e.key === 'Home' ||
      (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.code === 'KeyR')) &&
    selection.value &&
    param.value
  ) {
    e.preventDefault()
    const target = vstStep(param.value.default, steps())
    const next: VstPoint[] = points.value.map(([sec, val], idx) => [
      sec,
      selected(idx) ? target : val
    ])
    showPointReadout(next[selection.value.first])
    void setCurve(next, selection.value)
    return
  }
  if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.shiftKey &&
    e.code === 'KeyM' &&
    selection.value &&
    param.value
  ) {
    e.preventDefault()
    const target = vstStep(0, steps())
    const next: VstPoint[] = points.value.map(([sec, val], idx) => [
      sec,
      selected(idx) ? target : val
    ])
    showPointReadout(next[selection.value.first])
    void setCurve(next, selection.value)
    return
  }
  if (e.key === 'End' && selection.value && param.value) {
    e.preventDefault()
    const target = vstStep(1, steps())
    const next: VstPoint[] = points.value.map(([sec, val], idx) => [
      sec,
      selected(idx) ? target : val
    ])
    showPointReadout(next[selection.value.first])
    void setCurve(next, selection.value)
    return
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    if (
      points.value.length > 0 &&
      (e.code === 'BracketLeft' || e.code === 'BracketRight' || e.key === '[' || e.key === ']')
    ) {
      e.preventDefault()
      const forward = e.code === 'BracketRight' || e.key === ']'
      const anchorIdx =
        i ??
        (forward ? (selection.value?.last ?? -1) : (selection.value?.first ?? points.value.length))
      const nextIdx = Math.max(0, Math.min(points.value.length - 1, anchorIdx + (forward ? 1 : -1)))
      if (e.shiftKey && selection.value) {
        selection.value = {
          first: Math.min(selection.value.first, nextIdx),
          last: Math.max(selection.value.last, nextIdx)
        }
      } else {
        selection.value = { first: nextIdx, last: nextIdx }
      }
      const ptSec = points.value[nextIdx][0]
      if (
        !props.overlay &&
        (ptSec < view.value.left || ptSec > view.value.left + view.value.width)
      ) {
        frame(Math.max(0, ptSec - view.value.width / 2), view.value.width)
      }
      requestAnimationFrame(() => {
        el.value
          ?.querySelector<HTMLButtonElement>(`[data-vst-point="${nextIdx}"]`)
          ?.focus({ preventScroll: true })
      })
      return
    }
    if (!props.overlay) {
      if (e.key === '0') {
        e.preventDefault()
        frame(0, Math.max(0.25, duration()))
        return
      }
      if (e.key === '+' || e.key === '=' || e.key === '-') {
        e.preventDefault()
        const { left, width } = view.value
        const factor = e.key === '-' ? 1.5 : 1 / 1.5
        const nextWidth = Math.max(0.25, width * factor)
        const center = Math.max(left, Math.min(left + width, cursor.value))
        const ratio = width > 0 ? (center - left) / width : 0.5
        frame(left + ratio * (width - nextWidth), nextWidth)
        return
      }
    }
  }
  if (
    !selection.value ||
    (!e.key.startsWith('Arrow') && e.key !== 'PageUp' && e.key !== 'PageDown')
  )
    return
  e.preventDefault()
  const isPage = e.key === 'PageUp' || e.key === 'PageDown'
  const dx =
    (e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0) * (e.shiftKey ? 0.01 : 0.1)
  const dy = isPage
    ? (e.key === 'PageUp' ? 1 : -1) *
      (steps() ? Math.max(1, Math.round(steps() / 10)) / steps() : 0.1)
    : (e.key === 'ArrowDown' ? -1 : e.key === 'ArrowUp' ? 1 : 0) *
      (steps() ? 1 / steps() : e.shiftKey ? 0.001 : 0.01)
  const result = moveVstPoints(points.value, selection.value, dx, dy, duration(), steps())
  showPointReadout(result.points[result.selection.first])
  void setCurve(result.points, result.selection)
}
async function menu(e: MouseEvent) {
  if (disabled.value || drag || !el.value || !timeline.value) return
  const at = time(e),
    before = points.value
  const action = await openContextMenu({
    clickEvent: e,
    fitContent: true,
    menuArr: [
      [{ menuName: 'mixtape.studio.vstSelectPoints' }],
      ...(selection.value
        ? [
            [
              { menuName: 'mixtape.studio.vstCopyPoints' as const },
              { menuName: 'mixtape.studio.vstCutPoints' as const }
            ]
          ]
        : []),
      ...(pointClipboard.read() ? [[{ menuName: 'mixtape.studio.vstPastePoints' as const }]] : []),
      ...(selection.value ? [[{ menuName: 'mixtape.studio.vstDeletePoints' as const }]] : [])
    ]
  })
  if (action === 'cancel' || !el.value || disabled.value || points.value !== before) return
  el.value.focus({ preventScroll: true })
  switch (action.menuName) {
    case 'mixtape.studio.vstSelectPoints':
      selection.value = { first: 0, last: points.value.length - 1 }
      break
    case 'mixtape.studio.vstCopyPoints':
      copy()
      break
    case 'mixtape.studio.vstCutPoints':
      copy()
      remove()
      break
    case 'mixtape.studio.vstPastePoints':
      void paste(at)
      break
    case 'mixtape.studio.vstDeletePoints':
      remove()
      break
  }
}
function hint(sec: number, v: number) {
  const line = timeline.value
  const time = line ? line.start + line.snap.timeMap.mapSourceToLocal(sec) : sec
  return param.value?.name + ' · ' + formatTransitionTime(time) + ' · ' + (v * 100).toFixed(1) + '%'
}
</script>
<template>
  <div
    ref="el"
    class="vst-graph"
    :class="{ overlay, disabled }"
    :tabindex="disabled ? -1 : 0"
    :aria-label="t('mixtape.studio.vstCurveHint')"
    @pointerdown.stop.prevent="begin($event)"
    @wheel="scroll"
    @pointermove.stop="move"
    @pointerleave="hover = null"
    @pointerup.stop="end"
    @pointercancel="cancel"
    @lostpointercapture="cancel"
    @contextmenu.prevent.stop="menu"
    @mousedown.stop
    @click.stop
    @keydown.stop="key($event)"
  >
    <div v-if="band" class="brush" :style="band" />
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path v-if="!overlay" d="M0 25H100M0 50H100M0 75H100M25 0V100M50 0V100M75 0V100" />
      <polyline class="curve" :points="line" />
      <polyline class="hit" :points="line" @pointerdown.stop.prevent="begin($event)" />
    </svg>
    <span
      v-if="!overlay && x(cursor) >= 0 && x(cursor) <= 100"
      :style="{ left: x(cursor) + '%' }"
    />
    <div v-for="(style, n) in outside" :key="n" class="inactive" :style="style" />
    <template v-if="recording">
      <i v-for="{ i, style } in handles" :key="i" :style="style" />
    </template>
    <BubbleBoxTrigger
      v-for="{ sec, v, i, style } in recording ? [] : handles"
      :key="i"
      tag="button"
      type="button"
      :data-vst-point="i"
      :aria-pressed="selected(i)"
      :aria-label="hint(sec, v)"
      :aria-disabled="disabled"
      :tabindex="disabled ? -1 : 0"
      :title="hint(sec, v) + ' · ' + t('mixtape.studio.vstCurveHint')"
      :style="style"
      @pointerdown.prevent.stop="begin($event, i)"
      @wheel.stop.prevent="wheelPoint(i, $event)"
      @dblclick.stop="remove(i)"
      @contextmenu.prevent.stop="pointMenu($event, i)"
      @keydown.stop="key($event, i)"
    />
    <output v-if="!overlay && hover" class="vst-readout">{{ hover.time }} · {{ hover.pct }}</output>
  </div>
</template>
<style scoped>
.vst-graph {
  position: relative;
  min-height: 42px;
  background: var(--waveform-bg);
  outline: 1px solid var(--border);
  cursor: crosshair;
  touch-action: none;
  margin: 5px;
  color: var(--studio-sample);
}
.vst-graph:not(.overlay) svg {
  overflow: hidden;
}
.vst-graph.overlay {
  min-height: 0;
  position: absolute;
  inset: 0;
  pointer-events: none;
  outline: none;
  background: transparent;
  margin: 0;
}
svg {
  height: 100%;
  width: 100%;
  overflow: visible;
  position: absolute;
  inset: 0;
}
path,
polyline {
  fill: none;
  vector-effect: non-scaling-stroke;
  stroke: var(--border);
}
.curve {
  stroke: currentColor;
  stroke-width: 1.6;
}
.hit {
  stroke: transparent;
  stroke-width: 12;
  pointer-events: stroke;
}
i,
button {
  position: absolute;
  pointer-events: auto;
  width: 8px;
  height: 8px;
  background: currentColor;
  color: inherit;
  border: 1px solid var(--waveform-bg);
  padding: 0;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  cursor: grab;
}
i {
  pointer-events: none;
}
.brush {
  pointer-events: none;
  position: absolute;
  inset-block: 0;
  background: color-mix(in srgb, var(--studio-transition) 15%, transparent);
  border-inline: 1px solid var(--studio-transition);
  box-sizing: border-box;
}
button[aria-pressed='true'] {
  color: var(--studio-transition);
  box-shadow: 0 0 0 1px var(--waveform-bg);
  z-index: 1;
}
.vst-graph:focus-visible {
  outline: 1px solid var(--studio-sample);
}
button:hover,
button:focus-visible {
  outline: 1px solid var(--text);
  z-index: 1;
}
span {
  position: absolute;
  inset-block: 0;
  width: 1px;
  background: var(--studio-transition);
  pointer-events: none;
}
.inactive {
  position: absolute;
  inset-block: 0;
  background: color-mix(in srgb, var(--waveform-bg) 58%, transparent);
  pointer-events: none;
}
.overlay .inactive {
  opacity: 0.42;
}
.disabled button,
.disabled .hit {
  pointer-events: none;
}
.vst-readout {
  position: absolute;
  top: 2px;
  right: 4px;
  z-index: 3;
  padding: 0 4px;
  border-radius: 2px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 9px;
  line-height: 13px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  white-space: nowrap;
}
</style>
