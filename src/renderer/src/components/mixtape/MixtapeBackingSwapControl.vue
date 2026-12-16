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
function wheelBeat(event: WheelEvent) {
  if (props.busy || max.value === 0 || props.beat === null || !event.deltaY) return
  const step = (event.shiftKey ? 4 : 1) * (event.deltaY < 0 ? 1 : -1)
  const next = Math.max(0, Math.min(max.value, props.beat + step))
  if (next !== props.beat) emit('change', next)
}
function resetBeat() {
  if (props.busy || props.beat === null) return
  const target = props.startLate ? max.value : 0
  if (target !== props.beat) emit('change', target)
}
function onRangeKeydown(event: KeyboardEvent) {
  if (props.busy || props.beat === null || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Home' || event.key === '0' || (!event.repeat && event.code === 'KeyR')) {
    event.preventDefault()
    resetBeat()
  } else if (event.key === 'End') {
    event.preventDefault()
    if (max.value !== props.beat) emit('change', max.value)
  } else if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']' ||
    event.key === 'PageUp' ||
    event.key === 'PageDown'
  ) {
    event.preventDefault()
    const dir =
      event.code === 'BracketRight' || event.key === ']' || event.key === 'PageUp' ? 1 : -1
    const next = Math.max(0, Math.min(max.value, props.beat + dir * 4))
    if (next !== props.beat) emit('change', next)
  } else if (props.optional && !event.shiftKey && !event.repeat && event.code === 'KeyM') {
    event.preventDefault()
    emit('change', null)
  }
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
        @wheel.prevent="wheelBeat"
        @dblclick="resetBeat"
        @keydown="onRangeKeydown"
      />
      <output @wheel.prevent="wheelBeat" @dblclick="resetBeat">{{ position }}</output>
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
  cursor: ew-resize;
}
</style>
