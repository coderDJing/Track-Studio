<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatTransitionTime } from '@shared/playerTime'
import type { TimelineTrackLayout } from '../../composables/mixtape/types'
import type { VisibleSplit } from '../../composables/mixtape/studioTrackSplits'
import type { useStudioTrackSplits } from '../../composables/mixtape/useStudioTrackSplits'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  item: TimelineTrackLayout
  splits: ReturnType<typeof useStudioTrackSplits>
  interactive: boolean
}>()
const { t } = useI18n()
const stage = ref<HTMLElement>()
const clock = computed(() => props.splits.clock(props.item))
const visible = computed(() => clock.value.display(props.item.track.studioSplitPoints))
const drag = shallowRef<{
  pointer: number
  x: number
  start: VisibleSplit
  position?: VisibleSplit
}>()
const nudgeFlash = shallowRef<{ key: string; sec: number }>()
let flashTimer: ReturnType<typeof setTimeout> | undefined
function showNudgeFlash(split: VisibleSplit) {
  clearTimeout(flashTimer)
  nudgeFlash.value = { key: `${split.point.pass}:${split.point.sourceSec}`, sec: split.sec }
  flashTimer = setTimeout(() => {
    nudgeFlash.value = undefined
  }, 900)
}
onBeforeUnmount(() => clearTimeout(flashTimer))
const label = (time: number) =>
  t('mixtape.studio.splitTime', { time: formatTransitionTime(props.item.startSec + time) })
function begin(event: PointerEvent, point: VisibleSplit) {
  if (event.button !== 0 || !event.isPrimary || props.splits.disabled.value) return
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
  drag.value = { pointer: event.pointerId, x: event.clientX, start: point }
}
function move(event: PointerEvent) {
  const state = drag.value
  if (state?.pointer !== event.pointerId || !stage.value) return
  if (!state.position && Math.abs(event.clientX - state.x) < 4) return
  const width = stage.value.getBoundingClientRect().width
  if (!width) return
  const position = clock.value.snap(
    state.start.sec + ((event.clientX - state.x) * clock.value.duration) / width,
    event.altKey
  )
  if (
    !position ||
    visible.value.some((p) => p !== state.start && Math.abs(p.sec - position.sec) < 0.001)
  )
    return
  drag.value = { ...state, position }
}
function finish(event: PointerEvent) {
  const state = drag.value
  if (state?.pointer !== event.pointerId) return
  drag.value = undefined
  if (state.position) {
    if (state.position.sec !== state.start.sec)
      void props.splits.edit(props.item, state.start.point, state.position.point)
  } else if (Math.abs(event.clientX - state.x) < 4)
    props.splits.choose(props.item, visible.value, state.start.sec, event.shiftKey)
}
function nudgeSplitPoint(point: VisibleSplit, dir: -1 | 1, fine: boolean, beats = 1) {
  if (props.splits.disabled.value) return
  const beatSec = 60 / Math.max(20, Number(props.item.track.bpm) || 120)
  const delta = fine ? 0.05 : beatSec * beats
  const position = clock.value.snap(point.sec + dir * delta, fine)
  if (
    position &&
    Math.abs(position.sec - point.sec) > 0.0005 &&
    !visible.value.some((p) => p !== point && Math.abs(p.sec - position.sec) < 0.001)
  ) {
    showNudgeFlash(position)
    void props.splits.edit(props.item, point.point, position.point)
  }
}
function handleSplitWheel(event: WheelEvent, point: VisibleSplit) {
  if (drag.value) return
  nudgeSplitPoint(point, event.deltaY < 0 ? 1 : -1, event.shiftKey)
}
function key(event: KeyboardEvent, point: VisibleSplit) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    const idx = visible.value.indexOf(point)
    const handles = stage.value?.querySelectorAll<HTMLButtonElement>('.split-handle')
    const target = handles?.[idx + (event.code === 'BracketRight' || event.key === ']' ? 1 : -1)]
    if (target) {
      event.preventDefault()
      target.focus({ preventScroll: true })
    }
    return
  }
  if (event.key === 'Home' || event.key === 'End') {
    const handles = stage.value?.querySelectorAll<HTMLButtonElement>('.split-handle')
    const target = handles?.[event.key === 'Home' ? 0 : handles.length - 1]
    if (target) {
      event.preventDefault()
      target.focus({ preventScroll: true })
    }
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    if (!event.repeat) void props.splits.edit(props.item, point.point)
  } else if (
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight' ||
    event.key === 'PageUp' ||
    event.key === 'PageDown'
  ) {
    event.preventDefault()
    if (event.repeat) return
    const dir = event.key === 'ArrowRight' || event.key === 'PageUp' ? 1 : -1
    const coarse = event.key === 'PageUp' || event.key === 'PageDown'
    nudgeSplitPoint(point, dir, !coarse && event.shiftKey, coarse ? 4 : 1)
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    props.splits.choose(props.item, visible.value, point.sec, event.shiftKey)
  } else if (event.key === 'Escape') drag.value = undefined
}
watch([visible, () => props.interactive], () => {
  drag.value = undefined
})
</script>

