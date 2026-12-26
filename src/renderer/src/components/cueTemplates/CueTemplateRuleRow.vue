<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import ColorPicker from '@renderer/components/ColorPicker.vue'
import SingleCheckbox from '@renderer/components/singleCheckbox.vue'
import { t } from '@renderer/utils/translate'
import { formatCueTime } from '@shared/cuePosition'
import type { CuePreviewRow } from '@shared/cueGenerator'
import { resolveSongHotCueLabel, resolveSongHotCueDisplayColor } from '@shared/hotCues'
import {
  CUE_LOOP_BEATS,
  CUE_TEMPLATE_MAX_NAME,
  createCuePosition,
  type CueRule
} from '@shared/cueTemplates'
import CuePositionFields from './CuePositionFields.vue'

const props = defineProps<{
  rule: CueRule
  index: number
  memory: boolean
  expanded: boolean
  rows: CuePreviewRow[]
}>()
const emit = defineEmits<{
  change: [rule: CueRule]
  remove: []
  expand: []
  highlight: [index: number | null]
}>()

const label = computed(() =>
  props.memory ? 'M' + (props.index + 1) : resolveSongHotCueLabel(props.index)
)
const swatches = [
  '#20c997',
  '#2f80ed',
  '#9b51e0',
  '#eb5757',
  '#f2c94c',
  '#f2994a',
  '#ff6b9a',
  '#56ccf2'
]
const fixedColor = computed(() => !props.memory && !!props.rule.loopBeats)
const badgeColor = computed(() =>
  fixedColor.value
    ? resolveSongHotCueDisplayColor({ slot: props.index, sec: 0, isLoop: true })
    : props.rule.color
)
const popularLoops = [4, 8, 16, 32, 64]
const loopSizes = [...popularLoops, ...CUE_LOOP_BEATS.filter((n) => !popularLoops.includes(n))]
const loopOptions = computed(() => [
  { value: 0, label: 'Cue' },
  ...loopSizes.map((beats) => ({
    value: beats,
    label: t('cueEditor.loop', { count: beats < 1 ? '1/' + 1 / beats : beats })
  }))
])
const namingOptions = computed(() => [
  { value: 'default', label: t('cueEditor.defaultName') },
  { value: 'auto', label: t('cueEditor.autoName') },
  { value: 'custom', label: t('cueEditor.customName') }
])
const ready = computed(() => props.rows.filter((row) => row.status === 'ready'))
const usedFallback = computed(() => ready.value.some((row) => row.usedFallback))
const hasSkips = computed(() => props.rows.some((row) => row.status === 'skipped'))
const previewText = computed(() => {
  if (!props.rule.enabled) return t('cueEditor.notEnabled')
  if (ready.value.length > 1) return t('cueEditor.points', { count: ready.value.length })
  if (ready.value.length) return formatCueTime(ready.value[0].sec)
  const reason = props.rows[0]?.reason
  return reason ? t('cueEditor.skip.' + reason) : '—'
})
const previewHint = computed(() =>
  props.rows
    .map((row) =>
      [
        row.reason ? t('cueEditor.skip.' + row.reason) : formatCueTime(row.sec),
        row.hotCue?.comment || row.memoryCue?.comment,
        row.usedFallback ? t('cueEditor.usedFallback') : ''
      ]
        .filter(Boolean)
        .join(' · ')
    )
    .join('\n')
)
const details = useTemplateRef<HTMLDivElement>('details')
watch(
  () => props.expanded,
  async (expanded) => {
    if (expanded) {
      await nextTick()
      details.value?.scrollIntoView({ block: 'nearest' })
    }
  }
)

const patch = (update: Partial<CueRule>) => emit('change', { ...props.rule, ...update })
function toggleFallback(value: boolean) {
  patch({
    fallback: value ? { ...createCuePosition('end'), offset: -32 } : undefined
  })
}
function rename(value: unknown) {
  if (value === 'custom' || value === 'default' || value === 'auto') patch({ naming: value })
}
function changeType(value: unknown) {
  if (typeof value === 'number') patch({ loopBeats: value || undefined, enabled: true })
}
</script>

