<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import { formatPitchOffset, MAX_PITCH_SEMITONES } from '@shared/keyDisplay'
import { t } from '@renderer/utils/translate'

const props = defineProps<{
  resultKey: string
  amount: number
  held: boolean
  disabled: boolean
  expanded: boolean
  panelId: string
}>()
const emit = defineEmits<{
  step: [direction: -1 | 1]
  toggle: []
}>()
const stepsRef = useTemplateRef<HTMLElement>('stepsRef')
const handleStep = async (direction: -1 | 1, event: Event) => {
  const button = event.currentTarget instanceof HTMLButtonElement ? event.currentTarget : null
  const wasFocused =
    typeof document !== 'undefined' && button !== null && document.activeElement === button
  emit('step', direction)
  if (!wasFocused) return
  await nextTick()
  if (
    button.disabled &&
    !props.disabled &&
    (document.activeElement === document.body || document.activeElement === null)
  ) {
    stepsRef.value
      ?.querySelector<HTMLButtonElement>('.edit-pitch__readout:not(:disabled)')
      ?.focus({ preventScroll: true })
  }
}
const offset = computed(() => formatPitchOffset(props.held ? 0 : props.amount))
const optionsLabel = computed(() =>
  [
    t('horizontalBrowse.pitchOptions'),
    props.resultKey,
    t('horizontalBrowse.pitchAmount', { n: offset.value })
  ]
    .filter(Boolean)
    .join(' · ')
)
</script>

<template>
  <span class="edit-pitch" role="group" :aria-label="t('horizontalBrowse.pitch')">
    <span class="edit-pitch__label" aria-hidden="true">{{ t('horizontalBrowse.pitch') }}</span>
    <span ref="stepsRef" class="edit-pitch__steps" data-native-space-activation>
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="edit-pitch__step"
        :disabled="disabled || amount <= -MAX_PITCH_SEMITONES"
        :title="t('horizontalBrowse.pitchDown')"
        :aria-label="t('horizontalBrowse.pitchDown')"
        @click.stop="handleStep(-1, $event)"
        >−</bubbleBoxTrigger
      >
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="edit-pitch__readout"
        :class="{ 'is-shifted': amount !== 0 && !held }"
        :disabled="disabled"
        :title="expanded ? '' : t('horizontalBrowse.pitchOptions')"
        :aria-label="optionsLabel"
        aria-live="polite"
        aria-haspopup="dialog"
        :aria-controls="expanded ? panelId : undefined"
        :aria-expanded="expanded"
        @click.stop="emit('toggle')"
      >
        <strong>{{ resultKey || '—' }}</strong>
        <small>{{ offset }}</small>
        <i aria-hidden="true" />
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="edit-pitch__step"
        :disabled="disabled || amount >= MAX_PITCH_SEMITONES"
        :title="t('horizontalBrowse.pitchUp')"
        :aria-label="t('horizontalBrowse.pitchUp')"
        @click.stop="handleStep(1, $event)"
        >+</bubbleBoxTrigger
      >
    </span>
  </span>
</template>

<style scoped lang="scss">
.edit-pitch {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  white-space: nowrap;
  --edit-pitch-accent: color-mix(in srgb, var(--accent) 64%, var(--text));
}
.edit-pitch__label {
  color: var(--text-weak);
  font-size: 11px;
}
.edit-pitch__steps {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--shell-border, var(--border));
  border-radius: 5px;
  background: color-mix(in srgb, var(--bg-elev) 55%, var(--bg));
}
.edit-pitch__step,
.edit-pitch__readout {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  vertical-align: middle;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.edit-pitch__step {
  width: 25px;
  font-size: 15px;
}
.edit-pitch__readout {
  position: relative;
  gap: 5px;
  width: 70px;
  font-variant-numeric: tabular-nums;
}
.edit-pitch__readout::before,
.edit-pitch__readout::after {
  position: absolute;
  inset-block: 6px;
  width: 1px;
  background: var(--border);
  content: '';
}
.edit-pitch__readout::before {
  left: 0;
}
.edit-pitch__readout::after {
  right: 0;
}
.edit-pitch__readout strong {
  font-size: 13px;
}
.edit-pitch__readout small {
  color: var(--text-weak);
  font-size: 10px;
}
.edit-pitch__readout.is-shifted small {
  color: var(--edit-pitch-accent);
  font-weight: 650;
}
.edit-pitch__readout i {
  width: 4px;
  height: 4px;
  margin-left: 1px;
  border: solid var(--text-weak);
  border-width: 0 1px 1px 0;
  transform: translateY(-1px) rotate(45deg);
}
.edit-pitch__readout[aria-expanded='true'] i {
  transform: translateY(1px) rotate(225deg);
}
.edit-pitch button:hover:not(:disabled),
.edit-pitch__readout[aria-expanded='true'] {
  background: color-mix(in srgb, var(--text) 8%, transparent);
}
.edit-pitch button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.edit-pitch button:disabled {
  opacity: 0.42;
  cursor: default;
}
</style>
