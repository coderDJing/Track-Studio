<script setup lang="ts">
import { computed } from 'vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import {
  CUE_ANCHORS,
  CUE_TEMPLATE_MAX_OFFSET,
  type CueAnchor,
  type CuePosition
} from '@shared/cueTemplates'

const props = defineProps<{ position: CuePosition; allowEach?: boolean; label: string }>()
const emit = defineEmits<{ change: [value: CuePosition] }>()

const single = (anchor: CueAnchor) => ['start', 'end', 'downbeat'].includes(anchor)
const anchors = computed(() =>
  CUE_ANCHORS.flatMap((anchor) => {
    const edges: CuePosition['edge'][] =
      single(anchor) || anchor === 'drop' ? ['start'] : ['start', 'end']
    return edges.map((edge) => ({
      anchor,
      edge,
      value: anchor + '/' + edge,
      label:
        single(anchor) || anchor === 'drop'
          ? t('cueEditor.anchor.' + anchor)
          : t(edge === 'start' ? 'cueEditor.anchor.sectionStart' : 'cueEditor.anchor.sectionEnd', {
              kind: anchor.toUpperCase()
            })
    }))
  })
)
const occurrences = computed(() => [
  { value: 1, label: '①' },
  { value: 2, label: '②' },
  { value: 3, label: '③' },
  { value: 'last', label: t('cueEditor.last') },
  ...(props.allowEach ? [{ value: 'each', label: t('cueEditor.each') }] : [])
])
const directions = computed(() => [
  { value: -1, label: t('cueEditor.before') },
  { value: 0, label: t('cueEditor.at') },
  { value: 1, label: t('cueEditor.after') }
])
const units = computed(() => [
  { value: 'bars', label: t('cueEditor.bars') },
  { value: 'beats', label: t('cueEditor.beats') }
])
function patch(change: Partial<CuePosition>) {
  emit('change', { ...props.position, ...change })
}
function selectAnchor(value: unknown) {
  const selected = anchors.value.find((option) => option.value === value)
  if (!selected) return
  const { anchor, edge } = selected
  patch({ anchor, edge, occurrence: single(anchor) ? 1 : props.position.occurrence })
}
function changeOccurrence(value: unknown) {
  if (
    value === 1 ||
    value === 2 ||
    value === 3 ||
    value === 'last' ||
    (props.allowEach && value === 'each')
  )
    patch({ occurrence: value })
}
function changeDirection(value: unknown) {
  if (value === -1 || value === 0 || value === 1)
    patch({ offset: value * (Math.abs(props.position.offset) || 16) })
}
function changeOffset(event: Event) {
  const el = event.target as HTMLInputElement
  if (el.value === '') return
  const amount = Math.min(CUE_TEMPLATE_MAX_OFFSET, Math.max(0, Math.round(el.valueAsNumber)))
  if (el.valueAsNumber !== amount) el.value = String(amount)
  patch({ offset: Math.sign(props.position.offset) * amount })
}
function restoreOffset(event: Event) {
  const el = event.target as HTMLInputElement
  el.value = String(Math.abs(props.position.offset))
}
function selectUnit(value: unknown) {
  if (value === 'bars' || value === 'beats') patch({ unit: value })
}
</script>

<template>
  <div class="reference">
    <BaseSelect
      size="compact"
      width="100%"
      :aria-label="label + ' ' + t('cueEditor.position')"
      :model-value="position.anchor + '/' + position.edge"
      :dropdown-min-width="185"
      :options="anchors"
      @change="selectAnchor"
    />
    <span v-if="!single(position.anchor)" class="occurrence">
      <BaseSelect
        size="compact"
        width="65px"
        :aria-label="label + ' ' + t('cueEditor.occurrence')"
        :model-value="position.occurrence"
        :options="occurrences"
        @change="changeOccurrence"
      />
    </span>
  </div>
  <div class="offset">
    <BaseSelect
      size="compact"
      width="100%"
      :aria-label="label + ' ' + t('cueEditor.offset')"
      :model-value="Math.sign(position.offset)"
      :options="directions"
      @change="changeDirection"
    />
    <BubbleBoxTrigger tag="span" :title="position.offset ? '' : t('cueEditor.at')">
      <input
        type="number"
        class="cue-input"
        min="0"
        :max="CUE_TEMPLATE_MAX_OFFSET"
        step="1"
        :aria-label="label + ' ' + t('cueEditor.offset')"
        :value="Math.abs(position.offset)"
        :disabled="position.offset === 0"
        @input="changeOffset"
        @blur="restoreOffset"
      />
    </BubbleBoxTrigger>
    <BaseSelect
      size="compact"
      width="100%"
      :aria-label="label + ' ' + t('cueEditor.unit')"
      :model-value="position.unit"
      :options="units"
      @change="selectUnit"
    />
  </div>
</template>

<style scoped>
.reference,
.offset {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.occurrence {
  flex-shrink: 0;
}
.offset {
  display: grid;
  grid-template-columns: minmax(63px, 1fr) 58px minmax(63px, 1fr);
}
.cue-input {
  width: 100%;
  padding-inline: 3px 0;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.cue-input:disabled {
  color: var(--text-weak);
  background: var(--bg-elev);
  pointer-events: none;
}
</style>
