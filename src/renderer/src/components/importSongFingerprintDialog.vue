<script setup lang="ts">
import DialogActionFooter from './DialogActionFooter.vue'
import { ref, computed, onMounted, onUnmounted, useTemplateRef } from 'vue'
import { useDialogFocus } from '@renderer/composables/useDialogFocus'
import { v4 as uuidV4 } from 'uuid'
import hotkeys from 'hotkeys-js'
import utils from '../utils/utils'
import confirm from '@renderer/components/confirmDialog'
import { t, tLabel } from '@renderer/utils/translate'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
const uuid = uuidV4()
const emits = defineEmits(['cancel'])

const shell = useTemplateRef<HTMLElement>('shell')
const { keepTabInDialog } = useDialogFocus(shell)
const chooseDirRef = useTemplateRef<HTMLButtonElement>('chooseDirRef')
const selectedFile = ref('')
const busy = ref(false)
const errorText = ref('')
const fileName = computed(() => selectedFile.value.split(/[/\\]/).pop())
const chooseFile = async () => {
  if (busy.value) return
  busy.value = true
  errorText.value = ''
  try {
    const result = await window.electron.ipcRenderer.invoke('select-songFingerprintFile')
    if (result === 'error') {
      selectedFile.value = ''
      errorText.value = t('fingerprints.notValidFile')
    } else if (Array.isArray(result) && typeof result[0] === 'string') {
      selectedFile.value = result[0]
    }
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const handleConfirm = async () => {
  if (busy.value || !selectedFile.value) return
  busy.value = true
  errorText.value = ''
  try {
    const result = await window.electron.ipcRenderer.invoke(
      'importSongFingerprint',
      selectedFile.value
    )
    if (result === 'error') {
      selectedFile.value = ''
      errorText.value = t('fingerprints.notValidFile')
      busy.value = false
      chooseDirRef.value?.focus()
      return
    }
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
    busy.value = false
    return
  }
  await confirm({
    title: t('common.success'),
    content: [t('import.completed')],
    confirmShow: false
  })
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
        <span>{{ t('fingerprints.importDatabase') }}</span>
      </div>
      <div style="padding: 20px; font-size: 14px; flex: 1; overflow-y: auto">
        <div>{{ tLabel('fingerprints.selectDatabaseFile') }}</div>
        <div style="margin-top: 10px">
          <button
            type="button"
            ref="chooseDirRef"
            class="chooseDirDiv"
            :aria-disabled="busy"
            :aria-label="
              [t('fingerprints.selectDatabaseFile'), selectedFile].filter(Boolean).join(' — ')
            "
            @keydown.enter.stop
            @click="chooseFile"
          >
            {{ fileName || t('library.clickToSelect') }}
          </button>
          <bubbleBox
            v-if="selectedFile"
            :dom="chooseDirRef || undefined"
            :title="selectedFile"
            :max-width="320"
          />
          <p v-if="errorText" role="alert" class="file-error">{{ errorText }}</p>
        </div>
        <div style="margin-top: 20px; font-size: 12px; color: var(--text-secondary)">
          {{ t('fingerprints.importMergeHint') }}
        </div>
      </div>
      <DialogActionFooter
        :action-label="t('fingerprints.importAction')"
        :action-disabled="busy || !selectedFile"
        :action-disabled-hint="!selectedFile ? t('fingerprints.selectDatabaseFile') : ''"
        :cancel-disabled="busy"
        @confirm="handleConfirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>
<style lang="scss" scoped src="../styles/fingerprintFileDialog.scss"></style>
