<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { t } from '@renderer/utils/translate'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'

defineProps<{ title: string }>()
const emit = defineEmits<{ close: [] }>()
const shell = useTemplateRef<HTMLElement>('shell')
const body = useTemplateRef<HTMLElement>('body')
const bodyScrollable = ref(false)
const { dialogVisible, closeWithAnimation } = useDialogTransition()
useConfirmDialogPresence()
const close = () => closeWithAnimation(() => emit('close'))
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, close)

let resizeObserver: ResizeObserver | null = null
const syncBodyScrollable = () => {
  const el = body.value
  bodyScrollable.value = Boolean(el && el.scrollHeight > el.clientHeight + 1)
}

onMounted(() => {
  void nextTick(() => {
    syncBodyScrollable()
    if (typeof ResizeObserver !== 'undefined' && body.value) {
      resizeObserver = new ResizeObserver(syncBodyScrollable)
      resizeObserver.observe(body.value)
    }
  })
})

onUnmounted(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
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
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ title }}</div>
      <div
        ref="body"
        class="stats-body"
        :tabindex="bodyScrollable ? 0 : undefined"
        role="region"
        :aria-labelledby="titleId"
      >
        <slot />
      </div>
      <div class="dialog-footer">
        <button class="button button--primary" type="button" @click="close">
          {{ t('common.close') }} <kbd aria-hidden="true">Esc</kbd>
        </button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.inner {
  width: 520px;
  padding: 0;
  display: flex;
  flex-direction: column;
}
.stats-body {
  overflow: auto;
  overflow-wrap: anywhere;
  padding: 20px;
  min-height: 0;
  container-type: inline-size;
}
.stats-body:focus-visible,
.button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
</style>
