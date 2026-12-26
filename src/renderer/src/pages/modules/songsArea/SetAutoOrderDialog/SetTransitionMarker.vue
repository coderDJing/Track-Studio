<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@renderer/utils/translate'
import type { SetTransition } from '@shared/setTransitions'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'

const props = defineProps<{ transition: SetTransition; active: boolean; disabled: boolean }>()
defineEmits<{ inspect: [] }>()
const reasons = computed(() =>
  props.transition.risks.map((key) => t('playlist.transition.labels.' + key))
)
const hint = computed(() =>
  [
    t('playlist.transition.examine', {
      from: props.transition.position,
      to: props.transition.position + 1
    }),
    ...reasons.value
  ].join(' · ')
)
</script>

<template>
  <bubbleBoxTrigger
    tag="button"
    wrapper-tag="span"
    type="button"
    class="set-transition-marker"
    :class="{ 'has-risk': reasons.length }"
    :aria-expanded="active"
    :aria-label="hint"
    :title="hint"
    :disabled="disabled"
    @click.stop="$emit('inspect')"
  >
    <template v-if="reasons.length"
      >{{ reasons[0] }}<span v-if="reasons.length > 1">+{{ reasons.length - 1 }}</span></template
    >
    <svg
      v-else
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.3"
      aria-hidden="true"
    >
      <path
        d="M2 10V8a6 6 0 0 1 12 0v2M2 9h3v5H3a1 1 0 0 1-1-1ZM14 9h-3v5h2a1 1 0 0 0 1-1Z"
        stroke-linejoin="round"
      />
    </svg>
  </bubbleBoxTrigger>
</template>
<style scoped lang="scss">
.set-transition-marker {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 0 4px;
  height: 23px;
  min-width: 32px;
  font-size: 11px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 4px;
  color: var(--text-weak);
  cursor: pointer;
  &.has-risk {
    color: color-mix(in srgb, var(--warning-text) 70%, var(--text));
    background: color-mix(in srgb, var(--warning-text) 11%, var(--bg));
    border-color: color-mix(in srgb, var(--warning-text) 32%, var(--border));
  }
  &:enabled:hover,
  &[aria-expanded='true'] {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, var(--bg));
    color: var(--accent-text);
  }
  &:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: 1px;
  }
}
</style>
