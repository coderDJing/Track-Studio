<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import {
  MIXTAPE_STEM_SEGMENT_PARAMS,
  STEM_PARAM_LABEL_KEY
} from '@renderer/composables/mixtape/gainEnvelope'
import {
  isCurveHandoff,
  HANDOFF_LABEL_KEYS,
  handoffEdgeBounds,
  type CurveHandoff,
  type HandoffEdge
} from '@renderer/composables/mixtape/curveHandoff'
import type { StemHandoff } from '@renderer/composables/mixtape/stemHandoff'
import type { MixtapeGainEnvelopeEditor } from '@renderer/composables/mixtape/useGainEnvelopeEditor'

const props = defineProps<{
  pair: StemHandoff | CurveHandoff
  laneHeight: number
  editor: MixtapeGainEnvelopeEditor
}>()
const emit = defineEmits<{ audition: [time: number] }>()
const { t } = useI18n()
const stemLabel = computed(() => t(HANDOFF_LABEL_KEYS[props.pair.stem]))
const hint = computed(() =>
  isCurveHandoff(props.pair)
    ? t('mixtape.lowHandoffHint')
    : t('mixtape.stemHandoffHint', { stem: stemLabel.value })
)
const root = ref<HTMLElement>()
const draft = ref<{ time: number; edge?: HandoffEdge } | null>(null)
const nudgeLabel = ref('')
let nudgeTimer: ReturnType<typeof setTimeout> | undefined
function showNudgeDelta(anchor: number, next: number, grid: number[]) {
  const delta = next - anchor
  if (!delta) return
  const origin = grid.findIndex((sec) => Math.abs(sec - anchor) < 0.0002)
  const target = grid.findIndex((sec) => Math.abs(sec - next) < 0.0002)
  const inBeats = origin >= 0 && target >= 0
  const amount = inBeats ? target - origin : Number(delta.toFixed(2))
  clearTimeout(nudgeTimer)
  nudgeLabel.value = t(
    inBeats ? 'mixtape.stemHandoffBeatDelta' : 'mixtape.stemHandoffSecondDelta',
    {
      amount: amount > 0 ? `+${amount}` : String(amount)
    }
  )
  nudgeTimer = setTimeout(() => {
    nudgeLabel.value = ''
  }, 900)
}
const pxPerSec = computed(() => props.pair.outgoing.item.width / props.pair.outgoing.duration)
const fadeEdges = ['start', 'end'] as const
const fadeSpan = computed(() => {
  const { pair } = props
  if (!isCurveHandoff(pair)) return null
  const edit = draft.value
  const shift = edit && !edit.edge ? edit.time - pair.outgoing.time : 0
  return {
    start: edit?.edge === 'start' ? edit.time : pair.outgoing.start + shift,
    end: edit?.edge === 'end' ? edit.time : pair.outgoing.end + shift
  }
})
const time = computed(() =>
  fadeSpan.value
    ? (fadeSpan.value.start + fadeSpan.value.end) / 2
    : (draft.value?.time ?? props.pair.outgoing.time)
)
const outgoingAbove = computed(
  () => props.pair.outgoing.item.laneIndex < props.pair.incoming.item.laneIndex
)
const position = computed(() => {
  const { outgoing, incoming } = props.pair
  const lanes = Math.abs(outgoing.item.laneIndex - incoming.item.laneIndex)
  const center = isCurveHandoff(props.pair)
    ? 0.5
    : (MIXTAPE_STEM_SEGMENT_PARAMS.indexOf(props.pair.stem) + 0.5) /
      MIXTAPE_STEM_SEGMENT_PARAMS.length
  const insetAdjustment = (1 - 2 * center) * 6
  return {
    top: `calc(${center * 100}% + ${insetAdjustment}px)`,
    left: `${outgoing.item.startX + (time.value - outgoing.item.startSec) * pxPerSec.value}px`,
    '--handoff-controls-y': `calc(${props.laneHeight * (1 - center) - insetAdjustment}px + var(--mixtape-lane-gap) / 2)`,
    '--low-handoff-half-width': fadeSpan.value
      ? `${((fadeSpan.value.end - fadeSpan.value.start) * pxPerSec.value) / 2}px`
      : undefined,
    height: `calc(${lanes * props.laneHeight}px + ${lanes} * var(--mixtape-lane-gap))`
  }
})
// During a drag the saved envelopes stay intact. Show precisely the portion of
// each stem row that will become audible or muted on release.
const changedSpan = computed(() => {
  if (isCurveHandoff(props.pair) || draft.value === null || time.value === props.pair.outgoing.time)
    return null
  const offset = (props.pair.outgoing.time - time.value) * pxPerSec.value
  return {
    left: `${Math.min(0, offset)}px`,
    width: `${Math.abs(offset)}px`,
    height: `${(props.laneHeight - 14) / MIXTAPE_STEM_SEGMENT_PARAMS.length}px`
  }
})
const upperGainsStem = computed(() => outgoingAbove.value === time.value > props.pair.outgoing.time)
function editTargets(edge?: HandoffEdge) {
  const pair = props.pair
  const bounds =
    edge && isCurveHandoff(pair)
      ? handoffEdgeBounds(pair, edge)
      : { anchor: pair.outgoing.time, min: pair.min, max: pair.max }
  const grid = props.editor.stemHandoffBeats(pair, edge)
  const targets = grid.filter(
    (sec) => sec >= bounds.min && sec <= bounds.max && Math.abs(sec - bounds.anchor) >= 0.0002
  )
  return { ...bounds, grid, targets: [bounds.anchor, ...targets] }
}
const movement = computed(() => editTargets())
const edgeTargets = computed(() => ({
  start: editTargets('start'),
  end: editTargets('end')
}))
const dragLabel = computed(() => {
  const edit = draft.value
  if (!edit) return ''
  const { anchor, grid } = edit.edge ? edgeTargets.value[edit.edge] : movement.value
  const delta = edit.time - anchor
  if (!delta) return ''
  const origin = grid.findIndex((sec) => Math.abs(sec - anchor) < 0.0002)
  const target = grid.indexOf(edit.time)
  const inBeats = origin >= 0 && target >= 0
  const amount = inBeats ? target - origin : Number(delta.toFixed(2))
  return t(inBeats ? 'mixtape.stemHandoffBeatDelta' : 'mixtape.stemHandoffSecondDelta', {
    amount: amount > 0 ? `+${amount}` : String(amount)
  })
})
let drag: {
  pair: StemHandoff | CurveHandoff
  edge?: HandoffEdge
  bounds: ReturnType<typeof editTargets>
  id: number
  offset: number
  button: HTMLElement
  lane: HTMLElement
} | null = null

