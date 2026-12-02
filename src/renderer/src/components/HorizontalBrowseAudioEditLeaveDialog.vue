<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import { t } from '@renderer/utils/translate'
import utils from '@renderer/utils/utils'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useRuntimeStore } from '@renderer/stores/runtime'

const emit = defineEmits<{
  (event: 'save'): void
  (event: 'discard'): void
  (event: 'cancel'): void
}>()

const uuid = uuidV4()
const runtime = useRuntimeStore()
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const saveButtonRef = ref<HTMLButtonElement | null>(null)

watch(dialogVisible, (visible) => {
  if (visible) void nextTick(() => saveButtonRef.value?.focus())
})

const finish = (event: 'save' | 'discard' | 'cancel') => {
  closeWithAnimation(() => {
    if (event === 'save') emit('save')
    else if (event === 'discard') emit('discard')
    else emit('cancel')
  })
}

onMounted(() => {
  hotkeys('E,Enter', uuid, (event) => {
    event.preventDefault()
    finish('save')
  })
  hotkeys('Esc', uuid, () => finish('cancel'))
  utils.setHotkeysScpoe(uuid)
  runtime.confirmShow = true
})
onUnmounted(() => {
  utils.delHotkeysScope(uuid)
  runtime.confirmShow = false
})
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="`${uuid}-title`"
  >
    <div v-dialog-drag="'.dialog-title'" class="inner" style="width: 420px; height: auto">
      <div class="dialog-title dialog-header">
        <span :id="`${uuid}-title`">{{ t('audioEdit.unsavedTitle') }}</span>
      </div>
      <div class="audio-edit-leave">{{ t('audioEdit.unsavedContent') }}</div>
      <div class="dialog-footer">
        <button
          type="button"
          class="button button--danger discard"
          @keydown.enter.stop.prevent="finish('discard')"
          @click="finish('discard')"
        >
          {{ t('audioEdit.discardAction') }}
        </button>
        <button
          type="button"
          class="button"
          @keydown.enter.stop.prevent="finish('cancel')"
          @click="finish('cancel')"
        >
          {{ t('audioEdit.cancelAction') }} <kbd aria-hidden="true">Esc</kbd>
        </button>
        <button
          ref="saveButtonRef"
          type="button"
          class="button button--primary"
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
