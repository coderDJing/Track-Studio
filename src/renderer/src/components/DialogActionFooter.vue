<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { t } from '@renderer/utils/translate'

withDefaults(
  defineProps<{
    actionLabel: string
    cancelLabel?: string
    destructive?: boolean
    actionDisabled?: boolean
    cancelDisabled?: boolean
    actionShortcut?: string
    hideShortcuts?: boolean
  }>(),
  { actionShortcut: 'E' }
)
const emit = defineEmits<{ cancel: []; confirm: [] }>()
const actionButton = useTemplateRef<HTMLButtonElement>('actionButton')
defineExpose({ focusAction: () => actionButton.value?.focus() })
</script>

<template>
  <div class="dialog-footer">
    <slot name="secondary" />
    <button
      type="button"
      class="button"
      :disabled="cancelDisabled"
      @keydown.enter.stop.prevent="emit('cancel')"
      @click="emit('cancel')"
    >
      {{ cancelLabel || t('common.cancel') }}
      <kbd v-if="!hideShortcuts" aria-hidden="true">Esc</kbd>
    </button>
    <button
      ref="actionButton"
      type="button"
      class="button"
      :class="destructive ? 'button--danger' : 'button--primary'"
      :disabled="actionDisabled"
      @keydown.enter.stop.prevent="emit('confirm')"
      @click="emit('confirm')"
    >
      <slot name="action">{{ actionLabel }}</slot>
      <kbd v-if="!hideShortcuts && actionShortcut" aria-hidden="true">{{ actionShortcut }}</kbd>
    </button>
  </div>
</template>

<style lang="scss" scoped src="../styles/confirmationDialog.scss"></style>
