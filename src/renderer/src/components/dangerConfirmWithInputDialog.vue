<script setup lang="ts">
import { computed, ref } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import ConfirmDialog from './confirmDialog.vue'
import { t } from '@renderer/utils/translate'

const props = withDefaults(
  defineProps<{
    title: string
    description: string
    confirmText: string
    placeholder?: string
    confirmKeyword?: string
    innerHeight?: number
    innerWidth?: number
  }>(),
  { placeholder: 'DELETE', confirmKeyword: 'DELETE', innerWidth: 460 }
)
const emit = defineEmits<{ confirm: [payload: { text: string }]; cancel: [] }>()
const errorId = `danger-confirm-error-${uuidV4()}`
const inputText = ref('')
const attemptedSubmit = ref(false)
const blurred = ref(false)
const valid = computed(
  () => inputText.value.trim().toLowerCase() === props.confirmKeyword.toLowerCase()
)
const isValidPrefix = computed(() =>
  props.confirmKeyword.toLowerCase().startsWith(inputText.value.trim().toLowerCase())
)
const showValidationError = computed(
  () =>
    !valid.value &&
    (attemptedSubmit.value ||
      (inputText.value.trim().length > 0 && (blurred.value || !isValidPrefix.value)))
)
const confirmDisabledHint = computed(() =>
  t('common.enterKeywordToConfirm', { keyword: props.confirmKeyword })
)

function handleInput() {
  if (attemptedSubmit.value) attemptedSubmit.value = false
  if (blurred.value) blurred.value = false
}

function handleKeywordKey(event: KeyboardEvent, confirm: () => void, cancel: () => void) {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  if (event.key === 'Enter' || event.key === 'Escape') {
    event.preventDefault()
    if (event.key === 'Enter') {
      if (valid.value) {
        confirm()
      } else {
        attemptedSubmit.value = true
      }
    } else {
      cancel()
    }
  }
}
</script>

<template>
  <ConfirmDialog
    v-slot="{ confirm, cancel }"
    :title="title"
    :content="[description]"
    :confirm-text="confirmText"
    :confirm-disabled="!valid"
    :confirm-disabled-hint="confirmDisabledHint"
    :confirm-on-enter="false"
    destructive
    :inner-height="innerHeight"
    :inner-width="innerWidth"
    @confirm="emit('confirm', { text: inputText })"
    @cancel="emit('cancel')"
  >
    <label class="keyword">
      <span
        >{{ t('common.input') }} <b>{{ confirmKeyword }}</b></span
      >
      <input
        v-model="inputText"
        :placeholder="placeholder"
        :aria-invalid="showValidationError"
        :aria-describedby="showValidationError ? errorId : undefined"
        autocomplete="off"
        spellcheck="false"
        @input="handleInput"
        @blur="blurred = true"
        @keydown.stop="handleKeywordKey($event, confirm, cancel)"
      />
      <span v-if="showValidationError" :id="errorId" class="keyword-error" role="alert">
        {{ t('common.keywordMismatch', { keyword: confirmKeyword }) }}
      </span>
    </label>
  </ConfirmDialog>
</template>

<style scoped>
.keyword {
  display: grid;
  gap: 6px;
  margin-top: 12px;
}

.keyword input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text);
  background: var(--bg);
  font: inherit;
}

.keyword input:focus {
  border-color: var(--accent);
}

.keyword input[aria-invalid='true'] {
  border-color: var(--danger-text);
}

.keyword input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.keyword-error {
  font-size: 12px;
  line-height: 1.4;
  color: var(--danger-text);
}
</style>
