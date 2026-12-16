<script setup lang="ts">
import { readScratch, scratchPatterns } from '@shared/mixtapeScratch'
import { fxPresetPanelKey } from '../../composables/mixtape/studioFxPresets'
import { inject, ref, watchPostEffect, watch } from 'vue'
import openContextMenu from '../rightClickMenu'
import { useStudioFxFavorites } from '../../composables/mixtape/useStudioFxFavorites'
import { useI18n } from 'vue-i18n'
import {
  hasCustomFxParameters,
  planDuplicateFxBlock,
  resetFxRangeParameters,
  type StudioTransitionEffect,
  type StudioFxRange
} from '@shared/mixtapeStudioTransitionFx'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
import MixtapeScratchMenu from './MixtapeScratchMenu.vue'
import MixtapeInlineFxSolo from './MixtapeInlineFxSolo.vue'
import MixtapeFxSolo from './MixtapeFxSolo.vue'
import type { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  controls: StudioTransitionFxControls
  disabled: boolean
  grid: { start: number; end: number; clock: ReturnType<typeof transitionMusicalClock> }
  scale: number
  solo?: StudioTransitionEffect | null
  sample?: boolean
  maxRows?: number
}>()
const emit = defineEmits<{ hold: [effect: StudioTransitionEffect]; release: [] }>()
const rows = ref<HTMLElement>()
watchPostEffect(() => {
  const list = rows.value
  const index = props.controls.active.indexOf(props.controls.selected)
  if (!list || index < 0 || props.controls.active.length < 2) return
  const row = list.children.item(index)
  if (!(row instanceof HTMLElement)) return
  const height = Math.min(list.clientHeight, (props.maxRows ?? Infinity) * 21)
  const top = row.offsetTop
  if (top < list.scrollTop) list.scrollTop = top
  else if (top + row.offsetHeight > list.scrollTop + height)
    list.scrollTop = top + row.offsetHeight - height
})
const length = () => props.grid.end - props.grid.start
const showSolo = (effect: StudioTransitionEffect) =>
  (props.solo !== undefined || !!props.controls.soloTarget) &&
  (rangeOf(effect).end - rangeOf(effect).start) * length() * props.scale >= 70
function snapped(from: number, to: number, steps?: number, scratch = false) {
  const { clock, start } = props.grid
  const beat = clock.beatAt(start + length() * to)
  const half = scratch && (clock.timeAt(beat + 1) - clock.timeAt(beat)) * props.scale >= 100
  const target =
    steps === undefined
      ? half
        ? Math.round(beat * 2) / 2
        : Math.round(beat)
      : (steps > 0 ? Math.floor(beat + 0.00001) : Math.ceil(beat - 0.00001)) + steps
  return (clock.timeAt(target) - start) / length() - from
}
const { t } = useI18n()
type Part = 'start' | 'move' | 'end'
const draft = ref<{ effect: StudioTransitionEffect; range: StudioFxRange }>()
let drag:
  | {
      id: number
      x: number
      width: number
      range: StudioFxRange
      part: Part
      effect: StudioTransitionEffect
    }
  | undefined
