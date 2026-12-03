<script setup lang="ts">
import DialogActionFooter from './DialogActionFooter.vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { computed, ref, onMounted, onUnmounted, useTemplateRef } from 'vue'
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
const runtime = useRuntimeStore()
const directories = ref<string[]>([])
const selectionLabel = computed(() =>
  directories.value.length > 1
    ? t('fingerprints.selectedFolders', { count: directories.value.length })
    : directories.value[0] || t('library.clickToSelect')
)
const busy = ref(false)
const errorText = ref('')
const chooseDirectory = async () => {
  if (busy.value) return
  busy.value = true
  errorText.value = ''
  try {
    const result: string[] | null = await window.electron.ipcRenderer.invoke('select-folder')
    if (result?.length) directories.value = result
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const handleConfirm = () => {
  if (busy.value || !directories.value.length) return
  busy.value = true
  errorText.value = ''
  try {
    window.electron.ipcRenderer.send('addSongFingerprint', [...directories.value])
    runtime.isProgressing = true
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
    handleConfirm()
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
        <span>{{ t('fingerprints.manualAdd') }}</span>
      </div>
      <div style="padding: 20px; font-size: 14px; flex: 1; overflow-y: auto">
        <div>{{ tLabel('fingerprints.scanLocation') }}</div>
        <div style="margin-top: 10px">
          <button
            type="button"
            ref="chooseDirRef"
            class="chooseDirDiv"
            :aria-disabled="busy"
            :aria-label="[t('fingerprints.scanLocation'), selectionLabel].join(' — ')"
            @keydown.enter.stop
            @click="chooseDirectory"
          >
            {{ selectionLabel }}
          </button>
          <bubbleBox
            v-if="directories.length === 1"
            :dom="chooseDirRef || undefined"
            :title="directories[0]"
            :max-width="320"
          />
          <ul v-if="directories.length > 1" class="selected-folders">
            <li v-for="path in directories" :key="path">{{ path }}</li>
          </ul>
          <p v-if="errorText" role="alert" class="file-error">{{ errorText }}</p>
        </div>
        <div style="margin-top: 20px; font-size: 12px; color: var(--text-secondary)">
          {{ t('fingerprints.analysisHint') }}
        </div>
      </div>
      <DialogActionFooter
        :action-label="t('fingerprints.addAction')"
        :action-disabled="busy || !directories.length"
        :action-disabled-hint="!directories.length ? t('library.clickToSelect') : ''"
        :cancel-disabled="busy"
        @confirm="handleConfirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>
<style lang="scss" scoped src="../styles/fingerprintFileDialog.scss"></style>
<style scoped>
.selected-folders {
  margin: 8px 0 0;
  padding-inline-start: 20px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
</style>
