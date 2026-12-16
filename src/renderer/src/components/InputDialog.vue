<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import ConfirmDialog from './confirmDialog.vue'
import { handleNameInputKey } from '@renderer/utils/nameInputKey'
import { t } from '@renderer/utils/translate'

const props = defineProps<{
  title: string
  value?: string
  placeholder?: string
  confirmText?: string
  validate?: (value: string) => string
}>()

const emits = defineEmits<{
  confirm: [value: string]
  cancel: []
}>()

const inputValue = ref(props.value || '')
const inputRef = ref<HTMLInputElement | null>(null)
const error = computed(() => props.validate?.(inputValue.value) || '')
const errorId = uuidV4()

onMounted(() => inputRef.value?.select())
</script>

<template>
  <ConfirmDialog
    v-slot="{ confirm, cancel }"
    :title="title"
    :confirm-text="confirmText || t('common.save')"
    :confirm-disabled="!!error"
    :confirm-disabled-hint="error"
    :inner-width="420"
    @confirm="emits('confirm', inputValue)"
    @cancel="emits('cancel')"
  >
    <input
      ref="inputRef"
      v-model="inputValue"
      class="dialog-input"
      :placeholder="placeholder"
      :aria-label="placeholder || title"
      :aria-invalid="!!error"
      :aria-describedby="error ? errorId : undefined"
      @keydown.stop="handleNameInputKey($event, confirm, cancel)"
    />
    <div :id="errorId" aria-live="polite" class="input-error">{{ error }}</div>
  </ConfirmDialog>
</template>

<style scoped lang="scss">
.input-error:not(:empty) {
  margin-top: 6px;
  color: var(--danger-text);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.dialog-input {
  width: 100%;
  height: 32px;
  box-sizing: border-box;
  background: var(--bg);
  border: 1px solid var(--border);
  color: var(--text);
  border-radius: 6px;
  padding: 0 10px;
  outline: none;
}

.dialog-input:focus {
  border-color: var(--accent);
}
</style>
