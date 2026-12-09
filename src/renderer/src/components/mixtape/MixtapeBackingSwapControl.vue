<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import singleCheckbox from '../singleCheckbox.vue'
import { lastBackingSwapBeat } from '@shared/mixtapeBackingSwap'

const props = defineProps<{
  beats: number[]
  beat: number | null
  busy: boolean
  splitBass?: boolean
  optional?: boolean
  startLate?: boolean
}>()
const emit = defineEmits<{ change: [beat: number | null] }>()
const { t } = useI18n()
const max = computed(() => lastBackingSwapBeat(props.beats))
const draft = ref<number>()
watch(
  () => [props.beat, props.beats],
  () => {
    draft.value = undefined
  }
)
const shown = computed(() => draft.value ?? props.beat ?? 0)
const position = computed(() =>
  t('mixtape.libraryFit.swapPosition', {
    bar: Math.floor(shown.value / 4) + 1,
    beat: (shown.value % 4) + 1
  })
)
function commit(event: Event) {
  const value = (event.currentTarget as HTMLInputElement).valueAsNumber
  draft.value = undefined
  if (!props.busy && value !== props.beat) emit('change', value)
}
</script>
<template>
  <div class="backing-swap" @keydown.stop @pointerdown.stop>
    <bubbleBoxTrigger
      tag="span"
      :title="
        t(optional || splitBass ? 'mixtape.libraryFit.swapBassHint' : 'mixtape.libraryFit.swapHint')
      "
    >
      <singleCheckbox
        v-if="optional"
        size="compact"
        :model-value="beat !== null"
        :disabled="busy"
        @change="emit('change', $event ? (startLate ? max : 0) : null)"
      >
        {{ t('mixtape.libraryFit.swap') }}
      </singleCheckbox>
      <span v-else>{{ t('mixtape.libraryFit.swap') }}</span>
    </bubbleBoxTrigger>
    <template v-if="beat !== null">
      <input
        type="range"
        min="0"
        :max="max"
        step="1"
        :value="shown"
        :disabled="busy || max === 0"
        :aria-label="t('mixtape.libraryFit.swap')"
        :aria-valuetext="position"
        @input="draft = ($event.currentTarget as HTMLInputElement).valueAsNumber"
        @change="commit"
      />
      <output>{{ position }}</output>
    </template>
  </div>
</template>
<style scoped>
.backing-swap {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  color: var(--text-secondary);
  font: inherit;
}
.backing-swap :deep(.text) {
  color: inherit;
}
input {
  margin: 0;
  accent-color: var(--accent);
}
input[type='range'] {
  width: clamp(58px, 7vw, 100px);
  cursor: ew-resize;
}
output {
  font-variant-numeric: tabular-nums;
  color: var(--text);
}
</style>
