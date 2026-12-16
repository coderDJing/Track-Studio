<script setup lang="ts">
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { onMounted, ref, useTemplateRef } from 'vue'
import hotkeys from 'hotkeys-js'
import SongKeyFilterWheel from './SongKeyFilterWheel.vue'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import { t } from '@renderer/utils/translate'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'

const props = defineProps<{ selected: string[]; styleName: 'Classic' | 'Camelot' }>()
const emit = defineEmits<{
  (e: 'confirm', keys: string[]): void
  (e: 'clear'): void
  (e: 'cancel'): void
}>()
const shell = useTemplateRef<HTMLElement>('shell')
useConfirmDialogPresence()
const {
  titleId: uuid,
  keepTabInDialog,
  handleEscape
} = useScopedDialogFocus(shell, () => close(() => emit('cancel')))
const selected = ref([...new Set(props.selected)])
const { dialogVisible, closeWithAnimation } = useDialogTransition()
function close(action: () => void) {
  closeWithAnimation(action)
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
    close(() => emit('confirm', [...selected.value]))
    return false
  })
  hotkeys('Q', uuid, (event) => {
    if (event.repeat || event.isComposing || event.keyCode === 229) return
    close(() => emit('clear'))
    return false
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
      v-dialog-drag="'.dialog-title'"
      ref="shell"
      class="inner key-dialog"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc.stop="handleEscape"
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
            @keydown.enter.stop="runDialogShortcut($event, () => close(() => emit('clear')))"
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