<template>
  <div
    class="rule"
    :class="{ expanded }"
    @mouseenter="emit('highlight', index)"
    @mouseleave="emit('highlight', null)"
    @focusin="emit('highlight', index)"
    @focusout="emit('highlight', null)"
  >
    <div class="rule-grid">
      <SingleCheckbox
        size="compact"
        :model-value="rule.enabled"
        :aria-label="t('cueEditor.enabled', { key: label })"
        @change="(enabled) => patch({ enabled })"
      />
      <BubbleBoxTrigger
        tag="button"
        type="button"
        class="slot"
        :aria-expanded="expanded"
        :title="t('cueEditor.colorHint', { key: label })"
        @click="emit('expand')"
      >
        <span class="chip" :style="{ backgroundColor: badgeColor }"></span>
        {{ label }}
      </BubbleBoxTrigger>
      <CuePositionFields
        :position="rule.position"
        :allow-each="memory"
        :label="label"
        @change="(position) => patch({ position, enabled: true })"
      />
      <BaseSelect
        size="compact"
        width="100%"
        :options="loopOptions"
        :model-value="rule.loopBeats || 0"
        :dropdown-min-width="150"
        :aria-label="label + ' ' + t('cueEditor.kind')"
        @change="changeType"
      />
      <BubbleBoxTrigger
        class="result"
        :title="previewHint"
        :class="{ warning: hasSkips, disabled: !rule.enabled }"
      >
        <span v-if="usedFallback" class="alternate" :aria-label="t('cueEditor.usedFallback')"
          >↪</span
        >
        <span v-if="ready.length && hasSkips">⚠</span>
        {{ previewText }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="icon"
        :aria-expanded="expanded"
        :class="{ marked: rule.fallback }"
        :title="t('cueEditor.advanced', { key: label })"
        :aria-label="t('cueEditor.advanced', { key: label })"
        @click="emit('expand')"
      >
        <svg
          viewBox="0 0 16 16"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.3"
          aria-hidden="true"
        >
          <path d="M1 4h6m3 0h5M1 12h3m3 0h8" />
          <circle cx="8.5" cy="4" r="1.8" />
          <circle cx="5.5" cy="12" r="1.8" />
        </svg>
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        v-if="memory"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="icon"
        :aria-label="t('cueEditor.removeRule', { key: label })"
        :title="t('cueEditor.removeRule', { key: label })"
        @click="emit('remove')"
        >×</BubbleBoxTrigger
      >
    </div>
    <div v-if="expanded" ref="details" class="details">
      <div class="field-line">
        <span>{{ t('cueEditor.naming') }}</span>
        <BaseSelect
          size="compact"
          width="110px"
          :options="namingOptions"
          :model-value="rule.naming"
          :aria-label="t('cueEditor.naming')"
          @change="rename"
        />
        <input
          v-if="rule.naming === 'custom'"
          class="cue-input"
          :value="rule.name"
          :maxlength="CUE_TEMPLATE_MAX_NAME"
          :aria-label="t('cueEditor.cueName')"
          :placeholder="t('cueEditor.cueName')"
          @input="patch({ name: ($event.target as HTMLInputElement).value })"
        />
        <span v-else-if="rule.naming === 'auto'">{{
          ready[0]?.hotCue?.comment || ready[0]?.memoryCue?.comment
        }}</span>
        <span class="color-label">{{ t('cueEditor.color') }}</span>
        <span v-if="fixedColor">{{ t('cueEditor.hotLoopColor') }}</span>
        <template v-else>
          <BubbleBoxTrigger
            v-for="color in swatches"
            :key="color"
            tag="button"
            wrapper-tag="span"
            type="button"
            class="swatch"
            :aria-pressed="rule.color === color"
            :aria-label="color"
            :title="color"
            :style="{ backgroundColor: color }"
            @click="patch({ color })"
          />
          <BubbleBoxTrigger :title="t('cueEditor.colorHint', { key: label })">
            <ColorPicker
              :model-value="rule.color"
              @update:model-value="(color) => patch({ color })"
            />
          </BubbleBoxTrigger>
        </template>
      </div>
      <div class="field-line">
        <span>{{ t('cueEditor.quickOffsets') }}</span>
        <button
          v-for="n in [-64, -32, -16, -8, -4, -2, -1, 0, 1, 2, 4, 8, 16, 32, 64]"
          :key="n"
          type="button"
          :aria-pressed="rule.position.offset === n"
          @click="patch({ position: { ...rule.position, offset: n }, enabled: true })"
        >
          {{ n > 0 ? '+' : '' }}{{ n === 0 ? t('cueEditor.at') : n }}
        </button>
        <span>{{ t('cueEditor.' + rule.position.unit) }}</span>
      </div>
      <div class="alternate-fields">
        <BubbleBoxTrigger :title="t('cueEditor.fallbackHint')">
          <SingleCheckbox size="compact" :model-value="!!rule.fallback" @change="toggleFallback">
            {{ t('cueEditor.fallback') }}
          </SingleCheckbox>
        </BubbleBoxTrigger>
        <CuePositionFields
          v-if="rule.fallback"
          :position="rule.fallback"
          :label="label + ' ' + t('cueEditor.fallback')"
          @change="(fallback) => patch({ fallback })"
        />
        <span v-else class="hint">{{ t('cueEditor.fallbackHint') }}</span>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.rule {
  border-bottom: 1px solid var(--border);
  &:hover,
  &:focus-within {
    background: var(--hover);
  }
  &.expanded {
    background: color-mix(in srgb, var(--accent) 6%, var(--bg));
    box-shadow: inset 2px 0 var(--accent);
  }
}
.slot,
.icon,
.field-line button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font: inherit;
  padding: 0;
  height: 24px;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: var(--text);
  cursor: pointer;
  &:hover,
  &[aria-expanded='true'],
  &[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--bg-elev);
  }
}
.slot {
  justify-content: flex-start;
  gap: 5px;
  color: var(--text-bright);
  font-weight: 600;
  padding-inline: 3px;
}
.chip {
  border-radius: 2px;
  width: 12px;
  height: 16px;
}
.icon {
  width: 24px;
  color: var(--text-weak);
  font-size: 16px;
  &.marked {
    color: var(--accent-text);
  }
}
.result {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: right;
  font-variant-numeric: tabular-nums;
  &.disabled {
    color: var(--text-weak);
  }
  &.warning {
    color: color-mix(in srgb, var(--warning-text) 65%, var(--text));
  }
}
.alternate {
  color: var(--accent-text);
}
.details {
  display: grid;
  padding: 6px 18px 12px 35px;
  gap: 10px;
}
.field-line {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  .color-label {
    margin-left: auto;
  }
  button {
    border-color: var(--border-strong);
    padding-inline: 5px;
    min-width: 28px;
    height: 22px;
    background: var(--vscode-btn-bg);
    &[aria-pressed='true'] {
      color: var(--accent-text);
    }
  }
  button.swatch {
    width: 19px;
    min-width: 19px;
    height: 19px;
    padding: 0;
    border: none;
    &[aria-pressed='true'] {
      outline: 1px solid var(--text);
      outline-offset: 2px;
    }
  }
}
.alternate-fields {
  display: grid;
  align-items: center;
  grid-template-columns: 106px 252px 214px;
  gap: 6px;
  min-height: 24px;
}
.hint {
  grid-column: 2 / -1;
  color: var(--text-weak);
}
</style>
