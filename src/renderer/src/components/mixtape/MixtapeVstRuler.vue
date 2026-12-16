<script setup lang="ts">
import { computed, ref } from 'vue'
import { formatTransitionTime } from '@shared/playerTime'
import { useI18n } from 'vue-i18n'
import type { useStudioVst } from '../../composables/mixtape/useStudioVst'
const { model, disabled } = defineProps<{
  model: ReturnType<typeof useStudioVst>
  disabled: boolean
}>()
const emit = defineEmits<{ seek: [sec: number] }>()
const { t } = useI18n()
const { cursor, view, timeline } = model
const drag = ref<{ id: number; time: number }>()
const position = computed(() => drag.value?.time ?? cursor.value)
const fraction = computed(() => (position.value - view.value.left) / view.value.width)
const at = (ratio: number) => view.value.left + view.value.width * ratio
const local = (time: number) => {
  const line = timeline.value
  return line ? line.start + line.snap.timeMap.mapSourceToLocal(time) : 0
}
const label = (time: number) => formatTransitionTime(local(time))
function start(e: PointerEvent) {
  if (disabled || e.button !== 0 || !e.isPrimary) return
  const el = e.currentTarget as HTMLElement
  el.focus({ preventScroll: true })
  el.setPointerCapture(e.pointerId)
  drag.value = { id: e.pointerId, time: cursor.value }
  move(e)
}
function move(e: PointerEvent) {
  if (!drag.value || e.pointerId !== drag.value.id) return
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  drag.value.time = at(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)))
}
function finish(e: PointerEvent) {
  if (!drag.value || e.pointerId !== drag.value.id) return
  move(e)
  if (!disabled) emit('seek', local(drag.value.time))
  drag.value = undefined
}
function key(e: KeyboardEvent) {
  if (e.key === 'Escape') drag.value = undefined
  if (disabled || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
  e.preventDefault()
  const delta = e.shiftKey ? 0.1 : 1
  const next =
    e.key === 'Home'
      ? at(0)
      : e.key === 'End'
        ? at(1)
        : cursor.value + (e.key === 'ArrowLeft' ? -delta : delta)
  emit('seek', local(Math.min(at(1), Math.max(at(0), next))))
}
function onWheel(e: WheelEvent) {
  if (disabled || drag.value || !e.deltaY) return
  const delta = (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.1 : 1)
  const next = Math.min(at(1), Math.max(at(0), cursor.value + delta))
  emit('seek', local(next))
}
</script>
<template>
  <div
    class="vst-ruler"
    data-vst-ruler
    role="slider"
    :tabindex="disabled ? -1 : 0"
    :aria-disabled="disabled"
    :aria-label="t('mixtape.studio.vstSeek')"
    :aria-valuemin="local(at(0))"
    :aria-valuemax="local(at(1))"
    :aria-valuenow="local(Math.min(at(1), Math.max(at(0), position)))"
    :aria-valuetext="label(position)"
    @pointerdown.stop.prevent="start"
    @pointermove.stop="move"
    @pointerup.stop="finish"
    @lostpointercapture="drag = undefined"
    @pointercancel="drag = undefined"
    @wheel.prevent.stop="onWheel"
    @keydown.stop="key"
  >
    <span v-for="i in 5" :key="i" :style="{ left: (i - 1) * 25 + '%' }">{{
      label(at((i - 1) / 4))
    }}</span>
    <i v-if="fraction >= 0 && fraction <= 1" :style="{ left: fraction * 100 + '%' }" />
    <b v-if="drag" :style="{ left: 'clamp(33px,' + fraction * 100 + '%,100% - 33px)' }">{{
      label(position)
    }}</b>
  </div>
</template>
<style scoped>
.vst-ruler {
  flex: none;
  position: relative;
  height: 15px;
  margin: 0 5px -4px;
  cursor: ew-resize;
  touch-action: none;
  color: var(--text-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  line-height: 12px;
  container-type: inline-size;
  background: linear-gradient(to right, var(--border) 1px, transparent 1px) left bottom / 5% 3px
    repeat-x;
}
.vst-ruler:focus-visible {
  outline: 1px solid var(--studio-transition);
}
.vst-ruler[aria-disabled='true'] {
  cursor: default;
}
span,
i,
b {
  position: absolute;
  pointer-events: none;
  transform: translateX(-50%);
}
span:first-child {
  transform: none;
}
span:nth-child(5) {
  transform: translateX(-100%);
}
i {
  bottom: 0;
  border: 4px solid transparent;
  border-top-color: var(--studio-transition);
  border-bottom: none;
}
b {
  color: var(--bg);
  background: var(--text);
  padding: 1px 4px;
  border-radius: 2px;
}
@container (max-width:345px) {
  span:nth-child(even) {
    display: none;
  }
}
@container fx (max-height:121px) {
  .vst-ruler {
    display: none;
  }
}
</style>
