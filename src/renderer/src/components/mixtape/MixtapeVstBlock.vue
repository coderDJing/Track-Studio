<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { useI18n } from 'vue-i18n'
import type { useStudioVst } from '../../composables/mixtape/useStudioVst'
import { editVstRange, warpVstLanes, type VstEdge } from '../../composables/mixtape/studioVstBlock'
import openContextMenu from '../rightClickMenu'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const {
  model: v,
  overlay,
  disabled
} = defineProps<{ model: ReturnType<typeof useStudioVst>; overlay?: boolean; disabled?: boolean }>()
const { t } = useI18n()
const bar = ref<HTMLElement>()
const { block, blockDraft, timeline, slot, view, nameRequest } = v
const edges = ['start', 'move', 'end'] as const
const label = computed(() => {
  const r = block.value
  const line = timeline.value
  if (!r || !line) return ''
  const stamp = (s: number) => (line.start + line.snap.timeMap.mapSourceToLocal(s)).toFixed(2)
  return stamp(r.start) + ' – ' + stamp(r.end) + ' s'
})
const position = computed(() => {
  const snap = timeline.value?.snap,
    range = block.value
  if (!snap || !range) return
  const x = (s: number) =>
    overlay
      ? snap.timeMap.mapSourceToLocal(s) / snap.durationSec
      : (s - view.value.left) / view.value.width
  const left = Math.max(0, x(range.start)),
    right = Math.min(1, x(range.end))
  if (right <= left) return
  return { left: 'min(' + 100 * left + '%, 100% - 28px)', width: 100 * (right - left) + '%' }
})
let drag: { id: number; edge: VstEdge; origin: number; slotId: string } | undefined
const nudgeFlash = ref(false)
let flashTimer: ReturnType<typeof setTimeout> | undefined
function flashReadout() {
  nudgeFlash.value = true
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => {
    nudgeFlash.value = false
  }, 850)
}
function time(e: PointerEvent) {
  const snap = timeline.value!.snap
  const box = bar.value!.getBoundingClientRect()
  const x = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width))
  return overlay
    ? snap.timeMap.mapLocalToSource(x * snap.durationSec)
    : view.value.left + view.value.width * x
}
function cancel() {
  if (drag) blockDraft.value = undefined
  drag = undefined
}
watch([slot, () => v.locked.value, () => disabled], cancel, { flush: 'sync' })
onBeforeUnmount(() => {
  clearTimeout(flashTimer)
  cancel()
})
function begin(e: PointerEvent, edge: VstEdge) {
  if (
    !slot.value?.range ||
    !bar.value ||
    !timeline.value ||
    disabled ||
    v.locked.value ||
    !e.isPrimary ||
    e.button !== 0
  )
    return
  const target = e.currentTarget as HTMLElement
  target.focus({ preventScroll: true })
  target.setPointerCapture(e.pointerId)
  drag = { id: e.pointerId, edge, origin: time(e), slotId: slot.value.id }
}
function change(edge: VstEdge, delta: number) {
  const before = slot.value?.range
  const length = Math.min(timeline.value?.snap.sourceDurationSec ?? 0, 86400)
  if (!slot.value || !before || !length || !delta) return
  const range = editVstRange(before, edge, delta, length)
  if (range.end <= range.start || (range.start === before.start && range.end === before.end)) return
  return { range, lanes: warpVstLanes(slot.value.lanes, before, range, length) }
}
function move(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId || !timeline.value || !bar.value) return
  blockDraft.value = change(drag.edge, time(e) - drag.origin)
}
function commit(e: PointerEvent) {
  if (!drag || drag.id !== e.pointerId || drag.slotId !== slot.value?.id) return
  move(e)
  const edit = blockDraft.value
  cancel()
  if (edit) void v.change(edit)
}
function canEdit() {
  return !disabled && !drag && !v.locked.value && !!slot.value?.range
}
async function menu(event: MouseEvent) {
  if (!canEdit()) return
  const id = slot.value?.id
  const action = await openContextMenu({
    clickEvent: event,
    fitContent: true,
    menuArr: [
      [{ menuName: 'mixtape.studio.vstSaveAs' }],
      [
        { menuName: 'mixtape.studio.fxFill' },
        { menuName: slot.value?.bypass ? 'mixtape.studio.vstEnable' : 'mixtape.studio.vstBypass' }
      ],
      [{ menuName: 'mixtape.studio.vstRemove' }]
    ]
  })
  if (action === 'cancel' || !bar.value || slot.value?.id !== id || !canEdit()) return
  switch (action.menuName) {
    case 'mixtape.studio.vstSaveAs':
      nameRequest.value++
      break
    case 'mixtape.studio.fxFill':
      void v.change({ range: undefined })
      break
    case 'mixtape.studio.vstRemove':
      v.remove()
      break
    default:
      void v.change({ bypass: !slot.value?.bypass })
  }
}
function key(e: KeyboardEvent, edge: VstEdge) {
  if (canEdit() && v.historyKey(e)) return
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault()
    if (!e.repeat && canEdit() && !e.ctrlKey && !e.metaKey && !e.altKey) v.remove()
    return
  }
  if (e.code === 'KeyB' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    if (!canEdit()) return
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) void v.change({ bypass: !slot.value?.bypass })
    return
  }
  if (e.key === 'Home' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    if (!canEdit()) return
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) void v.change({ range: undefined })
    return
  }
  if (
    (e.code === 'KeyZ' || e.code === 'KeyF') &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.shiftKey
  ) {
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) focus()
    return
  }
  if (e.code === 'KeyS' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    if (!canEdit()) return
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) nameRequest.value++
    return
  }
  if (
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.shiftKey &&
    (e.code === 'BracketLeft' || e.code === 'BracketRight' || e.key === '[' || e.key === ']')
  ) {
    const idx = edges.indexOf(edge)
    const dir = e.code === 'BracketRight' || e.key === ']' ? 1 : -1
    const nextEdge = edges[(idx + dir + edges.length) % edges.length]
    const btn = bar.value?.querySelector<HTMLButtonElement>(`[data-vst-edge="${nextEdge}"]`)
    if (btn) {
      e.preventDefault()
      e.stopPropagation()
      btn.focus({ preventScroll: true })
    }
    return
  }
  if (e.key === 'Escape') return cancel()
  if (
    !['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(e.key) ||
    disabled ||
    drag ||
    v.locked.value
  )
    return
  e.preventDefault()
  const sign = e.key === 'ArrowLeft' || e.key === 'PageDown' ? -1 : 1
  const step = e.key === 'PageUp' || e.key === 'PageDown' ? 0.5 : e.shiftKey ? 0.01 : 0.1
  const edit = change(edge, sign * step)
  if (edit) {
    flashReadout()
    void v.change(edit)
  }
}
function handleEdgeWheel(e: WheelEvent, edge: VstEdge) {
  if (disabled || drag || v.locked.value || !e.deltaY) return
  const edit = change(edge, (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.01 : 0.1))
  if (edit) {
    flashReadout()
    void v.change(edit)
  }
}
function focus() {
  const r = block.value
  if (r) v.focusRange(r.start, r.end)
}
</script>
<template>
  <div
    ref="bar"
    class="vst-strip"
    :class="{ overlay }"
    @mousedown.stop
    @click.stop
    @contextmenu.prevent.stop="menu"
  >
    <div
      v-if="position"
      class="span"
      :class="{ bypassed: slot?.bypass, dragging: blockDraft }"
      :style="position"
    >
      <BubbleBoxTrigger
        v-for="edge in edges"
        :key="edge"
        tag="button"
        type="button"
        :data-vst-edge="edge"
        :class="edge"
        :aria-disabled="disabled || v.locked.value"
        :title="label + ' · ' + t('mixtape.studio.vstBlockDrag')"
        :aria-label="t('mixtape.studio.vstEdge_' + edge) + ' · ' + label"
        @pointerdown.stop.prevent="begin($event, edge)"
        @pointermove.stop="move"
        @pointerup.stop="commit"
        @lostpointercapture="cancel"
        @pointercancel="cancel"
        @keydown.stop="key($event, edge)"
        @wheel.prevent.stop="handleEdgeWheel($event, edge)"
        @dblclick.stop="focus"
      >
        <template v-if="edge === 'move'">{{ label }} · {{ slot?.name }}</template>
      </BubbleBoxTrigger>
    </div>
    <output
      v-if="(blockDraft || nudgeFlash) && position"
      class="vst-drag-readout"
      :style="{ left: position.left }"
    >
      {{ label }}
    </output>
  </div>
