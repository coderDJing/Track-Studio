<script setup lang="ts">
import DialogActionFooter from './DialogActionFooter.vue'
import { ref, onMounted, onUnmounted, useTemplateRef } from 'vue'
import { useDialogFocus } from '@renderer/composables/useDialogFocus'
import { v4 as uuidV4 } from 'uuid'
import hotkeys from 'hotkeys-js'
import utils from '../utils/utils'
import { t, tLabel } from '@renderer/utils/translate'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
const uuid = uuidV4()
const emits = defineEmits(['cancel'])

const shell = useTemplateRef<HTMLElement>('shell')
const { keepTabInDialog } = useDialogFocus(shell)
const chooseDirRef = useTemplateRef<HTMLButtonElement>('chooseDirRef')
const directory = ref('')
const busy = ref(false)
const errorText = ref('')
const chooseDirectory = async () => {
  if (busy.value) return
  busy.value = true
  errorText.value = ''
  try {
    const result = await window.electron.ipcRenderer.invoke('select-folder', false)
    if (Array.isArray(result) && typeof result[0] === 'string') directory.value = result[0]
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const handleConfirm = async () => {
  if (busy.value || !directory.value) return
  busy.value = true
  errorText.value = ''
  try {
    await window.electron.ipcRenderer.invoke('exportSongFingerprint', directory.value)
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
    busy.value = false
    return
  }
  closeWithAnimation(() => emits('cancel'))
}
const cancel = () => {
  if (busy.value) return
  closeWithAnimation(() => emits('cancel'))
}
onMounted(() => {
  shell.value?.focus({ preventScroll: true })
  hotkeys('E,Enter', uuid, (event) => {
    if (event.repeat || event.isComposing || event.keyCode === 229) return
    void handleConfirm()
  })
  hotkeys('Esc', uuid, () => {
    cancel()
  })
  utils.setHotkeysScpoe(uuid)
})

onUnmounted(() => {
  utils.delHotkeysScope(uuid)
})
</script>

<template>
  <div class="dialog unselectable" :class="{ 'dialog-visible': dialogVisible }">
    <div
      v-dialog-drag="'.dialog-title'"
      style="width: 500px; display: flex; flex-direction: column"
      class="inner"
      ref="shell"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uuid"
      @keydown.tab.capture="keepTabInDialog"
    >
      <div :id="uuid" class="dialog-title dialog-header">
        <span>{{ t('fingerprints.exportDatabase') }}</span>
      </div>
      <div style="padding: 20px; font-size: 14px; flex: 1; overflow-y: auto">
        <div>{{ tLabel('export.exportTo') }}</div>
        <div style="margin-top: 10px">
          <button
            type="button"
            ref="chooseDirRef"
            class="chooseDirDiv"
            :aria-disabled="busy"
            :aria-label="[t('export.exportTo'), directory].filter(Boolean).join(' — ')"
            @keydown.enter.stop
            @click="chooseDirectory"
          >
            {{ directory || t('library.clickToSelect') }}
          </button>
          <bubbleBox
            v-if="directory"
            :dom="chooseDirRef || undefined"
            :title="directory"
            :max-width="320"
          />
          <p v-if="errorText" role="alert" class="file-error">{{ errorText }}</p>
        </div>
        <div style="margin-top: 20px; font-size: 12px; color: var(--text-secondary)">
          {{ t('fingerprints.exportHint') }}
        </div>
      </div>
      <DialogActionFooter
        :action-label="t('fingerprints.exportAction')"
        :action-disabled="busy || !directory"
        :action-disabled-hint="!directory ? t('library.clickToSelect') : ''"
        :cancel-disabled="busy"
        @confirm="handleConfirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>
<style lang="scss" scoped src="../styles/fingerprintFileDialog.scss"></style>