<template>
  <div ref="stage" class="track-splits">
    <div
      v-for="mark in visible"
      :key="mark.point.pass + ':' + mark.point.sourceSec"
      class="track-cut"
      :data-split-sec="mark.sec"
      :style="{
        left:
          (100 * ((drag?.start === mark && drag.position?.sec) || mark.sec)) / clock.duration + '%'
      }"
    >
      <BubbleBoxTrigger
        v-if="interactive"
        tag="button"
        type="button"
        wrapper-tag="span"
        class="split-handle"
        :title="label(mark.sec) + ' · ' + t('mixtape.studio.splitHint')"
        :aria-label="label(mark.sec)"
        :disabled="splits.disabled.value"
        @pointerdown.prevent.stop="begin($event, mark)"
        @wheel.prevent.stop="handleSplitWheel($event, mark)"
        @pointermove.stop="move"
        @pointerup.stop="finish"
        @pointercancel.stop="drag = undefined"
        @lostpointercapture="drag = undefined"
        @mousedown.stop
        @click.stop
        @dblclick.stop="!splits.disabled.value && splits.edit(item, mark.point)"
        @contextmenu.stop.prevent="splits.edit(item, mark.point)"
        @keydown.stop="key($event, mark)"
      >
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M1 1H11V6L6 11 1 6Z" fill="currentColor" />
          <path d="M6 2V8" stroke="var(--bg)" stroke-width="1.5" />
        </svg>
      </BubbleBoxTrigger>
      <output
        v-if="
          (drag?.start === mark && drag.position) ||
          nudgeFlash?.key === mark.point.pass + ':' + mark.point.sourceSec
        "
        :class="{
          'is-flip-left':
            clock.duration > 0 &&
            (drag?.start === mark && drag.position ? drag.position.sec : mark.sec) /
              clock.duration >
              0.82
        }"
        >{{
          formatTransitionTime(
            item.startSec + (drag?.start === mark && drag.position ? drag.position.sec : mark.sec)
          )
        }}</output
      >
    </div>
  </div>
</template>
<style scoped lang="scss">
.track-splits {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 11;
}
.track-cut {
  position: absolute;
  top: min(19px, 30%);
  bottom: 0;
  width: 1px;
  background: var(--studio-amber);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--bg) 62%, transparent);
}
.track-splits:has(+ .sample-selection .sample-selection__actions:not(.beside)) .track-cut {
  top: 32px;
}
.track-cut:deep(> span) {
  position: absolute;
  top: 0;
  left: -6px;
  pointer-events: auto;
}
.split-handle {
  display: grid;
  place-items: center;
  cursor: ew-resize;
  touch-action: none;
  color: var(--studio-amber);
  width: 13px;
  height: 13px;
  padding: 0;
  border: 0;
  background: var(--bg-elev);
  border-radius: 0 0 3px 3px;
}
.split-handle:focus-visible,
.split-handle:hover {
  color: var(--text);
  outline: 1px solid var(--studio-amber);
}
output {
  position: absolute;
  top: 16px;
  left: 5px;
  white-space: nowrap;
  color: var(--text);
  background: var(--bg-elev);
  border: 1px solid var(--studio-amber);
  padding: 2px 4px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
output.is-flip-left {
  left: auto;
  right: 5px;
}
</style>
