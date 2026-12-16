<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { normalizeCamelotKey } from '@shared/keyDisplay'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  musicalKey: string
  editable?: boolean
  expanded?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ edit: [event: MouseEvent] }>()
const { t } = useI18n()
const camelot = computed(() => normalizeCamelotKey(props.musicalKey))
const hue = computed(() => (Number.parseInt(camelot.value, 10) * 30 + 210) % 360)
const staticBadgeHint = computed(() =>
  camelot.value && camelot.value !== props.musicalKey
    ? `${camelot.value} · ${props.musicalKey}`
    : props.musicalKey
)
function triggerEditFromKeyboard(event: KeyboardEvent) {
  if (props.disabled) return
  if (
    event.key === 'ArrowDown' ||
    event.key === 'ArrowUp' ||
    event.key === 'Enter' ||
    event.key === ' '
  ) {
    event.preventDefault()
    event.stopPropagation()
    const target = event.currentTarget as HTMLElement | null
    const rect = target?.getBoundingClientRect()
    const synth = new MouseEvent('click', {
      clientX: rect ? rect.left + rect.width / 2 : 0,
      clientY: rect ? rect.bottom : 0
    })
    Object.defineProperty(synth, 'currentTarget', { value: target })
    emit('edit', synth)
  }
}
</script>

<template>
  <BubbleBoxTrigger
    v-if="editable"
    tag="button"
    wrapper-tag="span"
    wrapper-class="studio-clip-pitch-anchor"
    type="button"
    class="studio-key-badge studio-clip-pitch"
    :data-key-camelot="camelot || undefined"
    :class="{ 'has-no-key': !camelot }"
    :style="camelot ? { '--studio-key-hue': hue } : undefined"
    :title="t('mixtape.trackPitch.open')"
    :aria-label="t('mixtape.trackPitch.open')"
    aria-haspopup="dialog"
    :aria-expanded="expanded ?? false"
    :disabled="disabled"
    @mousedown.stop
    @click.stop="emit('edit', $event)"
    @keydown="triggerEditFromKeyboard"
  >
    <span>{{ camelot ? musicalKey : '—' }}</span>
    <svg viewBox="0 0 10 10" aria-hidden="true"><path d="m2 4 3 3 3-3" /></svg>
  </BubbleBoxTrigger>
  <BubbleBoxTrigger
    v-else-if="camelot"
    tag="span"
    class="studio-key-badge"
    :style="{ '--studio-key-hue': hue }"
    :title="staticBadgeHint"
  >
    {{ musicalKey }}
  </BubbleBoxTrigger>
</template>

<style scoped>
.studio-key-badge {
  flex: none;
  min-width: 25px;
  box-sizing: border-box;
  padding: 0 4px;
  border-radius: 3px;
  background: hsl(var(--studio-key-hue) 60% 71%);
  color: #141719;
  font-size: 10px;
  font-weight: 600;
  line-height: 15px;
  text-align: center;
}
.studio-clip-pitch-anchor {
  flex: none;
  pointer-events: auto;
}
.studio-clip-pitch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding-inline: 3px;
  border: 0;
  font-family: inherit;
  cursor: pointer;
}
.studio-clip-pitch.has-no-key {
  background: var(--bg);
  color: var(--text);
}
.studio-clip-pitch:enabled:hover,
.studio-clip-pitch[aria-expanded='true'] {
  box-shadow: inset 0 0 0 1px currentColor;
}
.studio-clip-pitch:focus-visible {
  outline: 1px solid var(--text);
  outline-offset: 1px;
}
.studio-clip-pitch:disabled {
  opacity: 0.55;
  cursor: default;
}
.studio-clip-pitch svg {
  width: 8px;
  height: 8px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.3;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
