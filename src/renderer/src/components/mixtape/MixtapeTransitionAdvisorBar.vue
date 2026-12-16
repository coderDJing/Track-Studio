<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { StudioTransitionPreset } from '../../composables/mixtape/clubCraftTransitionPresets'
import type { TransitionPrescription } from '../../composables/mixtape/studioTransitionAdvisor'

const props = defineProps<{
  prescriptions: readonly TransitionPrescription[]
  activePreset: StudioTransitionPreset | null
  disabled: boolean
}>()

const emit = defineEmits<{
  apply: [prescription: TransitionPrescription, presetOnly: boolean]
}>()

const { t } = useI18n()

function onAdvisorKeydown(event: KeyboardEvent) {
  if (props.disabled || event.ctrlKey || event.metaKey || event.altKey) return
  if (!event.shiftKey && /^[1-3]$/.test(event.key)) {
    const rec = props.prescriptions[Number(event.key) - 1]
    if (rec) {
      event.preventDefault()
      event.stopPropagation()
      emit('apply', rec, false)
    }
    return
  }
  if (!['ArrowLeft', 'ArrowRight', '[', ']', 'Home', 'End'].includes(event.key)) return
  const host = event.currentTarget as HTMLElement | null
  if (!host) return
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button.advisor-chip:enabled')]
  if (buttons.length < 2) return
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  event.preventDefault()
  event.stopPropagation()
  const forward = event.key === 'ArrowRight' || event.key === ']'
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : ((idx < 0 ? 0 : idx) + (forward ? 1 : -1) + buttons.length) % buttons.length
  buttons[nextIdx]?.focus({ preventScroll: true })
}
</script>

<template>
  <div
    v-if="prescriptions.length"
    class="transition-advisor"
    role="group"
    data-transition-advisor
    :aria-label="t('mixtape.studio.advisor.label')"
    @keydown="onAdvisorKeydown"
  >
    <span class="advisor-label">★ {{ t('mixtape.studio.advisor.label') }}</span>
    <BubbleBoxTrigger
      v-for="(rec, idx) in prescriptions"
      :key="rec.preset"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="advisor-chip"
      :class="{ 'is-top': idx === 0 }"
      :data-advisor-preset="rec.preset"
      :aria-pressed="activePreset === rec.preset"
      :disabled="disabled"
      :title="
        t('mixtape.studio.advisor.reason_' + rec.reason, {
          preset: t('mixtape.audition.' + rec.preset),
          bars: rec.bars
        })
      "
      @click="emit('apply', rec, $event.shiftKey)"
    >
      <span class="advisor-chip__name">{{ t('mixtape.audition.' + rec.preset) }}</span>
      <em class="advisor-chip__bars">{{ t('mixtape.transitionSize.bars', { n: rec.bars }) }}</em>
    </BubbleBoxTrigger>
  </div>
</template>

<style scoped>
.transition-advisor {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
}
.advisor-label {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--studio-amber);
  white-space: nowrap;
  margin-inline-end: 2px;
}
.advisor-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 20px;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.advisor-chip.is-top {
  border-color: color-mix(in srgb, var(--studio-amber) 48%, var(--border));
}
.advisor-chip:hover:enabled {
  border-color: var(--studio-amber);
  background: var(--hover);
}
.advisor-chip[aria-pressed='true'] {
  border-color: var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 18%, var(--bg-elev));
}
.advisor-chip__bars {
  font-style: normal;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}
</style>
