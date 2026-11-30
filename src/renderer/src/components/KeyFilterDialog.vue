<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import SongKeyFilterWheel from './SongKeyFilterWheel.vue'
import { t } from '@renderer/utils/translate'
import utils from '@renderer/utils/utils'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'

const props = defineProps<{ selected: string[]; styleName: 'Classic' | 'Camelot' }>()
const emit = defineEmits<{
  (e: 'confirm', keys: string[]): void
  (e: 'clear'): void
  (e: 'cancel'): void
}>()
const selected = ref([...new Set(props.selected)])
const uuid = uuidV4()
const { dialogVisible, closeWithAnimation } = useDialogTransition()
function close(action: () => void) {
  closeWithAnimation(action)
}
onMounted(() => {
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
      class="inner key-dialog"
      role="dialog"
      aria-modal="true"
      :aria-label="t('filters.filterByKey')"
    >
      <div class="dialog-title dialog-header">{{ t('filters.filterByKey') }}</div>
      <SongKeyFilterWheel v-model="selected" :style-name="styleName" />
      <div class="dialog-footer key-actions">
        <button type="button" class="button" @click="close(() => emit('confirm', [...selected]))">
          {{ t('common.confirm') }} (E)
        </button>
        <button type="button" class="button" @click="close(() => emit('clear'))">
          {{ t('filters.clearThisColumn') }} (Q)
        </button>
        <button type="button" class="button" @click="close(() => emit('cancel'))">
          {{ t('common.cancel') }} (Esc)
        </button>
      </div>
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
.key-actions {
  gap: 10px;
  padding: 10px 20px 18px;
}
.key-actions button {
  box-sizing: content-box;
  width: 90px;
  border: 0;
  color: inherit;
  font-family: inherit;
  cursor: pointer;
}
.key-actions button:nth-child(2) {
  width: 120px;
}
.key-actions button:hover {
  color: #fff;
}
.key-actions button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
</style>
