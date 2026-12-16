<script setup lang="ts">
import { computed, ref } from 'vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { useI18n } from 'vue-i18n'
import {
  swapGaps,
  strengths,
  type Strength,
  lastSwapBeat,
  withSwapGap,
  type SwapTiming,
  type BandFade
} from '../../composables/mixtape/studioHandoffStyle'
import type { QuickLane } from '../../composables/mixtape/transitionLengthFade'
const { param, disabled, timing, beats, fades } = defineProps<{
  param: QuickLane
  disabled: boolean
  timing?: SwapTiming
  beats: number
  fades?: Partial<Record<BandFade, Strength>>
}>()
const emit = defineEmits<{
  apply: [param: QuickLane, shape: BandFade, strength: Strength]
  swap: [param: QuickLane, timing?: SwapTiming]
}>()
const { t } = useI18n()
const lane = computed(() =>
  t(param === 'volume' ? 'mixtape.mixParamVolume' : 'mixtape.laneNames.' + param)
)
const shapes = ['fadeOut', 'crossfade', 'fadeIn'] as const
const last = ref<BandFade>()
const active = computed(() => {
  if (!fades || timing) return undefined
  if (last.value && fades[last.value]) return last.value
  return fades.crossfade ? 'crossfade' : shapes.find((s) => fades[s])
})
function choose(shape: BandFade) {
  const strength = fades?.[shape] ?? (active.value && fades?.[active.value]) ?? 100
  last.value = shape
  if (!fades?.[shape]) emit('apply', param, shape, strength)
}
const allShapeChoices = ['fadeOut', 'crossfade', 'fadeIn', 'swap'] as const
function onShapeWheel(event: WheelEvent) {
  if (disabled) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const currentChoice = timing ? 'swap' : active.value
  const idx = currentChoice ? allShapeChoices.indexOf(currentChoice) : -1
  const nextIdx =
    idx < 0 ? 1 : Math.max(0, Math.min(allShapeChoices.length - 1, idx + (delta > 0 ? 1 : -1)))
  const next = allShapeChoices[nextIdx]
  if (!next || next === currentChoice) return
  if (next === 'swap') emit('swap', param)
  else choose(next)
}
function wheelStrength(event: WheelEvent) {
  if (disabled || !active.value || !event.deltaY) return
  const current = fades?.[active.value] ?? 100
  const index = strengths.indexOf(current)
  if (index < 0) return
  const next = strengths[index + (event.deltaY < 0 ? 1 : -1)]
  if (next !== undefined && next !== current) emit('apply', param, active.value, next)
}
function wheelSwapGap(event: WheelEvent) {
  if (disabled || !timing || !event.deltaY) return
  const maxGap = lastSwapBeat(beats)
  const validGaps = swapGaps.filter((g) => g === 0 || g < maxGap)
  const index = validGaps.indexOf(timing.gap)
  if (index < 0) return
  const next = validGaps[index + (event.deltaY < 0 ? 1 : -1)]
  if (next !== undefined && next !== timing.gap) emit('swap', param, withSwapGap(timing.beat, next))
}
function stepSubOption(dir: -1 | 1) {
  if (disabled) return
  if (timing) {
    const maxGap = lastSwapBeat(beats)
    const validGaps = swapGaps.filter((g) => g === 0 || g < maxGap)
    const idx = validGaps.indexOf(timing.gap)
    const next = validGaps[idx + dir]
    if (idx >= 0 && next !== undefined && next !== timing.gap) {
      emit('swap', param, withSwapGap(timing.beat, next))
    }
    return
  }
  if (!active.value) return
  const current = fades?.[active.value] ?? 100
  const idx = strengths.indexOf(current)
  const next = strengths[idx + dir]
  if (idx >= 0 && next !== undefined && next !== current) {
    emit('apply', param, active.value, next)
  }
}
function onBandKeydown(event: KeyboardEvent) {
  if (disabled || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (event.key >= '1' && event.key <= '3') {
    event.preventDefault()
    event.stopPropagation()
    choose(shapes[Number(event.key) - 1])
  } else if (event.key === '4' || (!event.repeat && event.code === 'KeyS')) {
    event.preventDefault()
    event.stopPropagation()
    emit('swap', param)
  } else if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    event.stopPropagation()
    stepSubOption(event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
  } else if (
    !event.repeat &&
    (event.key === 'Home' || event.key === '0' || event.code === 'KeyR')
  ) {
    event.preventDefault()
    event.stopPropagation()
    if (timing && timing.gap !== 0) emit('swap', param, withSwapGap(timing.beat, 0))
    else if (active.value && fades?.[active.value] !== 100) emit('apply', param, active.value, 100)
  } else if (!event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    const host = event.currentTarget as HTMLElement | null
    if (!host) return
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('button:enabled')]
    const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (idx < 0 || buttons.length < 2) return
    event.preventDefault()
    event.stopPropagation()
    const next =
      buttons[(idx + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length]
    next?.focus({ preventScroll: true })
  }
}
</script>
<template>
  <div
    class="band-fades"
    role="group"
    :aria-label="t('mixtape.studio.precision.bandFades')"
    @keydown="onBandKeydown"
  >
    <span>{{ lane }}</span>
    <div class="band-shapes" @wheel.prevent="onShapeWheel">
      <button
        v-for="shape in shapes"
        :key="shape"
        type="button"
        :data-band-fade="shape"
        :disabled="disabled"
        :aria-pressed="active === shape"
        @click="choose(shape)"
      >
        {{ t('mixtape.studio.precision.' + shape) }}
      </button>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        data-band-fade="swap"
        :aria-pressed="!!timing"
        :title="t('mixtape.studio.swapHint', { lane })"
        :disabled="disabled"
        @click="emit('swap', param)"
      >
        <svg viewBox="0 0 20 12" aria-hidden="true"><path d="M1 2h7v8h11M1 10h11V2h7" /></svg>
        {{ t('mixtape.studio.swapAction') }}
      </BubbleBoxTrigger>
    </div>
    <div
      v-if="timing"
      class="swap-gaps"
      role="group"
      :aria-label="t('mixtape.studio.swapGap', { lane })"
      @wheel.prevent="wheelSwapGap"
    >
      <span>{{ t('mixtape.studio.swapSpace') }}</span>
      <button
        v-for="gap in swapGaps"
        :key="gap"
        type="button"
        :data-gap-beats="gap"
        :aria-pressed="timing.gap === gap"
        :disabled="disabled || (gap > 0 && gap >= lastSwapBeat(beats))"
        @click="emit('swap', param, withSwapGap(timing.beat, gap))"
      >
        {{ t('mixtape.studio.precision.beats', { n: gap }) }}
      </button>
    </div>
    <div
      v-else-if="active"
      class="fade-strength"
      role="group"
      :aria-label="t('mixtape.studio.handoff.strength')"
      @wheel.prevent="wheelStrength"
    >
      <span>{{ t('mixtape.studio.handoff.strength') }}</span>
      <button
        v-for="s in strengths"
        :key="s"
        type="button"
        :data-band-strength="s"
        :disabled="disabled"
        :aria-pressed="fades?.[active] === s"
        @click="active && fades?.[active] !== s && emit('apply', param, active, s)"
      >
        {{ s }}%
      </button>
    </div>
  </div>
</template>
<style scoped>
.band-fades {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  font-size: 11px;
}
span {
  color: var(--text-secondary);
  margin-inline-end: 2px;
}
button {
  font: inherit;
  color: var(--text);
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 2px 6px;
  cursor: pointer;
}
.band-shapes {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.fade-strength,
.swap-gaps {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding-inline-start: 6px;
  border-inline-start: 1px solid var(--border);
}
.band-fades button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--studio-amber) 14%, var(--bg));
  border-color: var(--studio-amber);
  color: var(--studio-amber);
}
button svg {
  width: 16px;
  vertical-align: middle;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
}
button:enabled:hover,
button:focus-visible {
  border-color: var(--studio-transition);
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
