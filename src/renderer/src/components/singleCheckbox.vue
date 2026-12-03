<script setup lang="ts">
import { v4 as uuidV4 } from 'uuid'
import { computed } from 'vue'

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
  }
})

const inputId = computed(() => props.id || 'checkBoxInput' + uuid)

const emits = defineEmits<{
  'update:modelValue': [value: boolean]
  change: [value: boolean]
}>()

function handleChange(event: Event) {
  const checked = (event.currentTarget as HTMLInputElement).checked
  emits('update:modelValue', checked)
  emits('change', checked)
}
</script>
<template>
  <div class="checkBoxContainer" :class="{ 'is-disabled': props.disabled }">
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
}

.checkBoxContainer {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
}

.checkBoxContainer.is-disabled {
  opacity: 0.55;
  pointer-events: none;
}

.checkBox {
  flex-shrink: 0;
  position: relative;
  width: 18px;
  height: 18px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 3px;
}

.checkBox .box {
  position: absolute;
  width: 18px;
  height: 18px;
  top: 0;
  left: 0;
  background: var(--bg-elev);
  border-radius: 3px;
}

.checkBox .box:after {
  opacity: 0;
  content: '';
  position: absolute;
  width: 11px;
  height: 7px;
  background: transparent;
  top: 2px;
  left: 3px;
  border: 1px solid var(--accent);
  border-top: none;
  border-right: none;

  transform: rotate(-45deg);
}

.checkBox .box:hover::after {
  opacity: 0;
}

.checkBox input[type='checkbox']:checked + .box:after {
  opacity: 1;
}

.checkBox input[type='checkbox']:indeterminate + .box:after {
  left: 4px;
  top: 8px;
  width: 10px;
  height: 0;
  border: 0;
  border-top: 1px solid var(--accent);
  opacity: 1;
  transform: none;
}

.checkBox input[type='checkbox']:focus-visible + .box {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.text {
  min-width: 0;
  overflow-wrap: anywhere;
  cursor: pointer;
  user-select: none;
  color: var(--text);
}
</style>
