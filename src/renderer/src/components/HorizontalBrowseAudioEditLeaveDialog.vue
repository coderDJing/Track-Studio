<script setup lang="ts">
import { nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'
import hotkeys from 'hotkeys-js'
import { t } from '@renderer/utils/translate'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'

const emit = defineEmits<{
  (event: 'save'): void
  (event: 'discard'): void
  (event: 'cancel'): void
}>()

useConfirmDialogPresence()
const shell = useTemplateRef<HTMLElement>('shell')
const {
  titleId: uuid,
  keepTabInDialog,
  handleEscape
} = useScopedDialogFocus(shell, () => finish('cancel'), { focusShell: false })
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const saveButtonRef = ref<HTMLButtonElement | null>(null)

watch(dialogVisible, (visible) => {
  if (visible) void nextTick(() => saveButtonRef.value?.focus({ preventScroll: true }))
})

const finish = (event: 'save' | 'discard' | 'cancel') => {
  closeWithAnimation(() => {
    if (event === 'save') emit('save')
    else if (event === 'discard') emit('discard')
    else emit('cancel')
  })
}

const isInteractiveShortcutTarget = (target: EventTarget | null) =>
  target instanceof Element &&
  Boolean(
    target.closest(
      'button, a, input, textarea, select, [role="button"], [role="checkbox"], [role="radio"], [contenteditable]:not([contenteditable="false"])'
    )
  )

onMounted(() => {
  hotkeys('E,Enter', uuid, (event) => {
    if (event.repeat || event.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter' && isInteractiveShortcutTarget(event.target)) return
    event.preventDefault()
    finish('save')
  })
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
      role="dialog"
      aria-modal="true"
      :aria-labelledby="`${uuid}-title`"
      tabindex="-1"
      style="width: 420px; height: auto"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc.stop="handleEscape"
    >
      <div class="dialog-title dialog-header">
        <span :id="`${uuid}-title`">{{ t('audioEdit.unsavedTitle') }}</span>
      </div>
      <div class="audio-edit-leave">{{ t('audioEdit.unsavedContent') }}</div>
      <div class="dialog-footer">
        <button
          type="button"
          class="button button--danger discard"
          @keydown.enter.stop="runDialogShortcut($event, () => finish('discard'))"
          @click="finish('discard')"
        >
          {{ t('audioEdit.discardAction') }}
        </button>
        <button
          type="button"
          class="button"
          @keydown.enter.stop="runDialogShortcut($event, () => finish('cancel'))"
          @click="finish('cancel')"
        >
          {{ t('audioEdit.cancelAction') }} <kbd aria-hidden="true">Esc</kbd>
        </button>
        <button
          ref="saveButtonRef"
          type="button"
          class="button button--primary"
          @keydown.enter.stop="runDialogShortcut($event, () => finish('save'))"
          @click="finish('save')"
        >
          {{ t('audioEdit.saveAction') }} <kbd aria-hidden="true">E</kbd>
        </button>
      </div>
    </div>
  </div>
</template>
<style lang="scss" scoped src="../styles/confirmationDialog.scss"></style>
<style scoped>
.audio-edit-leave {
  padding: 8px 18px 18px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.discard {
  margin-inline-end: auto;
}
</style>
