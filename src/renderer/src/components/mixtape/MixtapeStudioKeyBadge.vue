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
</script>

<template>
  <BubbleBoxTrigger
    v-if="editable"
    tag="button"
    wrapper-tag="span"
    wrapper-class="studio-clip-pitch-anchor"
    type="button"
    class="studio-key-badge studio-clip-pitch"
    :class="{ 'has-no-key': !camelot }"
    :style="camelot ? { '--studio-key-hue': hue } : undefined"
    :title="t('mixtape.trackPitch.open')"
    :aria-label="t('mixtape.trackPitch.open')"
    aria-haspopup="dialog"
    :aria-expanded="expanded ?? false"
    :disabled="disabled"
    @mousedown.stop
    @click.stop="emit('edit', $event)"
  >
    <span>{{ camelot ? musicalKey : '—' }}</span>
    <svg viewBox="0 0 10 10" aria-hidden="true"><path d="m2 4 3 3 3-3" /></svg>
  </BubbleBoxTrigger>
  <span v-else-if="camelot" class="studio-key-badge" :style="{ '--studio-key-hue': hue }">
    {{ musicalKey }}
  </span>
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
