<script setup lang="ts">
import { computed, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import DialogActionFooter from './DialogActionFooter.vue'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import { uniqueRendererFilePaths } from '@renderer/utils/filePathComparison'
import { fingerprintErrorLabel, fingerprintModeLabel } from '@renderer/utils/fingerprintUi'
import { t, tLabel } from '@renderer/utils/translate'
import {
  resolveFingerprintMode,
  type FingerprintExportReceipt,
  type FingerprintImportReceipt
} from '@shared/fingerprints'

const props = defineProps<{ operation: 'scan' | 'import' | 'export' }>()
const emit = defineEmits<{ cancel: [] }>()
const runtime = useRuntimeStore()
const shell = useTemplateRef<HTMLElement>('shell')
const resultHeading = useTemplateRef<HTMLElement>('resultHeading')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, () => cancel())
useConfirmDialogPresence()

const paths = ref<string[]>([])
const choosing = ref(false)
const submitting = ref(false)
const errorText = ref('')
const receipt = ref<FingerprintImportReceipt | FingerprintExportReceipt>()
watch(
  receipt,
  (result) => {
    if (result) resultHeading.value?.focus({ preventScroll: true })
  },
  { flush: 'post' }
)
let dismissed = false
onUnmounted(() => {
  dismissed = true
})

const textKeys = {
  scan: {
    title: 'fingerprints.manualAdd',
    field: 'fingerprints.scanLocation',
    hint: 'fingerprints.analysisHint',
    action: 'fingerprints.addAction'
  },
  import: {
    title: 'fingerprints.importDatabase',
    field: 'fingerprints.selectDatabaseFile',
    hint: 'fingerprints.importMergeHint',
    action: 'fingerprints.importAction'
  },
  export: {
    title: 'fingerprints.exportDatabase',
    field: 'export.exportTo',
    hint: 'fingerprints.exportHint',
    action: 'fingerprints.exportAction'
  }
}
const labels = computed(() => textKeys[props.operation])
const file = computed(() => paths.value[0])
const selectionLabel = computed(() => {
  if (paths.value.length > 1)
    return t('fingerprints.selectedFolders', { count: paths.value.length })
  if (!file.value) return t('library.clickToSelect')
  return props.operation === 'import' ? file.value.split(/[/\\]/).pop() : file.value
})
const blockedHint = computed(() => {
  if (props.operation === 'scan' && runtime.isProgressing) return t('import.waitForTask')
  return paths.value.length ? '' : t(labels.value.field)
})
const displayedMode = computed(() =>
  fingerprintModeLabel(
    receipt.value?.mode ?? resolveFingerprintMode(runtime.setting?.fingerprintMode)
  )
)

const choose = async () => {
  if (choosing.value || submitting.value || dismissed) return
  choosing.value = true
  errorText.value = ''
  try {
    const ipc = window.electron.ipcRenderer
    const picked: unknown =
      props.operation === 'import'
        ? await ipc.invoke('select-songFingerprintFile')
        : await ipc.invoke('select-folder', props.operation === 'scan')
    if (dismissed) return
    if (picked === 'error') {
      paths.value = []
      errorText.value = t('fingerprints.notValidFile')
    } else if (Array.isArray(picked) && picked.length) {
      paths.value = uniqueRendererFilePaths(
        picked.filter((item): item is string => typeof item === 'string')
      )
    }
  } catch (error) {
    if (!dismissed) errorText.value = fingerprintErrorLabel(error)
  } finally {
    choosing.value = false
  }
}

function cancel() {
  if (submitting.value || dismissed) return
  dismissed = true
  closeWithAnimation(() => emit('cancel'))
}

const handleConfirm = async () => {
  if (choosing.value || submitting.value || dismissed || blockedHint.value || !file.value) return
  submitting.value = true
  errorText.value = ''
  shell.value?.focus({ preventScroll: true })
  const ipc = window.electron.ipcRenderer
  try {
    if (props.operation === 'scan') {
      runtime.isProgressing = true
      try {
        ipc.send('addSongFingerprint', [...paths.value])
      } catch (error) {
        runtime.isProgressing = false
        throw error
      }
      dismissed = true
      closeWithAnimation(() => emit('cancel'))
    } else if (props.operation === 'import') {
      const result: FingerprintImportReceipt | 'error' = await ipc.invoke(
        'importSongFingerprint',
        file.value
      )
      if (dismissed) return
      if (result === 'error') {
        paths.value = []
        throw new Error('FINGERPRINT_INVALID_BACKUP')
      }
      receipt.value = result
    } else {
      const result: FingerprintExportReceipt = await ipc.invoke('exportSongFingerprint', file.value)
      if (dismissed) return
      receipt.value = result
    }
  } catch (error) {
    if (!dismissed) {
      errorText.value = fingerprintErrorLabel(error)
      shell.value?.focus({ preventScroll: true })
    }
  } finally {
    if (!dismissed) submitting.value = false
  }
}

