<script setup lang="ts">
import { computed, inject, onBeforeUnmount, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatTransitionTime } from '@shared/playerTime'
import { GRID_BEAT_LINE_ZOOM } from '../../composables/mixtape/constants'
import { buildTrackRuntimeTempoSnapshot } from '../../composables/mixtape/trackRuntimeTempoSnapshot'
import type { MixtapeTrack } from '../../composables/mixtape/types'
import type { studioTrackPhrases } from '../../composables/mixtape/studioTrackPhrases'
import { sourceAnnotations } from '../../composables/mixtape/studioSourceSections'
import { changeStudioPhrase } from '../../composables/mixtape/studioPhraseChanges'
import { phraseOverridesKey } from '../../composables/mixtape/useStudioPhraseOverrides'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

type Phrase = ReturnType<typeof studioTrackPhrases>[number]
type Edge = { left: Phrase; right: Phrase }
const props = defineProps<{
  track: MixtapeTrack
  duration: number
  origin: number
  phrases: Phrase[]
}>()
const emit = defineEmits<{
  menu: [event: MouseEvent, phrase: Phrase]
  menuEdge: [phrase: Phrase]
}>()
const { t } = useI18n()
const { busy, save, outputRunning } = inject(phraseOverridesKey)!
const list = computed(
  () => props.track.studioPhrases ?? sourceAnnotations(props.track.studioSongStructure)
)
// A cut or loop seam can put two unrelated source positions side by side.
const edges = computed(() =>
  props.phrases.flatMap((right, i) => {
    const left = props.phrases[i - 1]
    return left &&
      left.passage === right.passage &&
      left.index + 1 === right.index &&
      left.end === right.start &&
      list.value[left.index].endSec === list.value[right.index].startSec
      ? [{ left, right }]
      : []
  })
)
function clock(edge: Edge) {
  const { timeMap } = buildTrackRuntimeTempoSnapshot({
    track: props.track,
    sourceDurationSec: props.duration
  })
  const min = edge.left.start + 0.001,
    max = edge.right.end - 0.001
  const beats = timeMap
    .buildVisibleGridLines(GRID_BEAT_LINE_ZOOM)
    .map((p) => p.sec)
    .filter((s) => s > min && s < max)
  return { min, max, beats, source: timeMap.mapLocalToSource }
}
function commit(edge: Edge, source: number) {
  const before = list.value[edge.right.index]
  if (Math.abs(before.startSec - source) < 0.0001) return
  const next = changeStudioPhrase(list.value, edge.right.index, {
    action: 'update',
    value: { ...before, startSec: source }
  })
  if (next) void save(props.track, next)
}
type Drag = {
  edge: Edge
  id: number
  clientX: number
  scale: number
  grid: ReturnType<typeof clock>
  at: number
}
const drag = shallowRef<Drag>()
const flashPreview = shallowRef<{ left: number; at: number }>()
let flashTimer: ReturnType<typeof setTimeout> | undefined
function showFlashPreview(edge: Edge, at: number) {
  const left =
    edge.right.left +
    ((at - edge.right.start) * edge.right.width) / (edge.right.end - edge.right.start)
  flashPreview.value = { left, at }
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => {
    flashPreview.value = undefined
  }, 850)
}
onBeforeUnmount(() => clearTimeout(flashTimer))
watch(edges, () => {
  drag.value = undefined
  flashPreview.value = undefined
})
watch(
  () => !!drag.value,
  (active, _, cleanup) => {
    if (!active) return
    const cancel = () => {
      drag.value = undefined
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancel)
    cleanup(() => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancel)
    })
  },
  { flush: 'sync' }
)
function begin(event: PointerEvent, edge: Edge) {
  if (event.button !== 0 || !event.isPrimary || busy.value || outputRunning.value || drag.value)
    return
  const el = event.currentTarget as HTMLElement
  const width = el.parentElement!.getBoundingClientRect().width
  if (!(width > 0)) return
  el.setPointerCapture(event.pointerId)
  el.focus({ preventScroll: true })
  drag.value = {
    edge,
    id: event.pointerId,
    clientX: event.clientX,
    scale: (edge.right.width * width) / (edge.right.end - edge.right.start),
    grid: clock(edge),
    at: edge.right.start
  }
}
function move(event: PointerEvent) {
  const d = drag.value
  if (!d || d.id !== event.pointerId) return
  const { edge, grid } = d
  const dx = event.clientX - d.clientX
  const guess = Math.max(grid.min, Math.min(grid.max, edge.right.start + dx / d.scale))
  const nearest =
    event.altKey || !grid.beats.length
      ? guess
      : grid.beats.reduce((best, s) => (Math.abs(s - guess) < Math.abs(best - guess) ? s : best))
  drag.value = { ...d, at: Math.abs(dx) < 2 ? edge.right.start : nearest }
}
function finish(event: PointerEvent) {
  if (drag.value?.id !== event.pointerId) return
  move(event)
  const { edge, grid, at } = drag.value
  drag.value = undefined
  if (at !== edge.right.start) commit(edge, grid.source(at))
}
function nudgeEdge(edge: Edge, sign: -1 | 1, shiftKey: boolean, altKey: boolean) {
  if (busy.value || outputRunning.value || drag.value) return
  const grid = clock(edge)
  const start = edge.right.start
  const count = shiftKey ? 4 : 1
  const candidates = (sign > 0 ? grid.beats : [...grid.beats].reverse()).filter(
    (s) => (s - start) * sign > 0.0001
  )
  const at = altKey
    ? start + sign * (shiftKey ? 0.05 : 0.01)
    : candidates[Math.min(candidates.length, count) - 1]
  if (at !== undefined && at > grid.min && at < grid.max) {
    showFlashPreview(edge, at)
    commit(edge, grid.source(at))
  }
}
function onKey(event: KeyboardEvent, edge: Edge) {
  if (event.ctrlKey || event.metaKey) return
  const navForward = event.code === 'BracketRight' || event.key === ']'
  const navBackward = event.code === 'BracketLeft' || event.key === '['
  if (
    !event.altKey &&
    !event.shiftKey &&
    (navForward || navBackward || event.key === 'Home' || event.key === 'End')
  ) {
    const container = (event.currentTarget as HTMLElement | null)?.closest('.phrase-edges')
    const sliders = container ? [...container.querySelectorAll<HTMLElement>('[role="slider"]')] : []
    const idx = sliders.indexOf(event.currentTarget as HTMLElement)
    const target =
      event.key === 'Home'
        ? sliders[0]
        : event.key === 'End'
          ? sliders.at(-1)
          : sliders[idx + (navForward ? 1 : -1)]
    if (target && target !== event.currentTarget) {
      event.preventDefault()
      event.stopPropagation()
      target.focus({ preventScroll: true })
    }
    return
  }
  if (
    !event.altKey &&
    !event.shiftKey &&
    (event.key === 'e' || event.key === 'E' || event.key === 'm' || event.key === 'M')
  ) {
    event.preventDefault()
    event.stopPropagation()
    emit('menuEdge', edge.right)
    return
  }
  if (!['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(event.key)) return
  event.preventDefault()
  event.stopPropagation()
  const sign = event.key === 'ArrowRight' || event.key === 'PageUp' ? 1 : -1
  const coarse = event.shiftKey || event.key === 'PageUp' || event.key === 'PageDown'
  nudgeEdge(edge, sign, coarse, event.altKey)
}
function onWheel(event: WheelEvent, edge: Edge) {
  nudgeEdge(edge, event.deltaY < 0 ? 1 : -1, event.shiftKey, event.altKey)
}
const position = computed(() => {
  const d = drag.value
  return d
    ? d.edge.right.left +
        ((d.at - d.edge.right.start) * d.edge.right.width) / (d.edge.right.end - d.edge.right.start)
    : 0
})
</script>
<template>
  <div class="phrase-edges">
    <BubbleBoxTrigger
      v-for="edge in edges"
      :key="edge.right.passage + '-' + edge.right.index"
      tag="span"
      role="slider"
      tabindex="0"
      :aria-label="edge.left.label + ' / ' + edge.right.label"
      :aria-valuemin="origin + edge.left.start"
      :aria-valuemax="origin + edge.right.end"
      :aria-valuenow="origin + edge.right.start"
      :title="drag ? '' : t('mixtape.studio.phraseDrag')"
      :data-phrase-edge="edge.right.index"
      :data-phrase-dragging="drag?.edge === edge || undefined"
      :style="{
        left: edge.right.left * 100 + '%',
        width: 'min(7px,' + Math.min(edge.left.width, edge.right.width) * 42 + '%)'
      }"
      @pointerdown.stop="begin($event, edge)"
      @wheel.prevent.stop="onWheel($event, edge)"
      @mousedown.prevent.stop
      @click.stop
      @dblclick.stop
      @pointermove.stop="move"
      @pointerup.stop="finish"
      @pointercancel="drag = undefined"
      @lostpointercapture="drag = undefined"
      @keydown="onKey($event, edge)"
      @contextmenu.stop.prevent="emit('menu', $event, edge.right)"
    />
    <div
      v-if="drag || flashPreview"
      class="edge-preview"
      :style="{ left: 100 * (drag ? position : flashPreview!.left) + '%' }"
    >
      <b :class="{ before: (drag ? position : flashPreview!.left) > 0.5 }">{{
        formatTransitionTime(origin + (drag ? drag.at : flashPreview!.at))
      }}</b>
    </div>
  </div>
</template>
<style scoped>
.phrase-edges {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
[role='slider'] {
  position: absolute;
  inset-block: 0;
  transform: translateX(-50%);
  cursor: ew-resize;
  pointer-events: auto;
  touch-action: none;
}
[role='slider']:hover,
[role='slider']:focus-visible {
  background: color-mix(in srgb, var(--studio-amber) 38%, transparent);
  outline: 1px solid var(--studio-amber);
  outline-offset: -1px;
}
.edge-preview {
  position: absolute;
  inset-block: 0;
  border-left: 2px solid var(--studio-amber);
}
b {
  position: absolute;
  inset-block: 0;
  display: flex;
  align-items: center;
  padding-inline: 4px;
  background: var(--bg-elev);
  color: var(--studio-amber);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.before {
  right: 2px;
}
</style>