const chooser = ref<{ anchor: HTMLElement; x: number }>()
watch(
  () => props.disabled || props.controls.busy || !props.controls.active.includes('scratch'),
  (unavailable) => {
    if (unavailable) chooser.value = undefined
  }
)
function applyScratch(range: StudioFxRange) {
  chooser.value = undefined
  props.controls.setRange('scratch', range)
}
function openChooser(event: MouseEvent | KeyboardEvent) {
  const anchor = event.currentTarget as HTMLElement
  if (props.disabled || props.controls.busy) return
  props.controls.select('scratch')
  chooser.value = {
    anchor,
    x: 'clientX' in event ? event.clientX : anchor.getBoundingClientRect().left
  }
}
const parts = ['start', 'move', 'end'] as const
const rangeOf = (effect: StudioTransitionEffect) =>
  draft.value?.effect === effect
    ? draft.value.range
    : (props.controls.ranges[effect] ?? { start: 0, end: 1 })
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
function blockSpanLabel(effect: StudioTransitionEffect) {
  const range = rangeOf(effect)
  const { clock, start } = props.grid
  const len = length()
  if (!(len > 0)) return ''
  const beats = Math.max(
    0,
    clock.beatAt(start + range.end * len) - clock.beatAt(start + range.start * len)
  )
  const rounded = Math.round(beats * 10) / 10
  return rounded > 0 ? t('mixtape.studio.precision.beats', { n: rounded }) : ''
}
function blockName(effect: StudioTransitionEffect) {
  const base =
    effect !== 'scratch'
      ? t('mixtape.studio.transitionEffects.' + effect)
      : (() => {
          const { pattern, incoming } = readScratch(rangeOf(effect).scratch)
          const match = scratchPatterns.find((p) => p.pattern === pattern)
          return (
            (incoming ? '◀ ' : '▶ ') +
            (match ? t('mixtape.studio.scratchNames.' + match.key) : pattern)
          )
        })()
  if (draft.value?.effect !== effect) return base
  const span = blockSpanLabel(effect)
  return span ? `${base} · ${span}` : base
}
function adjust(range: StudioFxRange, part: Part, delta: number): StudioFxRange {
  const min = Math.min(0.05 / length(), range.end - range.start)
  if (range.scratch) {
    if (
      part === 'end' &&
      !range.scratch.incoming &&
      range.end + delta < range.start &&
      range.start >= min
    )
      return {
        ...range,
        start: clamp(range.end + delta, 0, range.start - min),
        end: range.start,
        scratch: { ...range.scratch, incoming: true }
      }
    if (
      part === 'start' &&
      range.scratch.incoming &&
      range.start + delta > range.end &&
      range.end <= 1 - min
    )
      return {
        ...range,
        start: range.end,
        end: clamp(range.start + delta, range.end + min, 1),
        scratch: { ...range.scratch, incoming: false }
      }
  }
  if (part === 'start') return { ...range, start: clamp(range.start + delta, 0, range.end - min) }
  if (part === 'end') return { ...range, end: clamp(range.end + delta, range.start + min, 1) }
  const shift = clamp(delta, -range.start, 1 - range.end)
  return { ...range, start: range.start + shift, end: range.end + shift }
}
function begin(event: PointerEvent, effect: StudioTransitionEffect, part: Part) {
  if (props.disabled || props.controls.busy || drag || event.button !== 0) return
  props.controls.select(effect)
  const button = event.currentTarget as HTMLElement
  const width = button.closest('.fx-row')?.getBoundingClientRect().width
  if (!width) return
  drag = { id: event.pointerId, x: event.clientX, width, range: rangeOf(effect), part, effect }
  button.setPointerCapture(event.pointerId)
  button.focus({ preventScroll: true })
}
function move(event: PointerEvent) {
  if (!drag || drag.id !== event.pointerId) return
  const delta = (event.clientX - drag.x) / drag.width
  const edge = drag.part === 'end' ? drag.range.end : drag.range.start
  const range = adjust(
    drag.range,
    drag.part,
    event.altKey || event.ctrlKey || event.metaKey || Math.abs(event.clientX - drag.x) < 2
      ? delta
      : snapped(edge, edge + delta, undefined, drag.effect === 'scratch')
  )
  draft.value = {
    effect: drag.effect,
    range: props.controls.constrainRange?.(drag.effect, range) ?? range
  }
}
function finish(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.id) return
  if (event.type === 'pointerup') {
    if (drag.effect === 'scratch' && Math.abs(event.clientX - drag.x) < 3) {
      if (drag.part === 'move') openChooser(event)
    } else {
      move(event)
      if (draft.value && !props.disabled && !props.controls.busy)
        props.controls.setRange(drag.effect, draft.value.range)
    }
  }
  drag = undefined
  draft.value = undefined
}
function canFill(effect: StudioTransitionEffect) {
  const range = rangeOf(effect)
  return range.start > 0.000001 || range.end < 0.999999
}
function fill(effect: StudioTransitionEffect) {
  if (props.disabled || props.controls.busy) return
  props.controls.select(effect)
  props.controls.setRange(effect, { ...rangeOf(effect), start: 0, end: 1 })
}
const presets = inject(fxPresetPanelKey)
const { favorites, remember } = useStudioFxFavorites()
async function menu(event: MouseEvent, effect: StudioTransitionEffect) {
  if (props.controls.busy || props.disabled) return
  const element = event.currentTarget as HTMLElement
  props.controls.select(effect)
  const rangeNow = rangeOf(effect)
  const dupCandidate = props.controls.insertBlock ? planDuplicateFxBlock(rangeNow) : null
  const dupConstrained =
    dupCandidate && props.controls.constrainRange
      ? props.controls.constrainRange(effect, dupCandidate)
      : dupCandidate
  const canReset = hasCustomFxParameters(rangeNow)
  const blockActions: {
    menuName: 'mixtape.studio.fxFill' | 'mixtape.studio.fxDuplicate' | 'mixtape.studio.fxResetCurve'
  }[] = [
    ...(canFill(effect) ? [{ menuName: 'mixtape.studio.fxFill' as const }] : []),
    ...(dupConstrained ? [{ menuName: 'mixtape.studio.fxDuplicate' as const }] : []),
    ...(canReset ? [{ menuName: 'mixtape.studio.fxResetCurve' as const }] : [])
  ]
  const action = await openContextMenu({
    clickEvent: event,
    fitContent: true,
    menuArr: [
      [
        {
          menuName: favorites.value[effect]
            ? 'mixtape.studio.fxUpdate'
            : 'mixtape.studio.fxRemember'
        },
        ...(favorites.value[effect] ? [{ menuName: 'mixtape.studio.fxApply' as const }] : []),
        ...(presets?.value ? [{ menuName: 'mixtape.studio.fxSaveAs' as const }] : [])
      ],
      ...(blockActions.length ? [blockActions] : []),
      [
        { menuName: 'mixtape.studio.removeBlock' },
        ...(props.controls.clearAll &&
        (props.controls.insertBlock ||
          props.controls.sampleDrop ||
          props.controls.active.length > 1)
          ? [
              {
                menuName: props.controls.insertBlock
                  ? ('mixtape.studio.fxClearTrack' as const)
                  : props.sample
                    ? ('mixtape.studio.sampleClearFx' as const)
                    : ('mixtape.studio.fxClearPair' as const)
              }
            ]
          : [])
      ]
    ]
  })
  if (action === 'cancel' || !element.isConnected || props.disabled || props.controls.busy) return
  const range = rangeOf(effect)
  if (action.menuName === 'mixtape.studio.fxSaveAs') return presets?.value?.(effect)
  if (action.menuName === 'mixtape.studio.fxFill') return fill(effect)
  if (action.menuName === 'mixtape.studio.fxResetCurve') {
    props.controls.setRange(effect, resetFxRangeParameters(range))
    return
  }
  if (action.menuName === 'mixtape.studio.fxDuplicate') {
    if (dupConstrained) props.controls.insertBlock?.(effect, dupConstrained)
    return
  }
  if (
    action.menuName === 'mixtape.studio.sampleClearFx' ||
    action.menuName === 'mixtape.studio.fxClearPair' ||
    action.menuName === 'mixtape.studio.fxClearTrack'
  )
    return props.controls.clearAll?.()
  if (action.menuName === 'mixtape.studio.removeBlock') props.controls.toggle(effect)
  else if (action.menuName === 'mixtape.studio.fxApply') {
    const value = favorites.value[effect]
    if (value) props.controls.setRange(effect, { ...value, start: range.start, end: range.end })
  } else {
    const beat = (fraction: number) =>
      props.grid.clock.beatAt(props.grid.start + fraction * length())
    remember(effect, range, beat(range.end) - beat(range.start))
  }
}
function key(event: KeyboardEvent, effect: StudioTransitionEffect, part: Part) {
  if (effect === 'scratch' && part === 'move' && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) openChooser(event)
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat && !props.disabled && !props.controls.busy) props.controls.toggle(effect)
    return
  }
  if ((event.ctrlKey || event.metaKey) && event.code === 'KeyD') {
    if (!props.controls.insertBlock || props.disabled || props.controls.busy) return
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat) return
    const dup = planDuplicateFxBlock(rangeOf(effect))
    const constrained =
      dup && props.controls.constrainRange ? props.controls.constrainRange(effect, dup) : dup
    if (constrained) props.controls.insertBlock(effect, constrained)
    return
  }
  if (
    (event.key === 'Home' ||
      (!event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key === 'f' || event.key === 'F'))) &&
    !props.disabled &&
    !props.controls.busy &&
    canFill(effect)
  ) {
    event.preventDefault()
    event.stopPropagation()
    fill(effect)
    return
  }
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    (event.key === 'r' || event.key === 'R') &&
    !props.disabled &&
    !props.controls.busy
  ) {
    const currentRange = rangeOf(effect)
    if (hasCustomFxParameters(currentRange)) {
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) props.controls.setRange(effect, resetFxRangeParameters(currentRange))
    }
    return
  }
  const isRowNext = event.key === 'ArrowDown' || event.code === 'BracketRight' || event.key === ']'
  const isRowPrev = event.key === 'ArrowUp' || event.code === 'BracketLeft' || event.key === '['
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    (isRowNext || isRowPrev) &&
    props.controls.active.length > 1
  ) {
    const curIdx = props.controls.active.indexOf(effect)
    const nextEffect = props.controls.active[curIdx + (isRowNext ? 1 : -1)]
    if (nextEffect) {
      event.preventDefault()
      event.stopPropagation()
      props.controls.select(nextEffect)
      rows.value
        ?.querySelector<HTMLButtonElement>(
          `button[data-effect="${nextEffect}"][data-part="${part}"]`
        )
        ?.focus({ preventScroll: true })
    }
    return
  }
  const isStepHoriz = ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(event.key)
  if (!isStepHoriz || props.controls.busy || props.disabled) return
  event.preventDefault()
  event.stopPropagation()
  const range = rangeOf(effect)
  const edge = part === 'end' ? range.end : range.start
  const isRight = event.key === 'ArrowRight' || event.key === 'PageUp'
  const isCoarse = event.shiftKey || event.key === 'PageUp' || event.key === 'PageDown'
  const next = adjust(range, part, snapped(edge, edge, (isRight ? 1 : -1) * (isCoarse ? 4 : 1)))
  props.controls.setRange(effect, props.controls.constrainRange?.(effect, next) ?? next)
}
function wheelPart(event: WheelEvent, effect: StudioTransitionEffect, part: Part) {
  if (props.controls.busy || props.disabled || drag || !event.deltaY) return
  const range = rangeOf(effect)
  const edge = part === 'end' ? range.end : range.start
  const next = adjust(
    range,
    part,
    snapped(edge, edge, (event.deltaY < 0 ? 1 : -1) * (event.shiftKey ? 4 : 1))
  )
  const constrained = props.controls.constrainRange?.(effect, next) ?? next
  if (constrained.start !== range.start || constrained.end !== range.end) {
    props.controls.setRange(effect, constrained)
  }
}
</script>
<template>
  <div ref="rows" class="fx-blocks" @mousedown.stop @click.stop>
    <div v-for="effect in controls.active" :key="effect" class="fx-row">
      <div
        class="fx-block"
        :data-scratch-edge="
          effect === 'scratch' ? (rangeOf(effect).scratch?.incoming ? 'in' : 'out') : undefined
        "
        :class="{ 'has-solo': showSolo(effect), focused: controls.selected === effect }"
        :style="{
          left: rangeOf(effect).start * 100 + '%',
          width: (rangeOf(effect).end - rangeOf(effect).start) * 100 + '%'
        }"
      >
        <BubbleBoxTrigger
          v-for="part in parts"
          :key="part"
          tag="button"
          type="button"
          :class="part"
          :aria-label="
            t('mixtape.studio.fxBlock.' + part, {
              effect: t('mixtape.studio.transitionEffects.' + effect)
            })
          "
          :title="
            [
              t('mixtape.studio.fxBlock.' + part, {
                effect: t('mixtape.studio.transitionEffects.' + effect)
              }),
              blockSpanLabel(effect)
            ]
              .filter(Boolean)
              .join(' · ')
          "
          :aria-disabled="disabled || controls.busy"
          :data-effect="effect"
          :data-part="part"
          @pointerdown.stop.prevent="begin($event, effect, part)"
          @pointermove="move"
          @pointerup="finish"
          @pointercancel="finish"
          @lostpointercapture="finish"
          @dblclick.stop="
            part === 'move' && effect !== 'scratch' && canFill(effect) && fill(effect)
          "
          @contextmenu.stop.prevent="menu($event, effect)"
          @wheel.prevent.stop="wheelPart($event, effect, part)"
          @keydown="key($event, effect, part)"
        >
          {{ part === 'move' ? blockName(effect) : '│' }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-if="
            canFill(effect) &&
            (rangeOf(effect).end - rangeOf(effect).start) * length() * scale >= 65
          "
          tag="button"
          type="button"
          class="fx-fill"
          :data-fx-fill="effect"
          :aria-disabled="disabled || controls.busy"
          :title="t('mixtape.studio.fxFill')"
          :aria-label="t('mixtape.studio.fxFill')"
          @pointerdown.stop
          @click.stop="fill(effect)"
        >
          <svg viewBox="0 0 16 12" width="14" height="11" aria-hidden="true">
            <path
              d="M1 1v10M15 1v10M3 6h10M6 3 3 6l3 3m4-6 3 3-3 3"
              fill="none"
              stroke="currentColor"
              stroke-width="1.3"
            />
          </svg>
        </BubbleBoxTrigger>
        <MixtapeInlineFxSolo
          v-if="controls.soloTarget && showSolo(effect)"
          :disabled="disabled"
          :effect="effect"
          :controls="controls"
          :grid="grid"
        />
        <MixtapeFxSolo
          v-else-if="showSolo(effect)"
          :active="solo === effect"
          :disabled="controls.busy"
          :name="t('mixtape.studio.transitionEffects.' + effect)"
          @hold="emit('hold', effect)"
          @release="emit('release')"
        />
      </div>
    </div>
    <MixtapeScratchMenu
      v-if="chooser && !disabled && !controls.busy && controls.active.includes('scratch')"
      :anchor="chooser.anchor"
      :x="chooser.x"
      :range="rangeOf('scratch')"
      @apply="applyScratch"
      @close="chooser = undefined"
    />
  </div>
</template>
<style scoped>
.fx-blocks {
  position: absolute;
  inset: 26px 0 auto;
  display: grid;
  gap: 2px;
  max-height: calc(100% - 33px);
  overflow-y: auto;
  scrollbar-width: thin;
}
.fx-row {
  position: relative;
  height: 19px;
}
.fx-block {
  position: absolute;
  inset-block: 0;
  display: grid;
  grid-template-columns: min(9px, 25%) 1fr min(9px, 25%);
  overflow: hidden;
  pointer-events: auto;
  border: 1px solid var(--studio-transition);
  box-sizing: border-box;
  border-radius: 3px;
  background: color-mix(in srgb, var(--studio-transition) 21%, var(--bg-elev));
}
.fx-block.has-solo {
  grid-template-columns: min(9px, 25%) 1fr 19px min(9px, 25%);
}
.fx-block > * {
  grid-row: 1;
}
.fx-block .start {
  grid-column: 1;
}
.fx-block .move {
  grid-column: 2;
}
.fx-block .end {
  grid-column: -2;
}
.fx-block.has-solo :deep(.fx-solo) {
  color: var(--text);
  height: 100%;
  width: 19px;
  padding: 0;
  border: 0;
  background: transparent;
}
.fx-block.has-solo :deep(.fx-solo[aria-pressed='true']) {
  color: var(--accent);
}
.fx-block button {
  touch-action: none;
  padding: 0;
  min-width: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 10px;
  border: 0;
  overflow: hidden;
  white-space: nowrap;
  cursor: ew-resize;
}
.fx-block button:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.fx-block[data-scratch-edge]::before {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: color-mix(in srgb, var(--studio-amber) 28%, transparent);
  clip-path: polygon(0 0, 100% 50%, 0 100%);
}
.fx-block[data-scratch-edge='in']::before {
  transform: scaleX(-1);
}
.fx-block .move {
  cursor: grab;
  text-overflow: ellipsis;
}
.fx-block .fx-fill {
  position: absolute;
  right: 9px;
  top: 0;
  height: 100%;
  width: 19px;
  display: grid;
  place-content: center;
  opacity: 0;
  pointer-events: none;
  cursor: pointer;
  background: var(--bg-elev);
}
.fx-block.has-solo .fx-fill {
  right: 28px;
}
.fx-block:is(:hover, :focus-within) .fx-fill {
  opacity: 1;
  pointer-events: auto;
}
.fx-block .fx-fill:hover {
  color: var(--studio-amber);
}
.fx-block .move:active {
  cursor: grabbing;
}
.fx-block.focused {
  outline: 1px solid var(--studio-amber);
  outline-offset: -1px;
}
</style>
