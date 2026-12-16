<script setup lang="ts">
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import hotkeys from 'hotkeys-js'
import { onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { v4 as uuidV4 } from 'uuid'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import singleCheckbox from './singleCheckbox.vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { getSetPackageFailureLines } from '@renderer/utils/setPackageMessages'
import { t } from '@renderer/utils/translate'
import utils from '@renderer/utils/utils'
import type { SetPackageImportDialogResult, SetPackagePickResult } from '@shared/setPackage'

const props = defineProps<{
  confirmCallback?: (value: SetPackageImportDialogResult) => void
  cancelCallback?: () => void
}>()
useConfirmDialogPresence()
const uuid = uuidV4()
const shell = useTemplateRef<HTMLElement>('shell')
const { keepTabInDialog } = useDialogFocus(shell)
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const picked = ref<SetPackageImportDialogResult['picked'] | null>(null)
const deleteSourceAfterImport = ref(false)
const isPicking = ref(false)
const errorLines = ref<string[]>([])

const pickFile = async () => {
  if (isPicking.value) return
  isPicking.value = true
  errorLines.value = []
  try {
    const result = (await window.electron.ipcRenderer.invoke(
      'setList:pick-package'
    )) as SetPackagePickResult
    if (!result.ok) {
      picked.value = null
      errorLines.value = getSetPackageFailureLines(result)
    } else if (!result.canceled) {
      picked.value = result
    }
  } catch (error) {
    picked.value = null
    errorLines.value = [t('library.setPackageReadFailed')]
    console.error('[setPackage] select manifest failed', error)
  } finally {
    isPicking.value = false
  }
}
const confirm = () => {
  if (!picked.value || isPicking.value) return
  const result = { picked: picked.value, deleteSourceAfterImport: deleteSourceAfterImport.value }
  closeWithAnimation(() => props.confirmCallback?.(result))
}
const cancel = () => {
  if (!isPicking.value) closeWithAnimation(() => props.cancelCallback?.())
}
const isInteractiveShortcutTarget = (target: EventTarget | null) =>
  typeof HTMLElement !== 'undefined' &&
  target instanceof HTMLElement &&
  Boolean(
    target.closest(
      'button, a, input, textarea, select, [role="button"], [role="checkbox"], [role="radio"], [contenteditable]:not([contenteditable="false"])'
    )
  )
onMounted(() => {
  if (typeof shell.value?.focus === 'function') {
    shell.value.focus({ preventScroll: true })
  }
  hotkeys('E,Enter', uuid, (event) => {
    if (deleteSourceAfterImport.value || event?.isComposing || event?.keyCode === 229) return
    if (event?.key === 'Enter' && isInteractiveShortcutTarget(event.target)) return
    event?.preventDefault?.()
    confirm()
  })
  hotkeys('Esc', uuid, (event) => {
    if (event?.isComposing || event?.keyCode === 229) return
    event?.preventDefault?.()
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
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner set-package-import-dialog"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="`${uuid}-title`"
      @keydown.tab.capture="keepTabInDialog"
    >
      <div :id="`${uuid}-title`" class="dialog-title dialog-header">
        {{ t('library.importSetPackage') }}
      </div>
      <div class="set-package-import-dialog__content">
        <p class="set-package-import-dialog__intro">{{ t('library.setPackageImportHint') }}</p>
        <div class="set-package-import-dialog__file-row">
          <bubbleBoxTrigger
            class="set-package-import-dialog__path"
            :title="picked?.manifestPath || ''"
          >
            {{ picked?.manifestPath || t('library.setPackageChoosePlaceholder') }}
          </bubbleBoxTrigger>
          <button
            type="button"
            class="button"
            :disabled="isPicking"
            @keydown.enter.stop
            @click="pickFile"
          >
            {{ t('library.setPackageChooseFile') }}
          </button>
        </div>
        <p v-if="picked" class="set-package-import-dialog__summary">
          {{
            t('library.setPackageSelectedSummary', {
              name: picked.setName,
              count: picked.trackCount
            })
          }}
        </p>
        <div v-if="errorLines.length" class="set-package-import-dialog__error" role="alert">
          <div v-for="(line, index) in errorLines" :key="index">{{ line }}</div>
        </div>
        <div class="set-package-import-dialog__cleanup">
          <singleCheckbox v-model="deleteSourceAfterImport">
            {{ t('library.setPackageDeleteSource') }}
          </singleCheckbox>
        </div>
      </div>
      <DialogActionFooter
        :action-label="
          t(
            deleteSourceAfterImport
              ? 'library.setPackageImportAndDeleteSource'
              : 'library.setPackageStartImport'
          )
        "
        :destructive="deleteSourceAfterImport"
        :action-shortcut="deleteSourceAfterImport ? '' : 'E'"
        :action-disabled="!picked || isPicking"
        :action-disabled-hint="
          !picked && !isPicking ? t('library.setPackageChoosePlaceholder') : ''
        "
        :cancel-disabled="isPicking"
        @confirm="confirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.set-package-import-dialog {
  width: min(540px, calc(100vw - 40px));
  height: auto;
  max-height: calc(100vh - 40px);
  display: flex;
  flex-direction: column;
}
.set-package-import-dialog__content {
  padding: 22px 26px;
  overflow-y: auto;
  color: var(--text);
  line-height: 1.6;
}
p {
  margin: 0;
}
.set-package-import-dialog__intro {
  margin-bottom: 18px;
}
.set-package-import-dialog__file-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.set-package-import-dialog__path {
  flex: 1;
  min-width: 0;
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}
.set-package-import-dialog__summary {
  margin-top: 10px;
  overflow-wrap: anywhere;
}
.set-package-import-dialog__error {
  margin-top: 12px;
  color: var(--danger-text);
  overflow-wrap: anywhere;
}
.set-package-import-dialog__cleanup {
  margin-top: 22px;
}
.button {
  flex-shrink: 0;
  min-width: 100px;
  height: 30px;
  padding: 0 12px;
  border: 0;
  font: inherit;
  color: var(--text);
}
.button:hover:not(:disabled) {
  color: #fff;
}
.button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.button:disabled:hover {
  background: var(--hover);
}
.button:disabled {
  opacity: 0.55;
  cursor: default;
}
</style>
