<script setup lang="ts">
import { computed } from 'vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import type { useStudioListening } from '../../composables/mixtape/useStudioListening'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import type { useMixtape } from '../../composables/useMixtape'

const { mix, studio, listening, pending, reviewDisabled } = defineProps<{
  mix: ReturnType<typeof useMixtape>
  studio: ReturnType<typeof useMixtapeStudioUi>
  listening: ReturnType<typeof useStudioListening>
  pending: boolean
  reviewDisabled: boolean
}>()
const { t } = mix
const { solo, target, blocked, canCycle } = listening
const { reviewing, activeIndex, studioRows } = studio
const soloHint = computed(() =>
  solo.value
    ? t('mixtape.studio.returnMix')
    : t('mixtape.studio.soloTrack') +
      (target.value ? ' · ' + mix.resolveTrackTitle(target.value.item.track) : '')
)
const reviewHint = computed(() =>
  t(reviewing.value ? 'mixtape.studio.reviewStop' : 'mixtape.studio.reviewHint')
)
function onSoloWheel(event: WheelEvent) {
  if (blocked.value || !event.deltaY) return
  if (!solo.value) {
    listening.toggle()
    return
  }
  if (canCycle.value) listening.cycle()
}
function onReviewWheel(event: WheelEvent) {
  if (!studioRows.value.length || (reviewDisabled && !reviewing.value)) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const next =
    delta > 0
      ? (studio.nextStudioTransition.value ??
        (!studio.studioTransition.value ? studioRows.value[0] : undefined))
      : (studio.previousStudioTransition.value ??
        (!studio.studioTransition.value ? studioRows.value.at(-1) : undefined))
  if (next) studio.selectStudioTransition(next)
}
function onListeningKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  const forward = event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
  const backward = event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '['
  if (!forward && !backward && event.key !== 'Home' && event.key !== 'End') return
  const host = event.currentTarget as HTMLElement | null
  if (!host) return
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button:enabled')]
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (idx < 0 || buttons.length < 2) return
  event.preventDefault()
  event.stopPropagation()
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : (idx + (forward ? 1 : -1) + buttons.length) % buttons.length
  buttons[nextIdx]?.focus({ preventScroll: true })
}
</script>
<template>
  <div class="studio-listening" :aria-busy="pending" @keydown="onListeningKeydown">
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="track-solo"
      :title="soloHint"
      :aria-label="soloHint"
      shortcut="S"
      :aria-pressed="!!solo"
      :disabled="blocked"
      @click="listening.toggle"
      @wheel.prevent="onSoloWheel"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2 10V8a6 6 0 0 1 12 0v2M2 9h3v5H3q-1 0-1-1ZM14 9h-3v5h2q1 0 1-1Z" />
      </svg>
      <span v-if="solo">{{ target?.item.track.mixOrder }}</span>
      <span v-else class="wide">{{ t('mixtape.studio.soloShort') }}</span>
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="track-next"
      :title="t('mixtape.studio.cycleSolo')"
      :aria-label="t('mixtape.studio.cycleSolo')"
      shortcut="Shift+S"
      :disabled="blocked || !canCycle"
      @click="listening.cycle"
      @wheel.prevent="onSoloWheel"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="track-bypass"
      :title="t('mixtape.studio.bypassHint')"
      :aria-label="t('mixtape.studio.bypassHint')"
      shortcut="A"
      :aria-pressed="!!solo?.dry"
      :disabled="blocked"
      @click="listening.bypass"
    >
      {{ t('mixtape.studio.bypassShort') }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="transition-review"
      :title="reviewHint"
      :aria-label="reviewHint"
      :aria-pressed="reviewing"
      :disabled="!reviewing && (!studioRows.length || reviewDisabled)"
      @click="studio.toggleReview"
      @wheel.prevent="onReviewWheel"
    >
      <svg v-if="!reviewing" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2 3h12M2 7h5M2 11h4M10 7l5 3.5-5 3.5Z" />
      </svg>
      <template v-if="reviewing">■ {{ activeIndex + 1 }}/{{ studioRows.length }}</template>
      <span v-else class="wide">{{ t('mixtape.studio.reviewShort') }}</span>
    </BubbleBoxTrigger>
  </div>
</template>
<style scoped>
.studio-listening {
  display: flex;
  align-items: center;
  gap: 2px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.studio-listening button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  height: 23px;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  cursor: pointer;
  font: inherit;
  font-size: 11px;
}
.studio-listening button.track-next {
  padding: 0 1px;
}
.studio-listening button.transition-review {
  margin-inline-start: 3px;
}
.studio-listening button:disabled {
  opacity: 0.45;
  cursor: default;
}
.studio-listening button:enabled:hover {
  background: var(--hover);
}
.studio-listening button:focus-visible {
  outline: 1px solid var(--studio-amber);
  outline-offset: 1px;
}
.studio-listening button[aria-pressed='true'] {
  border-color: var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 25%, var(--bg));
}
.studio-listening[aria-busy='true'] .track-solo {
  border-style: dashed;
}
svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linejoin: round;
  stroke-linecap: round;
}
@media (min-width: 741px) and (max-width: 1200px) {
  .wide {
    display: none;
  }
}
</style>