const handleKeydown = (event: KeyboardEvent) => {
  if (receipt.value || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (event.key.toLowerCase() === 'e' || (event.key === 'Enter' && event.target === shell.value)) {
    runDialogShortcut(event, handleConfirm)
  }
}
const revealBackup = () => {
  if (receipt.value && 'filePath' in receipt.value) {
    window.electron.ipcRenderer.send('show-item-in-folder', receipt.value.filePath)
  }
}
</script>

<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      class="inner"
      v-dialog-drag="'.dialog-title'"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      :aria-labelledby="titleId"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
      @keydown="handleKeydown"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ t(labels.title) }}</div>
      <div class="fingerprint-form">
        <template v-if="!receipt">
          <div>{{ tLabel(labels.field) }}</div>
          <bubbleBoxTrigger
            tag="button"
            type="button"
            class="chooseDirDiv"
            :title="paths.length === 1 ? file : undefined"
            :aria-label="[t(labels.field), selectionLabel].join(' — ')"
            :aria-disabled="choosing || submitting"
            @click="choose"
          >
            {{ selectionLabel }}
          </bubbleBoxTrigger>
          <ul v-if="paths.length > 1" class="selected-folders">
            <li v-for="selectedPath in paths" :key="selectedPath">{{ selectedPath }}</li>
          </ul>
          <p class="hint">{{ t(labels.hint) }}</p>
        </template>
        <div v-else role="status" class="fingerprint-receipt">
          <h2 ref="resultHeading" tabindex="-1">
            {{ t('filePath' in receipt ? 'fingerprints.exportCompleted' : 'import.completed') }}
          </h2>
          <template v-if="'filePath' in receipt">
            <p>{{ t('fingerprints.exportedCount', { count: receipt.count }) }}</p>
            <p class="selectable">{{ receipt.filePath }}</p>
          </template>
          <template v-else>
            <p>{{ t('fingerprints.importedCount', { count: receipt.addedCount }) }}</p>
            <p>
              {{ t('fingerprints.importExistingCount', { count: receipt.alreadyExistingCount }) }}
            </p>
            <p>{{ t('fingerprints.currentCount', { count: receipt.totalAfter }) }}</p>
          </template>
        </div>
        <p class="hint">{{ t('fingerprints.backupMode', { mode: displayedMode }) }}</p>
        <p v-if="errorText" role="alert" class="file-error selectable">{{ errorText }}</p>
        <p v-if="submitting" role="status" class="hint">
          {{ t('fingerprints.savingFingerprints') }}
        </p>
      </div>
      <DialogActionFooter
        v-if="!receipt"
        :action-label="t(labels.action)"
        :action-disabled="choosing || submitting || !!blockedHint"
        :action-disabled-hint="blockedHint"
        :cancel-disabled="submitting"
        @confirm="handleConfirm"
        @cancel="cancel"
      />
      <div v-else class="dialog-footer">
        <button v-if="'filePath' in receipt" class="button" type="button" @click="revealBackup">
          {{ t('tracks.showInFileExplorer') }}
        </button>
        <button class="button" type="button" @click="cancel">{{ t('common.close') }}</button>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped src="../styles/fingerprintFileDialog.scss"></style>
<style scoped>
.inner {
  width: 500px;
  display: flex;
  flex-direction: column;
}
.fingerprint-form {
  overflow: auto;
  min-height: 0;
  overflow-wrap: anywhere;
  padding: 20px;
  font-size: 14px;
}
.chooseDirDiv {
  margin-top: 10px;
}
.hint {
  margin: 12px 0 0;
  color: var(--text-weak);
  font-size: 12px;
  line-height: 1.5;
}
.selected-folders {
  margin: 8px 0 0;
  padding-inline-start: 20px;
  line-height: 1.5;
}
.fingerprint-receipt h2 {
  margin: 0;
  font-size: 16px;
  color: var(--success-text);
}
.fingerprint-receipt p {
  margin: 8px 0 0;
}
</style>