const pointerTime = (x: number, lane: HTMLElement) =>
  props.pair.outgoing.item.startSec +
  (x - lane.getBoundingClientRect().left - props.pair.outgoing.item.startX) / pxPerSec.value

function begin(event: PointerEvent, edge?: HandoffEdge) {
  const lane = root.value?.parentElement
  if (!lane || drag || !event.isPrimary || event.button !== 0) return
  const button = event.currentTarget as HTMLElement
  button.focus({ preventScroll: true })
  button.setPointerCapture(event.pointerId)
  const bounds = edge ? edgeTargets.value[edge] : movement.value
  drag = {
    pair: props.pair,
    edge,
    bounds,
    id: event.pointerId,
    button,
    lane,
    offset: bounds.anchor - pointerTime(event.clientX, lane)
  }
  draft.value = { time: bounds.anchor, edge }
  window.addEventListener('keydown', escape, true)
  window.addEventListener('blur', cancel)
}
function move(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.id) return
  const { min, max, targets } = drag.bounds
  const target = pointerTime(event.clientX, drag.lane) + drag.offset
  const free =
    isCurveHandoff(props.pair) &&
    (!props.editor.envelopeSnapEnabled.value || event.altKey || targets.length === 1)
  const next = free
    ? Math.max(min, Math.min(max, target))
    : targets.reduce((nearest, sec) =>
        Math.abs(target - sec) < Math.abs(target - nearest) ? sec : nearest
      )
  draft.value = { time: next, edge: drag.edge }
  if (isCurveHandoff(props.pair)) props.editor.previewCurveHandoff(props.pair, next, drag.edge)
}
function end(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.id) return
  move(event)
  const edit = draft.value
  cancel()
  if (edit) props.editor.commitStemHandoff(props.pair, edit.time, edit.edge)
}
function cancel() {
  if (!drag) return
  const { button, id, pair } = drag
  drag = null
  if (isCurveHandoff(pair)) props.editor.previewCurveHandoff(pair, null)
  draft.value = null
  if (button.hasPointerCapture(id)) button.releasePointerCapture(id)
  window.removeEventListener('keydown', escape, true)
  window.removeEventListener('blur', cancel)
}
function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  cancel()
}
function step(forward: boolean, edge?: HandoffEdge, count = 1) {
  if (drag) return
  const { anchor, grid, targets } = edge ? edgeTargets.value[edge] : movement.value
  const candidates = forward
    ? targets.filter((sec) => sec > anchor + 0.0002)
    : targets.filter((sec) => sec < anchor - 0.0002).reverse()
  const next = candidates[Math.min(candidates.length, Math.max(1, count)) - 1]
  if (next !== undefined) {
    showNudgeDelta(anchor, next, grid)
    props.editor.commitStemHandoff(props.pair, next, edge)
  }
}
function resetCenter() {
  if (drag) return
  const { anchor, grid, min, max, targets } = movement.value
  const mid = (min + max) / 2
  const nearest = targets.reduce((best, sec) =>
    Math.abs(sec - mid) < Math.abs(best - mid) ? sec : best
  )
  if (Math.abs(nearest - anchor) > 0.0002) {
    showNudgeDelta(anchor, nearest, grid)
    props.editor.commitStemHandoff(props.pair, nearest)
  }
}
function handleStepKeydown(event: KeyboardEvent, edge?: HandoffEdge) {
  if (event.ctrlKey || event.metaKey || event.isComposing) return
  if (event.altKey && fadeSpan.value && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    const host = root.value
    if (!host) return
    const order = [
      host.querySelector<HTMLButtonElement>('[data-handoff-edge="start"]'),
      host.querySelector<HTMLButtonElement>('.stem-handoff__grip'),
      host.querySelector<HTMLButtonElement>('[data-handoff-edge="end"]')
    ].filter((el): el is HTMLButtonElement => !!el)
    const idx = order.indexOf(event.currentTarget as HTMLButtonElement)
    const nextEl = order[idx + (event.key === 'ArrowRight' ? 1 : -1)]
    if (idx >= 0 && nextEl) {
      event.preventDefault()
      event.stopPropagation()
      nextEl.focus({ preventScroll: true })
    }
    return
  }
  if (event.altKey) return
  if (!event.repeat && (event.code === 'Space' || event.key === ' ')) {
    event.preventDefault()
    event.stopPropagation()
    audition()
    return
  }
  if (
    !edge &&
    (event.key === 'Home' || event.key === '0' || (!event.repeat && event.code === 'KeyR'))
  ) {
    event.preventDefault()
    event.stopPropagation()
    resetCenter()
    return
  }
  if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    event.stopPropagation()
    step(event.key === 'PageUp', edge, 4)
    return
  }
  if (
    event.key !== 'ArrowLeft' &&
    event.key !== 'ArrowRight' &&
    event.code !== 'BracketLeft' &&
    event.code !== 'BracketRight' &&
    event.key !== '[' &&
    event.key !== ']'
  )
    return
  event.preventDefault()
  event.stopPropagation()
  const forward = event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
  step(forward, edge, event.shiftKey ? 4 : 1)
}
function handleStepWheel(event: WheelEvent, edge?: HandoffEdge) {
  if (drag) return
  step(event.deltaY < 0, edge, event.shiftKey ? 4 : 1)
}
function audition() {
  const anchor = isCurveHandoff(props.pair) ? props.pair.outgoing.start : time.value
  const previous = props.editor
    .trackBeatTimes(props.pair.outgoing.item, props.pair.outgoing.duration)
    .filter((sec) => sec < anchor - 0.0002)
  emit('audition', previous.at(-4) ?? props.pair.outgoing.item.startSec)
}
watch(() => props.pair, cancel, { flush: 'sync' })
onBeforeUnmount(() => {
  clearTimeout(nudgeTimer)
  cancel()
})
</script>

