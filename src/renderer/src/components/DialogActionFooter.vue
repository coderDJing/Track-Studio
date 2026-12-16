<script setup lang="ts">
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import { useTemplateRef } from 'vue'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'

withDefaults(
  defineProps<{
    actionLabel: string
    cancelLabel?: string
    destructive?: boolean
    actionDisabled?: boolean
    actionDisabledHint?: string
    cancelDisabled?: boolean
    actionShortcut?: string
    hideShortcuts?: boolean
  }>(),
  { actionShortcut: 'E' }
)
const emit = defineEmits<{ cancel: []; confirm: [] }>()
const actionButton = useTemplateRef<HTMLButtonElement>('actionButton')
const cancelButton = useTemplateRef<HTMLButtonElement>('cancelButton')
defineExpose({
  focusAction: () => actionButton.value?.focus({ preventScroll: true }),
  focusCancel: () => cancelButton.value?.focus({ preventScroll: true })
})
</script>

<template>
  <div class="dialog-footer">
    <slot name="secondary" />
    <button
      ref="cancelButton"
      type="button"
      class="button"
      :disabled="cancelDisabled"
      @keydown.enter.exact.stop="runDialogShortcut($event, () => emit('cancel'))"
      @click="emit('cancel')"
    >
      {{ cancelLabel || t('common.cancel') }}
      <kbd v-if="!hideShortcuts" aria-hidden="true">Esc</kbd>
    </button>
    <bubbleBoxTrigger
      tag="span"
      class="action-anchor"
      :class="{ 'has-hint': actionDisabled && actionDisabledHint }"
      :title="actionDisabled ? actionDisabledHint : ''"
    >
      <button
        ref="actionButton"
        type="button"
        class="button"
        :class="destructive ? 'button--danger' : 'button--primary'"
        :disabled="actionDisabled"
        @keydown.enter.exact.stop="runDialogShortcut($event, () => emit('confirm'))"
        @click="emit('confirm')"
      >
        <slot name="action">{{ actionLabel }}</slot>
        <kbd v-if="!hideShortcuts && actionShortcut" aria-hidden="true">{{ actionShortcut }}</kbd>
      </button>
    </bubbleBoxTrigger>
  </div>
</template>

<style lang="scss" scoped src="../styles/confirmationDialog.scss"></style>

<style scoped>
.action-anchor {
  display: contents;
}
.action-anchor.has-hint {
  display: inline-flex;
  max-width: 100%;
}
</style>