</template>
<style scoped>
.vst-strip {
  position: relative;
  height: 15px;
  flex: none;
  margin: 0 5px -3px;
  pointer-events: none;
}
.overlay {
  position: absolute;
  inset: -20px 0 auto;
  margin: 0;
}
.span {
  position: absolute;
  min-width: 28px;
  display: flex;
  container-type: inline-size;
  height: 100%;
  pointer-events: auto;
  color: var(--studio-sample);
  background: color-mix(in srgb, currentColor 18%, var(--bg-elev));
  border: 1px solid currentColor;
  box-sizing: border-box;
  border-radius: 3px;
  overflow: hidden;
}
.bypassed {
  color: var(--text-secondary);
}
.dragging {
  color: var(--studio-transition);
}
.vst-drag-readout {
  position: absolute;
  bottom: calc(100% + 2px);
  z-index: 6;
  padding: 0 4px;
  border-radius: 2px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 9px;
  line-height: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  pointer-events: none;
}
button {
  touch-action: none;
  cursor: ew-resize;
  min-width: 0;
  border: none;
  padding: 0;
  width: 8px;
  color: inherit;
  background: transparent;
  font: inherit;
  line-height: 12px;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
button.move {
  cursor: grab;
  flex: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow: hidden;
}
@container (max-width:85px) {
  button.move {
    color: transparent;
  }
  button.move::before {
    content: '';
    display: block;
    height: 2px;
    margin: 5px auto;
    width: min(65%, 16px);
    background: var(--studio-sample);
  }
}
.move:active {
  cursor: grabbing;
}
.start::after,
.end::after {
  content: '';
  display: block;
  width: 3px;
  height: 9px;
  margin: auto;
  background: currentColor;
  border-radius: 1px;
}
button:hover,
button:focus-visible {
  background: color-mix(in srgb, currentColor 24%, transparent);
}
button[aria-disabled='true'] {
  cursor: default;
}
</style>
