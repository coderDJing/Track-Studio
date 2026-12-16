<script setup lang="ts">
import { v4 as uuidV4 } from 'uuid'
import { computed, nextTick } from 'vue'

const uuid = uuidV4()
const props = defineProps({
  modelValue: {
    type: Boolean,
    required: true
  },
  id: {
    type: String,
    default: null
  },
  disabled: {
    type: Boolean,
    default: false
  },
  indeterminate: {
    type: Boolean,
    default: false
  },
  ariaLabel: {
    type: String,
    default: undefined
  },
  size: {
    type: String as () => 'default' | 'compact',
    default: 'default'
  }
})

const inputId = computed(() => props.id || 'checkBoxInput' + uuid)

const emits = defineEmits<{
  'update:modelValue': [value: boolean]
  change: [value: boolean]
}>()

function handleChange(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const checked = input.checked
  emits('update:modelValue', checked)
  emits('change', checked)
  void nextTick(() => {
    input.checked = props.modelValue
    input.indeterminate = props.indeterminate
  })
}
</script>
<template>
  <div
    class="checkBoxContainer"
    :class="{
      'checkBoxContainer--compact': props.size === 'compact',
      'is-disabled': props.disabled
    }"
  >
    <div class="checkBox">
      <input
        :id="inputId"
        :checked="props.modelValue"
        class="sure"
        type="checkbox"
        :value="true"
        :disabled="props.disabled"
        :indeterminate="props.indeterminate"
        :aria-label="props.ariaLabel"
        @keydown.space.stop
        @keyup.space.stop
        @change="handleChange"
      />
      <label class="box" :for="inputId"></label>
    </div>
    <label v-if="$slots.default" class="text" :for="inputId">
      <slot />
    </label>
  </div>
</template>
<style lang="scss" scoped>
input[type='checkbox'] {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

.checkBoxContainer {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
}

.checkBoxContainer--compact {
  gap: 6px;
}

.checkBoxContainer.is-disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.checkBoxContainer.is-disabled input[type='checkbox'],
.checkBoxContainer.is-disabled .box,
.checkBoxContainer.is-disabled .text {
  cursor: not-allowed;
}

.checkBox {
  flex-shrink: 0;
  position: relative;
  width: 18px;
  height: 18px;
  background: var(--vscode-input-bg, var(--bg-elev));
  border: 1px solid var(--vscode-input-border, var(--border));
  border-radius: 3px;
  box-sizing: border-box;
}

.checkBox .box {
  position: absolute;
  inset: -1px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 3px;
  box-sizing: border-box;
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease;
}

.checkBox .box:after {
  opacity: 0;
  content: '';
  position: absolute;
  width: 10px;
  height: 6px;
  background: transparent;
  top: 3px;
  left: 3px;
  border: 1.5px solid #ffffff;
  border-top: none;
  border-right: none;
  transform: rotate(-45deg);
}

.checkBox .box:hover::after {
  opacity: 0;
}

.checkBox input[type='checkbox']:checked + .box,
.checkBox input[type='checkbox']:indeterminate + .box {
  background: var(--accent);
  border-color: var(--accent);
}

.checkBox input[type='checkbox']:checked + .box:after {
  opacity: 1;
}

.checkBox input[type='checkbox']:indeterminate + .box:after {
  left: 4px;
  top: 8px;
  width: 9px;
  height: 0;
  border: 0;
  border-top: 1.5px solid #ffffff;
  opacity: 1;
  transform: none;
}

.checkBox input[type='checkbox']:focus-visible + .box {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.checkBoxContainer--compact .checkBox {
  width: 14px;
  height: 14px;
}

.checkBoxContainer--compact .checkBox .box:after {
  width: 7.5px;
  height: 4px;
  top: 2.5px;
  left: 2px;
}

.checkBoxContainer--compact .checkBox input[type='checkbox']:indeterminate + .box:after {
  left: 2.5px;
  top: 5.25px;
  width: 7px;
  height: 0;
}

.text {
  min-width: 0;
  overflow-wrap: anywhere;
  cursor: pointer;
  user-select: none;
  color: var(--text);
}
</style>
