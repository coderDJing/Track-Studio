<script setup lang="ts">
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import SongKeyFilterWheel from './SongKeyFilterWheel.vue'
import { t } from '@renderer/utils/translate'
import utils from '@renderer/utils/utils'
import { useDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'

const props = defineProps<{ selected: string[]; styleName: 'Classic' | 'Camelot' }>()
const emit = defineEmits<{
  (e: 'confirm', keys: string[]): void
  (e: 'clear'): void
  (e: 'cancel'): void
}>()
const shell = useTemplateRef<HTMLElement>('shell')
const { keepTabInDialog } = useDialogFocus(shell)
useConfirmDialogPresence()
const selected = ref([...new Set(props.selected)])
const uuid = uuidV4()
const { dialogVisible, closeWithAnimation } = useDialogTransition()
function close(action: () => void) {
  closeWithAnimation(action)
}
onMounted(() => {
  shell.value?.focus({ preventScroll: true })
  utils.setHotkeysScpoe(uuid)
  hotkeys('E,Enter', uuid, () => {
    close(() => emit('confirm', [...selected.value]))
    return false
  })
  hotkeys('Q', uuid, () => {
    close(() => emit('clear'))
    return false
  })
  hotkeys('Esc', uuid, () => {
    close(() => emit('cancel'))
    return false
  })
})
onUnmounted(() => utils.delHotkeysScope(uuid))
</script>

<template>
  <div class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <div
      v-dialog-drag="'.dialog-title'"
      ref="shell"
      class="inner key-dialog"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      role="dialog"
      aria-modal="true"
      :aria-label="t('filters.filterByKey')"
    >
      <div class="dialog-title dialog-header">{{ t('filters.filterByKey') }}</div>
      <SongKeyFilterWheel v-model="selected" :style-name="styleName" />
      <DialogActionFooter
        :action-label="t('filters.applyFilter')"
        @confirm="close(() => emit('confirm', [...selected]))"
        @cancel="close(() => emit('cancel'))"
        ><template #secondary
          ><button
            type="button"
            class="button"
            @keydown.enter.stop.prevent="close(() => emit('clear'))"
            @click="close(() => emit('clear'))"
          >
            {{ t('filters.clearThisColumn') }} <kbd aria-hidden="true">Q</kbd>
          </button></template
        ></DialogActionFooter
      >
    </div>
  </div>
</template>

<style scoped lang="scss">
.key-dialog {
  width: min(520px, 94vw);
  color: var(--text);
  display: flex;
  flex-direction: column;
}
.key-dialog :deep(.key-wheel-fields) {
  min-height: 0;
  overflow-y: auto;
}
.key-dialog :deep(.key-wheel) {
  width: min(100%, 430px, max(300px, 100vh - 220px));
}
</style>
