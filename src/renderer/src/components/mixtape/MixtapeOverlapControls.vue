<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { formatTransitionTime } from '@shared/playerTime'
import { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import {
  overlapFades,
  overlapFadeGain,
  type OverlapFade,
  type OverlapPreview
} from '../../composables/mixtape/transitionLengthFade'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import type { TransitionTailState } from '../../composables/mixtape/studioTransitionTrim'
import type { MixtapeTrack } from '../../composables/mixtape/types'

const props = defineProps<{
  row: TransitionDirectoryRow
  sourceDurationOf: (track: MixtapeTrack) => number
  preview: (bars: number | null, fade: OverlapFade) => OverlapPreview
  volumeSwap: boolean
  locked: boolean
  busy: boolean
  loopOutActive?: boolean
  loopInActive?: boolean
  outgoingTail?: TransitionTailState | null
  incomingIntro?: TransitionTailState | null
  canApplyAll?: boolean
}>()
const emit = defineEmits<{
  apply: [bars: number | null, fade: OverlapFade]
  applyAll: [bars: number, fade: OverlapFade]
  toggleLoop: [side: 'outgoing' | 'incoming']
  toggleMuteTail: [tail: TransitionTailState]
  toggleMuteIntro: [intro: TransitionTailState]
}>()
const { t } = useI18n()
const mode = ref('current'),
  custom = ref<number | string>(8),
  fade = ref<OverlapFade>(props.volumeSwap ? 'keep' : 'equalPower')
watch(
  () => props.volumeSwap,
  (active) => {
    if (active) fade.value = 'keep'
  }
)
const clock = computed(() => transitionMusicalClock(props.row.items[0], props.sourceDurationOf))
const current = computed(() =>
  Number(((clock.value.beatAt(props.row.end) - clock.value.beatAt(props.row.start)) / 4).toFixed(2))
)
const bars = computed(() =>
  mode.value === 'current' ? null : Number(mode.value === 'custom' ? custom.value : mode.value)
)
const valid = computed(
  () => bars.value === null || (Number.isSafeInteger(bars.value) && bars.value > 0)
)
const model = computed<OverlapPreview>(() =>
  props.locked ? { reason: 'locked' } : valid.value ? props.preview(bars.value, fade.value) : {}
)
const message = computed(() => {
  if (!valid.value) return t('mixtape.studio.overlap.wholeBars')
  const result = model.value
  if (result.reason && result.reason !== 'current')
    return t('mixtape.transitionSize.' + result.reason)
  const start = formatTransitionTime(result.start ?? props.row.start),
    end = formatTransitionTime(result.end ?? props.row.end)
  return result.start !== undefined && Math.abs(result.start - props.row.start) > 0.001
    ? t('mixtape.studio.overlap.move', { start, end })
    : t('mixtape.studio.overlap.stop', { end })
})
const curves = computed(() => {
  const shape = fade.value
  if (shape === 'keep') return []
  return [true, false].map((out) =>
    Array.from({ length: 17 }, (_, i) => {
      const gain = overlapFadeGain(shape, out ? 1 - i / 16 : i / 16)
      return 2 + i * 3 + ',' + (17 - 14 * gain)
    }).join(' ')
  )
})
const quickBars = [2, 4, 8, 16, 32] as const
const halfBars = computed(() => Math.max(1, Math.round(current.value / 2)))
const doubleBars = computed(() => Math.min(128, Math.max(2, Math.round(current.value * 2))))
const canHalf = computed(
  () =>
    !props.locked &&
    !props.busy &&
    halfBars.value < current.value - 0.05 &&
    !props.preview(halfBars.value, fade.value).reason
)
const canDouble = computed(
  () =>
    !props.locked &&
    !props.busy &&
    doubleBars.value > current.value + 0.05 &&
    !props.preview(doubleBars.value, fade.value).reason
)
function applyQuickBars(n: number) {
  if (props.locked || props.busy) return
  mode.value = quickBars.includes(n as (typeof quickBars)[number]) ? String(n) : 'custom'
  if (mode.value === 'custom') custom.value = n
  const previewResult = props.preview(n, fade.value)
  if (!previewResult.reason) emit('apply', n, fade.value)
}
function apply() {
  if (valid.value && !model.value.reason && !props.busy) emit('apply', bars.value, fade.value)
}
function wheelCustomBars(event: WheelEvent) {
  if (props.locked || props.busy || !event.deltaY) return
  stepCustomBars(event.deltaY < 0 ? (event.shiftKey ? 4 : 1) : event.shiftKey ? -4 : -1)
}
function stepCustomBars(delta: number) {
  if (props.locked || props.busy) return
  const base = Number(custom.value)
  const safe = Number.isFinite(base) && base >= 1 ? Math.round(base) : 8
  custom.value = Math.max(1, Math.min(128, safe + delta))
}
function cycleOverlapFade() {
  if (props.locked || props.busy) return
  const validFades = overlapFades.filter((f) => f !== 'keep')
  const idx = validFades.indexOf(fade.value as (typeof validFades)[number])
  fade.value = validFades[(idx + 1) % validFades.length]
}
const overlapModes = ['current', '2', '4', '8', '16', '32', 'custom'] as const
function wheelOverlapMode(event: WheelEvent) {
  if (props.locked || props.busy || !event.deltaY) return
  const index = overlapModes.indexOf(mode.value as (typeof overlapModes)[number])
  if (index < 0) return
  const next = overlapModes[index + (event.deltaY > 0 ? 1 : -1)]
  if (next) mode.value = next
}
function wheelOverlapFade(event: WheelEvent) {
  if (props.locked || props.busy || !event.deltaY) return
  const index = overlapFades.indexOf(fade.value)
  if (index < 0) return
  const next = overlapFades[index + (event.deltaY > 0 ? 1 : -1)]
  if (next) fade.value = next
}
function wheelQuickBars(event: WheelEvent) {
  if (props.locked || props.busy) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  let nearestIdx = 0
  let bestDist = Infinity
  for (let i = 0; i < quickBars.length; i++) {
    const dist = Math.abs(quickBars[i] - current.value)
    if (dist < bestDist) {
      bestDist = dist
      nearestIdx = i
    }
  }
  const next =
    quickBars[Math.max(0, Math.min(quickBars.length - 1, nearestIdx + (delta > 0 ? 1 : -1)))]
  if (next && Math.abs(next - current.value) > 0.05) applyQuickBars(next)
}
function onCustomBarsKeydown(event: KeyboardEvent) {
  if (props.locked || props.busy || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Home') {
    event.preventDefault()
    custom.value = 8
  } else if (
    event.key === 'ArrowUp' ||
    event.key === 'ArrowDown' ||
    event.key === 'PageUp' ||
    event.key === 'PageDown'
  ) {
    event.preventDefault()
    const isPage = event.key === 'PageUp' || event.key === 'PageDown'
    const dir = event.key === 'ArrowUp' || event.key === 'PageUp' ? 1 : -1
    stepCustomBars(dir * (isPage ? 8 : event.shiftKey ? 4 : 1))
  }
}
function onOverlapKeydown(event: KeyboardEvent) {
  if (
    props.locked ||
    props.busy ||
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  )
    return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, select, textarea')) return
  if (/^[1-5]$/.test(event.key)) {
    const barsTarget = quickBars[Number(event.key) - 1]
    if (barsTarget) {
      event.preventDefault()
      applyQuickBars(barsTarget)
    }
    return
  }
  if ((event.code === 'BracketLeft' || event.key === '[') && canHalf.value) {
    event.preventDefault()
    applyQuickBars(halfBars.value)
  } else if ((event.code === 'BracketRight' || event.key === ']') && canDouble.value) {
    event.preventDefault()
    applyQuickBars(doubleBars.value)
  } else if (event.code === 'KeyF') {
    event.preventDefault()
    cycleOverlapFade()
  } else if (event.code === 'KeyO') {
    event.preventDefault()
    emit('toggleLoop', 'outgoing')
  } else if (event.code === 'KeyI') {
    event.preventDefault()
    emit('toggleLoop', 'incoming')
  } else if (event.key === '0' || event.code === 'KeyR') {
    event.preventDefault()
    mode.value = 'current'
  }
}
</script>
<template>
  <form class="overlap-controls" @submit.prevent="apply" @keydown="onOverlapKeydown">
    <label
      >{{ t('mixtape.studio.overlap.length') }}
      <select
        v-model="mode"
        data-overlap-length
        :disabled="locked || busy"
        @wheel.prevent="wheelOverlapMode"
      >
        <option value="current">{{ t('mixtape.studio.overlap.current', { n: current }) }}</option>
        <option v-for="n in [2, 4, 8, 16, 32]" :key="n" :value="String(n)">
          {{ t('mixtape.transitionSize.bars', { n }) }}
        </option>
        <option value="custom">{{ t('mixtape.studio.overlap.custom') }}</option>
      </select>
    </label>
    <input
      v-if="mode === 'custom'"
      v-model="custom"
      data-overlap-bars
      type="number"
      min="1"
      step="1"
      required
      :disabled="locked || busy"
      :aria-label="t('mixtape.studio.overlap.length')"
      @wheel.prevent="wheelCustomBars"
      @dblclick="!locked && !busy && (custom = 8)"
      @keydown="onCustomBarsKeydown"
    />
    <div
      class="quick-bars"
      role="group"
      :aria-label="t('mixtape.studio.overlap.length')"
      @wheel.prevent="wheelQuickBars"
    >
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="quick-bar-pill"
        data-overlap-half
        :disabled="!canHalf"
        :title="t('mixtape.studio.overlap.halfHint', { n: halfBars })"
        :aria-label="t('mixtape.studio.overlap.halfHint', { n: halfBars })"
        @click="applyQuickBars(halfBars)"
      >
        ½
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        v-for="n in quickBars"
        :key="n"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="quick-bar-pill"
        :data-overlap-quick="n"
        :aria-pressed="Math.abs(current - n) < 0.05"
        :disabled="locked || busy"
        :title="t('mixtape.studio.overlap.quickBarHint', { n })"
        :aria-label="t('mixtape.studio.overlap.quickBarHint', { n })"
        @click="applyQuickBars(n)"
      >
        {{ n }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="quick-bar-pill"
        data-overlap-double
        :disabled="!canDouble"
        :title="t('mixtape.studio.overlap.doubleHint', { n: doubleBars })"
        :aria-label="t('mixtape.studio.overlap.doubleHint', { n: doubleBars })"
        @click="applyQuickBars(doubleBars)"
      >
        2×
      </BubbleBoxTrigger>
    </div>
    <label
      >{{ t('mixtape.studio.overlap.fade') }}
      <select
        v-model="fade"
        data-overlap-fade
        :disabled="locked || busy"
        @wheel.prevent="wheelOverlapFade"
      >
        <option v-for="f in overlapFades" :key="f" :value="f">
          {{ t('mixtape.studio.overlap.' + f) }}
        </option>
      </select>
    </label>
    <svg
      v-if="curves.length"
      class="fade-preview"
      viewBox="0 0 52 20"
      aria-hidden="true"
      @click="cycleOverlapFade"
      @wheel.prevent="wheelOverlapFade"
    >
      <polyline
        v-for="(line, i) in curves"
        :key="i"
        :points="line"
        :class="{ 'deck-b': row.items[i].laneIndex === 1 }"
      />
    </svg>
    <button type="submit" data-overlap-apply :disabled="busy || !valid || !!model.reason">
      {{ t('mixtape.studio.overlap.apply') }}
    </button>
    <BubbleBoxTrigger
      v-if="canApplyAll && bars !== null && valid"
      tag="button"
      wrapper-tag="span"
      type="button"
      data-overlap-apply-all
      :disabled="busy || locked"
      :title="t('mixtape.studio.overlap.applyAllHint', { n: bars })"
      @click="bars !== null && emit('applyAll', bars, fade)"
    >
      {{ t('mixtape.studio.overlap.applyAll') }}
    </BubbleBoxTrigger>
    <div class="quick-bars" role="group" :aria-label="t('mixtape.studio.loopOutBtn')">
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="quick-bar-pill"
        data-transition-loop-out
        :aria-pressed="!!loopOutActive"
        :disabled="locked || busy"
        :title="t('mixtape.studio.loopOutHint')"
        @click="emit('toggleLoop', 'outgoing')"
      >
        {{ t('mixtape.studio.loopOutBtn') }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="quick-bar-pill"
        data-transition-loop-in
        :aria-pressed="!!loopInActive"
        :disabled="locked || busy"
        :title="t('mixtape.studio.loopInHint')"
        @click="emit('toggleLoop', 'incoming')"
      >
        {{ t('mixtape.studio.loopInBtn') }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        v-if="outgoingTail"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="quick-bar-pill"
        data-transition-mute-tail
        :aria-pressed="outgoingTail.muted"
        :disabled="locked || busy"
        :title="t('mixtape.studio.muteTailHint', { sec: outgoingTail.tailSec.toFixed(1) })"
        @click="emit('toggleMuteTail', outgoingTail)"
      >
        {{ t('mixtape.studio.muteTailBtn') }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        v-if="incomingIntro"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="quick-bar-pill"
        data-transition-mute-intro
        :aria-pressed="incomingIntro.muted"
        :disabled="locked || busy"
        :title="t('mixtape.studio.muteIntroHint', { sec: incomingIntro.tailSec.toFixed(1) })"
        @click="emit('toggleMuteIntro', incomingIntro)"
      >
        {{ t('mixtape.studio.muteIntroBtn') }}
      </BubbleBoxTrigger>
    </div>
    <slot />
    <output aria-live="polite">{{ message }}</output>
  </form>
</template>
<style scoped>
.overlap-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px 6px;
  font-size: 11px;
  color: var(--text-secondary);
  padding: 1px 0 4px;
  border-bottom: 1px solid var(--border);
}
.quick-bars {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.quick-bar-pill {
  min-width: 20px;
  padding: 0 4px;
  font-variant-numeric: tabular-nums;
  border-color: var(--border) !important;
}
.quick-bar-pill[aria-pressed='true'] {
  color: var(--studio-transition);
  border-color: var(--studio-transition) !important;
  background: color-mix(in srgb, var(--studio-transition) 14%, var(--bg-elev));
  font-weight: 600;
}
label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
select,
input,
button {
  box-sizing: border-box;
  height: 22px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text);
  font: inherit;
}
select,
button {
  cursor: pointer;
}
button {
  padding: 0 6px;
}
input {
  width: 58px;
  padding: 0 4px;
}
button:enabled {
  border-color: color-mix(in srgb, var(--studio-transition) 65%, var(--border));
}
button:enabled:hover {
  background: var(--hover);
}
:disabled {
  opacity: 0.52;
  cursor: default;
}
:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
}
.fade-preview {
  width: 40px;
  height: 18px;
  cursor: pointer;
}
@media (max-width: 1160px) {
  .fade-preview,
  .overlap-controls > output {
    display: none;
  }
}
polyline {
  fill: none;
  stroke: var(--studio-deck-a);
  stroke-width: 1.75;
}
.deck-b {
  stroke: var(--studio-deck-b);
}
output {
  font-variant-numeric: tabular-nums;
}
</style>
