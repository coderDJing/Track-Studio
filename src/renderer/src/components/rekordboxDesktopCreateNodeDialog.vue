<script setup lang="ts">
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { nextTick, onMounted, onUnmounted, ref, useId, useTemplateRef } from 'vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { t } from '@renderer/utils/translate'

const props = defineProps<{
  dialogTitle: string
  placeholder: string
  defaultValue?: string
  confirmText?: string
  confirmCallback: (value: string) => Promise<boolean>
  cancelCallback: () => void
  closeCallback: () => void
}>()

useConfirmDialogPresence()
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const shell = useTemplateRef<HTMLElement>('shell')
const inputValue = ref(String(props.defaultValue || ''))
const inputRef = ref<HTMLInputElement | null>(null)
const phase = ref<'editing' | 'submitting' | 'closing'>('editing')
const errorMessage = ref('')
const errorId = useId()
const flashInput = ref(false)
let flashTimer: ReturnType<typeof setTimeout> | null = null
let disposed = false

const clearFlashTimer = () => {
  if (flashTimer !== null) {
    clearTimeout(flashTimer)
    flashTimer = null
  }
}

const triggerFlash = () => {
  clearFlashTimer()
  flashInput.value = true
  flashTimer = setTimeout(() => {
    flashTimer = null
    flashInput.value = false
  }, 600)
}

const handleConfirm = async () => {
  if (phase.value !== 'editing') return
  const value = String(inputValue.value || '').trim()
  if (!value) {
    errorMessage.value = props.placeholder
    triggerFlash()
    inputRef.value?.focus()
    return
  }
  phase.value = 'submitting'
  errorMessage.value = ''
  shell.value?.focus({ preventScroll: true })
  try {
    const confirmed = await props.confirmCallback(value)
    if (disposed) return
    if (confirmed) {
      phase.value = 'closing'
      closeWithAnimation(props.closeCallback)
      return
    }
  } catch (error) {
    if (disposed) return
    errorMessage.value = error instanceof Error ? error.message : String(error)
  }
  if (disposed) return
  phase.value = 'editing'
  await nextTick()
  if (disposed) return
  inputRef.value?.focus()
}

const handleCancel = () => {
  if (phase.value !== 'editing') return
  phase.value = 'closing'
  closeWithAnimation(props.cancelCallback)
}

const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, handleCancel, {
  focusShell: false
})

const handleInputKeydown = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  if (event.repeat) return
  if (event.key === 'Escape') handleCancel()
  else void handleConfirm()
}

onMounted(() => {
  inputRef.value?.focus()
  inputRef.value?.select()
})
onUnmounted(() => {
  disposed = true
  clearFlashTimer()
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ dialogTitle }}</div>
      <div class="content">
        <input
          ref="inputRef"
          v-model="inputValue"
          class="dialog-input"
          :class="{ 'is-flashing': flashInput, 'is-invalid': Boolean(errorMessage) }"
          :aria-label="placeholder || dialogTitle"
          :placeholder="placeholder"
          :disabled="phase !== 'editing'"
          :aria-invalid="Boolean(errorMessage)"
          :aria-describedby="errorMessage ? errorId : undefined"
          @input="errorMessage = ''"
          @keydown.enter.stop="handleInputKeydown"
          @keydown.esc.stop="handleInputKeydown"
        />
        <p v-if="errorMessage" :id="errorId" class="input-error selectable" role="alert">
          {{ errorMessage }}
        </p>
      </div>
      <DialogActionFooter
        :action-label="confirmText || t('common.create')"
        hide-shortcuts
        :action-disabled="phase !== 'editing'"
        :cancel-disabled="phase !== 'editing'"
        @confirm="handleConfirm"
        @cancel="handleCancel"
        ><template v-if="phase === 'submitting'" #action
          ><span class="loadingWrap" role="status"
            ><span class="loadingSpinner"></span>{{ t('rekordboxDesktop.writingInProgress') }}</span
          ></template
        ></DialogActionFooter
      >
    </div>
  </div>
</template>

<style scoped lang="scss">
.inner {
  width: 420px;
  max-width: calc(100vw - 20px);
  padding: 0;
  display: flex;
  flex-direction: column;
}

.content {
  padding: 18px;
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

.dialog-input.is-flashing,
.dialog-input.is-invalid {
  border-color: var(--danger-text);
}

.input-error {
  margin: 8px 0 0;
  color: var(--danger-text);
  overflow-wrap: anywhere;
}

.loadingWrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.loadingSpinner {
  width: 12px;
  height: 12px;
  border: 2px solid currentColor;
  border-top-color: transparent;
  border-radius: 50%;
  animation: create-node-spin 0.8s linear infinite;
}

@keyframes create-node-spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
</style>
