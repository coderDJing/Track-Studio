<script setup lang="ts">
import { computed, nextTick, useId, type CSSProperties } from 'vue'

interface Option {
  label: string
  value: string
}
const props = defineProps<{
  modelValue: string
  name?: string
  options: Option[]
  disabled?: boolean
  optionFontSize?: string | number
}>()
const emits = defineEmits<{
  (e: 'update:modelValue', v: string): void
  (e: 'change', v: string): void
}>()
defineSlots<{
  option?: (props: { opt: Option }) => unknown
  'after-option'?: (props: { index: number }) => unknown
}>()

const fallbackName = useId()

const optionFontSizeVar = computed(() => {
  const v = props.optionFontSize
  if (v === undefined || v === null) return '14px'
  return typeof v === 'number' ? `${v}px` : String(v)
})

const groupStyle = computed<CSSProperties>(() => ({
  '--radio-option-font-size': optionFontSizeVar.value
}))

function handleRadioChange(value: string, event: Event) {
  emits('update:modelValue', value)
  emits('change', value)
  const input = event.currentTarget as HTMLInputElement | null
  if (!input) return
  void nextTick(() => {
    const group = input.closest?.('.radio-group')
    if (group) {
      group.querySelectorAll<HTMLInputElement>('input[type="radio"]').forEach((radio) => {
        radio.checked = radio.value === props.modelValue
      })
    } else {
      input.checked = input.value === props.modelValue
    }
  })
}
</script>

<template>
  <div class="radio-group" role="radiogroup" :aria-disabled="!!disabled" :style="groupStyle">
    <template v-for="(opt, index) in options" :key="opt.value">
      <label class="radio">
        <input
          type="radio"
          :name="name || fallbackName"
          :value="opt.value"
          :checked="modelValue === opt.value"
          :disabled="disabled"
          @change="handleRadioChange(opt.value, $event)"
        />
        <span class="dot"></span>
        <slot name="option" :opt="opt">
          <span class="label">{{ opt.label }}</span>
        </slot>
      </label>
      <slot name="after-option" :index="index" />
    </template>
  </div>
</template>

<style lang="scss" scoped>
.radio-group {
  display: flex;
  flex-direction: column; /* 强制竖排 */
  gap: 10px;
  color: var(--text);
}
.radio {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: default; /* 不显示小手 */
  user-select: none;
  font-size: var(--radio-option-font-size, 14px);
  padding: 2px 6px;
  border-radius: 4px;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}
.radio input[type='radio'] {
  appearance: none;
  -webkit-appearance: none;
  width: 0;
  height: 0;
  position: absolute;
}
.radio .dot {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 1px solid var(--border);
  background: transparent;
  position: relative;
  transition: all 0.15s ease;
}
.radio .dot::after {
  content: '';
  position: absolute;
  inset: 4px;
  border-radius: 50%;
  background: var(--accent);
  opacity: 0;
  transition: opacity 0.12s ease;
}
.radio input[type='radio']:checked + .dot::after {
  opacity: 1;
}
.radio input[type='radio']:checked + .dot {
  border-color: var(--accent);
}
.radio input:focus-visible + .dot {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.radio-group:not([aria-disabled='true']) .radio:hover .dot {
  border-color: var(--accent);
}
.radio-group:not([aria-disabled='true']) .radio:hover .label {
  color: var(--accent);
}
.radio .label {
  line-height: 16px;
}
.radio-group[aria-disabled='true'] .radio {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
