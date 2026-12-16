<script setup lang="ts">
import { onMounted, onUnmounted, useTemplateRef } from 'vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import { t } from '@renderer/utils/translate'
import { useDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import utils from '../utils/utils'

defineProps<{ title: string }>()
const emit = defineEmits<{ close: [] }>()
const titleId = uuidV4()
const shell = useTemplateRef<HTMLElement>('shell')
const body = useTemplateRef<HTMLElement>('body')
const { keepTabInDialog } = useDialogFocus(shell)
const { dialogVisible, closeWithAnimation } = useDialogTransition()
useConfirmDialogPresence()
const close = () => closeWithAnimation(() => emit('close'))
onMounted(() => {
  body.value?.focus({ preventScroll: true })
  hotkeys('esc', titleId, (event) => {
    if (event.repeat || event.isComposing || event.keyCode === 229) return false
    event.preventDefault()
    close()
    return false
  })
  utils.setHotkeysScpoe(titleId)
})
onUnmounted(() => utils.delHotkeysScope(titleId))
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
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ title }}</div>
      <div ref="body" class="stats-body" tabindex="0" role="region" :aria-labelledby="titleId">
        <slot />
      </div>
      <div class="dialog-footer">
        <button class="button" type="button" @click="close">{{ t('common.close') }}</button>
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
