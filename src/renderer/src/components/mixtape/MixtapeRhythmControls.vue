<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  rhythmFields,
  rhythmShapes,
  supportsShape,
  type RhythmField
} from '@shared/mixtapeRhythmFx'
import type { useTransitionRhythm } from '@renderer/composables/mixtape/useTransitionRhythm'
import BaseSelect from '../BaseSelect.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  rhythm: ReturnType<typeof useTransitionRhythm>
  disabled: boolean
}>()
const { rhythm } = props
const sides = ['outgoing', 'incoming'] as const
function selectSide(side: (typeof sides)[number]) {
  rhythm.side.value = side
}
function onSideWheel(event: WheelEvent) {
  if (props.disabled) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  selectSide(delta > 0 ? 'incoming' : 'outgoing')
}
function setShape(field: RhythmField, shape: unknown) {
  const range = props.rhythm.active(field)
  if (range && supportsShape(field, shape)) void props.rhythm.set(field, range.amount, shape)
}
function onShapeWheel(field: RhythmField, event: WheelEvent) {
  if (props.disabled || !props.rhythm.active(field)) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const list = rhythmShapes[field]
  const cur = props.rhythm.active(field)?.shape ?? list[0]
  const idx = list.indexOf(cur as never)
  if (idx < 0) return
  const next = list[Math.max(0, Math.min(list.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next !== cur) setShape(field, next)
}
const { t } = useI18n()
const draft = ref<Partial<Record<RhythmField, number>>>({})
const value = (field: RhythmField) =>
  draft.value[field] ?? Math.round((props.rhythm.active(field)?.amount ?? 0) * 100)
async function commit(field: RhythmField, event: Event) {
  const n = Number((event.target as HTMLInputElement).value)
  try {
    await props.rhythm.set(field, n / 100)
  } finally {
    delete draft.value[field]
  }
}
function isFieldDisabled(field: RhythmField) {
  return (
    props.disabled ||
    (field === 'pumpRanges' && !props.rhythm.onBeat.value && !props.rhythm.active(field))
  )
}
function handleFieldWheel(field: RhythmField, event: WheelEvent) {
  if (isFieldDisabled(field)) return
  const step = event.shiftKey ? 1 : 5
  const next = Math.max(0, Math.min(100, value(field) + (event.deltaY < 0 ? step : -step)))
  if (next === value(field)) return
  delete draft.value[field]
  void props.rhythm.set(field, next / 100)
}
function resetField(field: RhythmField) {
  if (isFieldDisabled(field) || value(field) === 0) return
  delete draft.value[field]
  void props.rhythm.set(field, 0)
}
function resetAllFields() {
  if (props.disabled) return
  for (const field of rhythmFields) {
    if (!isFieldDisabled(field) && value(field) !== 0) {
      delete draft.value[field]
      void props.rhythm.set(field, 0)
    }
  }
}
function onFieldInputKeydown(field: RhythmField, event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (event.shiftKey && !event.repeat && event.code === 'KeyR') {
    event.preventDefault()
    resetAllFields()
    return
  }
  if (
    !event.shiftKey &&
    !event.repeat &&
    (event.key === 'Home' || event.key === '0' || event.code === 'KeyR')
  ) {
    event.preventDefault()
    resetField(field)
  } else if (!event.shiftKey && !event.repeat && event.key === 'End') {
    if (isFieldDisabled(field) || value(field) === 100) return
    event.preventDefault()
    delete draft.value[field]
    void props.rhythm.set(field, 1)
  } else if (!event.shiftKey && !event.repeat && event.code === 'KeyM') {
    if (isFieldDisabled(field)) return
    event.preventDefault()
    delete draft.value[field]
    void props.rhythm.set(field, value(field) === 0 ? 0.5 : 0)
  } else if (event.key === 'PageUp' || event.key === 'PageDown') {
    if (isFieldDisabled(field)) return
    event.preventDefault()
    const next = Math.max(0, Math.min(100, value(field) + (event.key === 'PageUp' ? 20 : -20)))
    if (next !== value(field)) {
      delete draft.value[field]
      void props.rhythm.set(field, next / 100)
    }
  } else if (
    !event.shiftKey &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    const host = (event.currentTarget as HTMLElement | null)?.closest('.rhythm-controls')
    const sliders = host
      ? [...host.querySelectorAll<HTMLInputElement>('input[type="range"]:enabled')]
      : []
    const idx = sliders.indexOf(event.currentTarget as HTMLInputElement)
    const dir = event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    const nextSlider = sliders[(idx + dir + sliders.length) % sliders.length]
    if (idx >= 0 && nextSlider && sliders.length > 1) {
      event.preventDefault()
      nextSlider.focus({ preventScroll: true })
    }
  }
}
function onControlsKeydown(event: KeyboardEvent) {
  if (props.disabled || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (event.target instanceof Element && event.target.closest('input, select, textarea')) return
  if (!event.repeat && (event.key === '0' || event.code === 'KeyR')) {
    event.preventDefault()
    resetAllFields()
  } else if (!event.repeat && event.code === 'KeyA') {
    event.preventDefault()
    selectSide('outgoing')
  } else if (!event.repeat && event.code === 'KeyB') {
    event.preventDefault()
    selectSide('incoming')
  } else if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    selectSide(event.code === 'BracketRight' || event.key === ']' ? 'incoming' : 'outgoing')
  }
}
</script>
<template>
  <div
    class="rhythm-controls"
    role="group"
    :aria-label="t('mixtape.rhythmFx.label')"
    @keydown="onControlsKeydown"
  >
    <div class="rhythm-sides" @wheel.prevent="onSideWheel">
      <button
        v-for="(side, i) in sides"
        :key="side"
        type="button"
        :aria-pressed="rhythm.side.value === side"
        :disabled="disabled"
        @click="selectSide(side)"
      >
        {{ i === 0 ? 'A' : 'B' }} · {{ t('mixtape.rhythmFx.' + side) }}
      </button>
    </div>
    <div v-for="field in rhythmFields" :key="field" class="rhythm-control">
      <BubbleBoxTrigger
        tag="span"
        :title="t('mixtape.rhythmFx.' + field + 'Hint')"
        @dblclick.stop="resetField(field)"
        >{{ t('mixtape.rhythmFx.' + field) }}</BubbleBoxTrigger
      >
      <div @wheel.prevent="onShapeWheel(field, $event)">
        <BaseSelect
          :width="76"
          :model-value="rhythm.active(field)?.shape ?? rhythmShapes[field][0]"
          :aria-label="t('mixtape.rhythmFx.' + field) + ' · ' + t('mixtape.rhythmFx.shape')"
          :disabled="disabled || !rhythm.active(field)"
          :options="
            rhythmShapes[field].map((value) => ({
              value,
              label: t('mixtape.rhythmFx.' + field + 'Shapes.' + value)
            }))
          "
          @update:model-value="setShape(field, $event)"
        />
      </div>
      <input
        type="range"
        min="0"
        max="100"
        step="1"
        :value="value(field)"
        :aria-label="t('mixtape.rhythmFx.' + field)"
        :disabled="isFieldDisabled(field)"
        :aria-valuetext="value(field) + '%'"
        @input="draft[field] = Number(($event.target as HTMLInputElement).value)"
        @change="commit(field, $event)"
        @wheel.prevent="handleFieldWheel(field, $event)"
        @dblclick.stop="resetField(field)"
        @keydown.stop="onFieldInputKeydown(field, $event)"
        @pointercancel="delete draft[field]"
      />
      <output @dblclick.stop="resetField(field)" @wheel.prevent="handleFieldWheel(field, $event)">{{
        value(field) ? value(field) + '%' : t('mixtape.rhythmFx.off')
      }}</output>
    </div>
  </div>
</template>
<style scoped>
.rhythm-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 18px;
  padding: 5px 12px;
  border-top: 1px solid var(--border);
  background: var(--bg-elev);
  font-size: 11px;
  color: var(--text);
}
output {
  color: var(--text-weak);
}
.rhythm-control {
  display: flex;
  align-items: center;
  gap: 7px;
}
.rhythm-sides {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 4px;
  overflow: hidden;
}
.rhythm-sides button {
  color: var(--text-weak);
  background: transparent;
  cursor: pointer;
  border: 0;
  font: inherit;
  padding: 3px 7px;
}
.rhythm-sides button[aria-pressed='true'] {
  color: var(--text);
  background: var(--bg);
  box-shadow: inset 0 -2px var(--accent);
}
input {
  width: 86px;
  height: 14px;
  accent-color: var(--accent);
  margin: 0;
  cursor: pointer;
}
output {
  min-width: 4ch;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
</style>
