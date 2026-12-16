<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { supportsFxBands, type StudioTransitionEffect } from '@shared/mixtapeStudioTransitionFx'
import { stepFxBandMask, toggleFxBandBit } from '../../composables/mixtape/fxBandCycle'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{ effect: StudioTransitionEffect; bands: number; disabled?: boolean }>()
const emit = defineEmits<{ change: [mask: number | undefined] }>()
const { t } = useI18n()
const labels = [
  'mixtape.studio.fxBandLow',
  'mixtape.studio.fxBandMid',
  'mixtape.studio.fxBandHigh'
] as const
function change(bit: number, solo: boolean) {
  emit('change', toggleFxBandBit(props.bands, bit, solo))
}
function onWheel(event: WheelEvent) {
  if (props.disabled || !event.deltaY) return
  emit('change', stepFxBandMask(props.bands, event.deltaY > 0 ? 1 : -1))
}
function onKeydown(event: KeyboardEvent) {
  if (props.disabled || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === '0' || event.code === 'KeyA' || event.code === 'KeyR') {
    event.preventDefault()
    event.stopPropagation()
    emit('change', undefined)
    return
  }
  const letterBit =
    event.code === 'KeyL' ? 1 : event.code === 'KeyM' ? 2 : event.code === 'KeyH' ? 4 : 0
  if (letterBit) {
    event.preventDefault()
    event.stopPropagation()
    change(letterBit, event.shiftKey)
    return
  }
  const digit = Number.parseInt(event.code.replace('Digit', ''), 10)
  if (digit >= 1 && digit <= 3) {
    event.preventDefault()
    event.stopPropagation()
    change(1 << (digit - 1), event.shiftKey)
    return
  }
  if (!['ArrowLeft', 'ArrowRight', '[', ']', 'Home', 'End'].includes(event.key)) return
  const host = event.currentTarget as HTMLElement | null
  if (!host) return
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button[data-fx-band]:enabled')]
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
  <div v-if="supportsFxBands(effect)" class="bands" @wheel.prevent="onWheel" @keydown="onKeydown">
    <BubbleBoxTrigger
      v-for="(label, i) in labels"
      :key="label"
      tag="button"
      type="button"
      wrapper-tag="span"
      :title="t('mixtape.studio.fxBandHint', { band: t(label) })"
      :aria-pressed="!!(bands & (1 << i))"
      :disabled="disabled"
      :data-fx-band="i"
      @click="change(1 << i, $event.shiftKey)"
      @dblclick.stop="emit('change', undefined)"
    >
      {{ t(label) }}
    </BubbleBoxTrigger>
  </div>
</template>
<style scoped>
.bands {
  display: flex;
  gap: 1px;
  align-items: stretch;
}
:deep(button) {
  padding: 0;
  width: 21px;
  min-height: 16px;
  line-height: 1;
  color: var(--text-weak);
  border: 1px solid var(--border);
  background: var(--bg-elev);
  cursor: pointer;
  border-radius: 2px;
  font: inherit;
}
:deep(button[aria-pressed='true']) {
  color: var(--studio-sample);
  background: color-mix(in srgb, var(--studio-sample) 12%, var(--bg-elev));
  border-color: color-mix(in srgb, var(--studio-sample) 40%, var(--border));
}
:deep(button:focus-visible),
:deep(button:enabled:hover) {
  outline: 1px solid var(--studio-sample);
  outline-offset: -1px;
}
:deep(button:disabled) {
  opacity: 0.65;
  cursor: default;
}
</style>