<template>
  <div
    ref="root"
    class="stem-handoff"
    :data-handoff-stem="pair.stem"
    :class="{ 'is-dragging': draft !== null, 'is-compact': pxPerSec < 16 }"
    :style="position"
  >
    <template v-if="changedSpan">
      <div
        class="stem-handoff__change"
        :class="{ 'is-audible': upperGainsStem }"
        :style="changedSpan"
      ></div>
      <div
        class="stem-handoff__change stem-handoff__change--lower"
        :class="{ 'is-audible': !upperGainsStem }"
        :style="changedSpan"
      ></div>
    </template>
    <div
      v-if="draft !== null && !isCurveHandoff(pair)"
      class="stem-handoff__origin"
      :style="{ left: (pair.outgoing.time - time) * pxPerSec + 'px' }"
    ></div>
    <span
      v-for="side in isCurveHandoff(pair) ? [] : (['out', 'in'] as const)"
      :key="side"
      aria-hidden="true"
      class="stem-handoff__endpoint"
      :class="{ 'is-out': side === 'out', 'is-lower': (side === 'in') === outgoingAbove }"
    >
      <span class="stem-handoff__flag">{{
        t(side === 'out' ? 'mixtape.stemHandoffOut' : 'mixtape.stemHandoffIn', { stem: stemLabel })
      }}</span>
    </span>
    <div class="stem-handoff__controls" @mousedown.stop @dblclick.stop @contextmenu.stop.prevent>
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="stem-handoff__grip"
        :title="draft === null ? hint : ''"
        :aria-label="hint"
        @pointerdown.stop.prevent="begin"
        @wheel.prevent.stop="handleStepWheel($event)"
        @pointermove="move"
        @pointerup="end"
        @pointercancel="cancel"
        @lostpointercapture="cancel"
        @dblclick.stop="resetCenter"
        @keydown="handleStepKeydown($event)"
      >
        <span class="stem-handoff__arrows" aria-hidden="true">↔</span>
        <span class="stem-handoff__name">{{
          dragLabel || nudgeLabel || t('mixtape.stemHandoffLabel', { stem: stemLabel })
        }}</span>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="stem-handoff__listen"
        :title="t('mixtape.stemHandoffListen')"
        shortcut="Space"
        :aria-label="t('mixtape.stemHandoffListen')"
        @click.stop="audition"
        ><span class="stem-handoff__play" aria-hidden="true"></span
      ></bubbleBoxTrigger>
    </div>
    <div
      v-if="fadeSpan"
      class="stem-handoff__edge-rail"
      @mousedown.stop
      @dblclick.stop
      @contextmenu.stop.prevent
    >
      <bubbleBoxTrigger
        v-for="edge in fadeEdges"
        :key="edge"
        tag="button"
        type="button"
        class="stem-handoff__edge"
        :data-handoff-edge="edge"
        :title="draft === null ? t(`mixtape.lowHandoffResize.${edge}`) : ''"
        :aria-label="t(`mixtape.lowHandoffResize.${edge}`)"
        @pointerdown.stop.prevent="begin($event, edge)"
        @wheel.prevent.stop="handleStepWheel($event, edge)"
        @pointermove="move"
        @pointerup="end"
        @pointercancel="cancel"
        @lostpointercapture="cancel"
        @keydown="handleStepKeydown($event, edge)"
      >
        <span aria-hidden="true"></span>
      </bubbleBoxTrigger>
    </div>
  </div>
