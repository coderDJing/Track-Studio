<script setup lang="ts">
import { computed, ref } from 'vue'
import { scratchMoves, scratchPosition, type ScratchSettings } from '@shared/mixtapeScratch'
const props = defineProps<{ value: ScratchSettings; cursor?: number; editable?: boolean }>()
const emit = defineEmits<{ pattern: [pattern: string] }>()
const draft = ref('')
const graph = ref<SVGSVGElement>()
const drawing = computed(() => {
  const { moves, length } = scratchMoves(draft.value || props.value.pattern)
  const bottom = Math.min(0, ...moves.map((m) => m.to)),
    top = Math.max(1, ...moves.map((m) => m.to))
  const y = (position: number) => 94 - (88 * (position - bottom)) / (top - bottom)
  const x = (at: number) => 1 + (98 * at) / length
  const lines = moves.map((m, i) => {
    const path = Array.from({ length: 13 }, (_, j) => {
      const t = j / 12
      return [x(m.at + t * (m.end - m.at)), y(scratchPosition(m, t, props.value.easing))].join(',')
    }).join(' ')
    return { path, x: x(m.end), y: y(m.to), silent: m.silent, index: i + Math.floor(m.at) }
  })
  return { length, lines, top, bottom }
})
let grip: { pointer: number; index: number; top: number; bottom: number } | undefined
function begin(event: PointerEvent, index: number) {
  if (!props.editable || event.button !== 0 || grip) return
  const { top, bottom } = drawing.value
  grip = { pointer: event.pointerId, index, top, bottom }
  graph.value?.setPointerCapture(event.pointerId)
}
function move(event: PointerEvent) {
  if (!grip || event.pointerId !== grip.pointer || !graph.value) return
  const rect = graph.value.getBoundingClientRect()
  const unit = (94 - (100 * (event.clientY - rect.top)) / rect.height) / 88
  const amount = Math.min(
    16,
    Math.max(0, Math.round((grip.bottom + unit * (grip.top - grip.bottom)) * 16))
  )
  const a = props.value.pattern.split('')
  const c = a[grip.index]
  a[grip.index] = String.fromCharCode((c === c.toUpperCase() ? 65 : 97) + amount)
  draft.value = a.join('')
}
function end(event: PointerEvent) {
  if (grip?.pointer !== event.pointerId) return
  if (event.type === 'pointerup' && draft.value && props.editable) emit('pattern', draft.value)
  grip = undefined
  draft.value = ''
}
function mute(index: number) {
  if (!props.editable) return
  const a = props.value.pattern.split('')
  const c = a[index]
  if (c === '<') return
  a[index] = c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()
  emit('pattern', a.join(''))
}
function nudgeHandleWheel(index: number, event: WheelEvent) {
  if (!props.editable || grip) return
  const a = props.value.pattern.split('')
  const c = a[index]
  if (!c || c === '<' || c === '.') return
  const isUpper = c === c.toUpperCase()
  const baseCode = isUpper ? 65 : 97
  const current = c.charCodeAt(0) - baseCode
  if (current < 0 || current > 16) return
  const next = Math.max(0, Math.min(16, current + (event.deltaY < 0 ? 1 : -1)))
  if (next === current) return
  a[index] = String.fromCharCode(baseCode + next)
  emit('pattern', a.join(''))
}
</script>
<template>
  <svg
    ref="graph"
    viewBox="0 0 100 100"
    preserveAspectRatio="none"
    aria-hidden="true"
    :class="{ editable }"
    @pointermove="move"
    @pointerup="end"
    @lostpointercapture="end"
    @pointercancel="end"
  >
    <path d="M1 50H99" class="grid" />
    <path
      v-for="i in drawing.length - 1"
      :key="i"
      class="grid"
      :d="'M' + (1 + (i * 98) / drawing.length) + ' 0v100'"
    />
    <g v-for="(line, i) in drawing.lines" :key="i">
      <polyline :points="line.path" :class="{ silent: line.silent }" />
      <rect
        v-if="editable"
        :data-scratch-move="i"
        :x="line.x - 1"
        :y="line.y - 6"
        width="2"
        height="12"
        :class="{ silent: line.silent }"
        @pointerdown.prevent="begin($event, line.index)"
        @wheel.prevent="nudgeHandleWheel(line.index, $event)"
        @contextmenu.stop.prevent="mute(line.index)"
      />
    </g>
    <path v-if="cursor !== undefined" class="cursor" :d="'M' + (1 + 98 * cursor) + ' 0v100'" />
  </svg>
</template>
<style scoped>
svg {
  background: var(--waveform-bg);
  border-radius: 2px;
  min-width: 0;
}
.editable {
  touch-action: none;
}
path,
polyline {
  pointer-events: none;
  fill: none;
  stroke: var(--studio-amber);
  stroke-width: 1.5px;
  vector-effect: non-scaling-stroke;
}
.grid {
  stroke: var(--text-weak);
  opacity: 0.45;
  stroke-width: 1px;
}
.cursor {
  stroke: var(--studio-transition);
}
rect {
  cursor: ns-resize;
  fill: var(--studio-amber);
}
.silent {
  stroke: var(--studio-sample);
  stroke-dasharray: 3 2;
  fill: var(--studio-sample);
}
polyline.silent {
  fill: none;
}
</style>
