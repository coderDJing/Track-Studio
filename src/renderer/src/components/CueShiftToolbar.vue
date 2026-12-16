<script setup lang="ts">
import BubbleBoxTrigger from './bubbleBoxTrigger.vue'
import { computed } from 'vue'
import { t } from '@renderer/utils/translate'
import type { CueShift } from '@renderer/composables/horizontalBrowse/useCueShift'
const props = defineProps<{ shift: CueShift }>()
const status = computed(() => {
  const { error, ms } = props.shift
  if (error) return error
  if (!ms) return t('audioEdit.shiftDrag')
  return t(ms < 0 ? 'audioEdit.shiftEarlier' : 'audioEdit.shiftLater', { ms: Math.abs(ms) })
})
const handleInputEnter = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  if (!props.shift.canApply) return
  event.preventDefault()
  props.shift.apply()
}
</script>
<template>
  <div class="cue-shift" role="group" :aria-label="t('audioEdit.shiftCues')">
    <strong>{{ shift.reference?.label }}</strong>
    <div class="offset">
      <BubbleBoxTrigger
        tag="button"
        type="button"
        :title="t('audioEdit.shiftEarlier', { ms: 1 })"
        :aria-label="t('audioEdit.shiftEarlier', { ms: 1 })"
        @click="shift.input = String((shift.ms ?? 0) - 1)"
      >
        −
      </BubbleBoxTrigger>
      <input
        v-model="shift.input"
        :aria-label="t('audioEdit.shiftOffset')"
        :aria-invalid="!!shift.error"
        spellcheck="false"
        @keydown.enter="handleInputEnter"
      />
      <span>ms</span>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        :title="t('audioEdit.shiftLater', { ms: 1 })"
        :aria-label="t('audioEdit.shiftLater', { ms: 1 })"
        @click="shift.input = String((shift.ms ?? 0) + 1)"
      >
        +
      </BubbleBoxTrigger>
    </div>
    <div class="audition">
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        :title="t('audioEdit.shiftListenBefore')"
        :disabled="!shift.canAudition"
        @click="shift.audition(false)"
      >
        {{ t('audioEdit.shiftListenBefore') }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        :title="shift.error || t('audioEdit.shiftListenAfter')"
        type="button"
        :disabled="!shift.canAudition || !!shift.error"
        @click="shift.audition(true)"
      >
        {{ t('audioEdit.shiftListenAfter') }}
      </BubbleBoxTrigger>
    </div>
    <span class="status" :class="{ invalid: shift.error }" role="status">{{ status }}</span>
    <div class="actions">
      <button type="button" @click="shift.close">{{ t('common.cancel') }}</button>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        :title="shift.error || t('audioEdit.shiftApply', { n: shift.count })"
        type="button"
        class="apply"
        :disabled="!shift.canApply"
        @click="shift.apply"
      >
        {{ t('audioEdit.shiftApply', { n: shift.count }) }}
      </BubbleBoxTrigger>
    </div>
  </div>
</template>
<style scoped>
.cue-shift,
.offset,
.actions,
.audition {
  display: flex;
  align-items: center;
  gap: 4px;
}
.cue-shift {
  flex-wrap: wrap;
  gap: 6px 10px;
  padding: 6px 10px;
  background: var(--bg-elev);
  color: var(--text);
  border-top: 1px solid var(--border);
  font-size: 11px;
}
strong {
  font-size: 11px;
  overflow-wrap: anywhere;
}
button,
input {
  box-sizing: border-box;
  height: 24px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--shell-panel);
  color: var(--text);
  font: inherit;
}
button {
  cursor: pointer;
  padding: 0 7px;
}
button:hover:enabled {
  border-color: var(--accent);
}
button:focus-visible,
input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
input:focus {
  border-color: var(--accent);
}
input {
  width: 62px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.status,
.offset span {
  color: var(--text-weak);
}
.invalid {
  color: var(--danger-text);
}
.actions {
  margin-inline-start: auto;
}
.apply:enabled {
  background: var(--accent);
  color: var(--shell-active-control-text, white);
  border-color: var(--accent);
}
button:disabled {
  pointer-events: none;
  opacity: 0.5;
  cursor: default;
}
</style>