</template>

<style scoped lang="scss">
.stem-handoff {
  position: absolute;
  width: 0;
  z-index: 6;
  pointer-events: none;
  color: var(--handoff-ink);
}
.stem-handoff::before,
.stem-handoff__origin {
  content: '';
  position: absolute;
  inset-block: 0;
  border-left: 1px solid currentColor;
}
.stem-handoff[data-handoff-stem='low']::before {
  display: none;
}
.stem-handoff__origin {
  border-left-style: dashed;
  opacity: 0.65;
}
.stem-handoff__endpoint {
  position: absolute;
  top: 0;
  left: 0;
  width: 6px;
  height: 6px;
  transform: translate(-45%, -50%);
  border: 1px solid currentColor;
  box-sizing: border-box;
  border-radius: 50%;
  background: currentColor;
}
.stem-handoff__endpoint.is-out {
  background: var(--waveform-bg);
}
.stem-handoff__endpoint.is-lower,
.stem-handoff__change--lower {
  top: 100%;
}
.stem-handoff__flag {
  position: absolute;
  right: 8px;
  bottom: 5px;
  padding: 1px 4px;
  border-radius: 3px;
  font-size: 10px;
  font-weight: 600;
  white-space: nowrap;
  background: var(--handoff-surface);
}
.is-out > .stem-handoff__flag {
  right: auto;
  left: 8px;
}
.stem-handoff__change {
  position: absolute;
  transform: translateY(-50%);
  background: var(--handoff-mute-mask);
}
.stem-handoff__change.is-audible {
  background: color-mix(in srgb, var(--handoff-ink) 20%, transparent);
  border-block: 1px solid currentColor;
}
.stem-handoff__controls {
  position: absolute;
  top: var(--handoff-controls-y);
  left: 0;
  transform: translate(-50%, -50%);
  display: inline-flex;
  align-items: stretch;
  color: var(--handoff-ink);
  background: var(--handoff-surface);
  border: 1px solid color-mix(in srgb, currentColor 65%, transparent);
  border-radius: 6px;
  box-shadow: 0 1px 4px var(--mixtape-surface-overlay-shadow);
  pointer-events: auto;
  z-index: 1;
}
.stem-handoff button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 7px;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: 5px;
  white-space: nowrap;
}
.stem-handoff button:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
.stem-handoff button:hover,
.stem-handoff.is-dragging .stem-handoff__grip {
  background: color-mix(in srgb, currentColor 12%, transparent);
}
.stem-handoff__grip {
  gap: 4px;
  user-select: none;
  cursor: ew-resize;
  touch-action: none;
}
.stem-handoff__arrows {
  font-size: 16px;
  line-height: 1;
}
.stem-handoff__name {
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.stem-handoff .stem-handoff__listen {
  border-left: 1px solid color-mix(in srgb, currentColor 30%, transparent);
  border-radius: 0 5px 5px 0;
  cursor: pointer;
}
.stem-handoff__play {
  border-block: 4px solid transparent;
  border-left: 6px solid currentColor;
}
.stem-handoff__edge-rail {
  --edge-reach: max(76px, var(--low-handoff-half-width));
  position: absolute;
  top: var(--handoff-controls-y);
  left: calc(-1 * var(--edge-reach) - 9px);
  width: calc(2 * var(--edge-reach) + 18px);
  height: 22px;
  transform: translateY(-50%);
  opacity: 0;

  &::before {
    content: '';
    position: absolute;
    top: 50%;
    inset-inline: 9px;
    border-top: 1px solid currentColor;
    opacity: 0.6;
  }
}
.stem-handoff:is(:hover, :focus-within, .is-dragging) .stem-handoff__edge-rail {
  opacity: 1;
  pointer-events: auto;
}
.stem-handoff button.stem-handoff__edge {
  position: absolute;
  top: 0;
  width: 18px;
  height: 22px;
  padding: 0;
  border: 1px solid color-mix(in srgb, currentColor 65%, transparent);
  border-radius: 5px;
  background: var(--handoff-surface);
  cursor: ew-resize;
  touch-action: none;

  &[data-handoff-edge='start'] {
    left: 0;
  }
  &[data-handoff-edge='end'] {
    right: 0;
  }
  &:hover,
  &:focus-visible {
    background: color-mix(in srgb, var(--handoff-ink) 16%, var(--handoff-surface));
  }
  > span {
    width: 6px;
    height: 9px;
    border-inline: 1px solid currentColor;
  }
}
.stem-handoff.is-compact:not(:hover, :focus-within, .is-dragging) {
  .stem-handoff__flag,
  .stem-handoff__name,
  .stem-handoff__listen {
    display: none;
  }
}
.stem-handoff:is(:hover, :focus-within, .is-dragging) {
  z-index: 7;
}
</style>
