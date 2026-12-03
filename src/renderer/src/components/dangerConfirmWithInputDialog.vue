<script setup lang="ts">
import { computed, ref } from 'vue'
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
const inputText = ref('')
const valid = computed(
  () => inputText.value.trim().toLowerCase() === props.confirmKeyword.toLowerCase()
)

function handleKeywordKey(event: KeyboardEvent, confirm: () => void, cancel: () => void) {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  if (event.key === 'Enter' || event.key === 'Escape') {
    event.preventDefault()
    if (event.key === 'Enter') confirm()
    else cancel()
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
        autocomplete="off"
        spellcheck="false"
        @keydown.stop="handleKeywordKey($event, confirm, cancel)"
      />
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

.keyword input:focus-visible {
  border-color: var(--accent);
}
</style>
