<script setup lang="ts">
import hotkeys from 'hotkeys-js'
import DialogActionFooter from './DialogActionFooter.vue'
import { computed, nextTick, onMounted, ref, useTemplateRef } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import { t, tLabel } from '@renderer/utils/translate'
import type { RekordboxXmlExportMode } from '@shared/rekordboxXmlExport'

type DialogPayload = {
  targetRootDir: string
  exportDirName: string
  xmlFileName: string
  xmlPlaylistName: string
  mode: RekordboxXmlExportMode
}

const STORAGE_KEY = 'rekordboxXmlExportDialog'
const shell = useTemplateRef<HTMLElement>('shell')
useConfirmDialogPresence()
const { titleId: uuid, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, () => cancel())

const props = defineProps<{
  dialogTitle: string
  defaultExportDirName: string
  defaultXmlFileName: string
  defaultXmlPlaylistName: string
  lockMode?: RekordboxXmlExportMode
  movesSetItems?: boolean
  confirmCallback: (payload: DialogPayload) => void
  cancelCallback: () => void
}>()

const { dialogVisible, closeWithAnimation } = useDialogTransition()
const targetRootDir = ref('')
const exportDirName = ref(String(props.defaultExportDirName || '').trim())
const xmlFileName = ref(String(props.defaultXmlFileName || '').trim())
const xmlPlaylistName = ref(String(props.defaultXmlPlaylistName || '').trim())
const mode = ref<RekordboxXmlExportMode>('copy')
const requiredFields = { targetRootDir, exportDirName, xmlFileName, xmlPlaylistName }
type RequiredField = keyof typeof requiredFields
const reportedField = ref<RequiredField>()
const invalidField = computed(() => {
  const field = reportedField.value
  return field && !requiredFields[field].value.trim() ? field : undefined
})

const modeOptions = computed(() => {
  if (props.lockMode === 'copy') {
    return [{ key: 'copy' as const, labelKey: 'rekordboxXmlExport.modeCopy' }]
  }
  if (props.lockMode === 'move') {
    return [{ key: 'move' as const, labelKey: 'rekordboxXmlExport.modeMove' }]
  }
  return [
    { key: 'copy' as const, labelKey: 'rekordboxXmlExport.modeCopy' },
    { key: 'move' as const, labelKey: 'rekordboxXmlExport.modeMove' }
  ]
})

const loadPersistedDefaults = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as {
      targetRootDir?: string
      mode?: RekordboxXmlExportMode
    }
    targetRootDir.value = String(parsed?.targetRootDir || '').trim()
    mode.value = parsed?.mode === 'move' ? 'move' : 'copy'
  } catch {
    targetRootDir.value = ''
    mode.value = 'copy'
  }
}

const persistStableDefaults = () => {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      targetRootDir: targetRootDir.value,
      mode: props.lockMode ? previousMode : mode.value
    })
  )
}

loadPersistedDefaults()
const previousMode = mode.value
if (props.lockMode) mode.value = props.lockMode

const choosingDir = ref(false)
const checkingDir = ref(false)
const directoryError = ref('')
const chooseDirectory = async () => {
  if (choosingDir.value || checkingDir.value || !dialogVisible.value) return
  choosingDir.value = true
  directoryError.value = ''
  let shouldRestoreFocus = false
  try {
    const folderPath = await window.electron.ipcRenderer.invoke('select-folder', false)
    if (dialogVisible.value && Array.isArray(folderPath) && typeof folderPath[0] === 'string') {
      targetRootDir.value = folderPath[0].trim()
      directoryError.value = ''
    }
  } catch {
    if (dialogVisible.value) directoryError.value = t('rekordboxXmlExport.directoryPickerFailed')
  } finally {
    choosingDir.value = false
    shouldRestoreFocus = dialogVisible.value
  }
  if (shouldRestoreFocus) {
    await nextTick()
    if (!dialogVisible.value) return
    const active = typeof document !== 'undefined' ? document.activeElement : null
    if (
      !active ||
      active === document.body ||
      active === shell.value ||
      !shell.value?.contains(active)
    ) {
      document.getElementById(uuid + 'targetRootDir')?.focus({ preventScroll: true })
    }
  }
}

const modeHint = computed(() => {
  if (mode.value === 'copy') return t('rekordboxXmlExport.copyModeHint')
  return t(
    props.movesSetItems ? 'rekordboxXmlExport.setMoveModeHint' : 'rekordboxXmlExport.moveModeHint'
  )
})
const actionLabel = computed(() => {
  if (mode.value === 'copy') return t('common.export')
  return t(
    props.movesSetItems
      ? 'rekordboxXmlExport.exportAndRemoveSetItems'
      : 'rekordboxXmlExport.exportAndMoveSource'
  )
})

const confirm = async () => {
  if (choosingDir.value || checkingDir.value || !dialogVisible.value) return
  directoryError.value = ''
  for (const field of Object.keys(requiredFields) as RequiredField[]) {
    if (!requiredFields[field].value.trim()) {
      reportedField.value = field
      document.getElementById(uuid + field)?.focus()
      return
    }
  }

  let dirCheckFailed = false
  checkingDir.value = true
  try {
    const exists = await window.electron.ipcRenderer.invoke(
      'check-path-exists',
      targetRootDir.value.trim(),
      'directory'
    )
    if (!dialogVisible.value) return
    if (!exists) {
      directoryError.value = t('tracks.exportPathNotDirectory')
      dirCheckFailed = true
    }
  } catch (e) {
    if (!dialogVisible.value) return
    directoryError.value =
      e instanceof Error ? e.message : t('rekordboxXmlExport.directoryPickerFailed')
    dirCheckFailed = true
  } finally {
    checkingDir.value = false
  }
  if (dirCheckFailed) {
    await nextTick()
    if (dialogVisible.value) {
      document.getElementById(uuid + 'targetRootDir')?.focus({ preventScroll: true })
    }
    return
  }

  try {
    persistStableDefaults()
  } catch {
    // 导出使用当前表单，无法记住偏好不影响本次请求。
  }
  closeWithAnimation(() => {
    props.confirmCallback({
      targetRootDir: targetRootDir.value.trim(),
      exportDirName: exportDirName.value.trim(),
      xmlFileName: xmlFileName.value.trim(),
      xmlPlaylistName: xmlPlaylistName.value.trim(),
      mode: mode.value
    })
  })
}

const cancel = () => {
  if (checkingDir.value) return
  closeWithAnimation(() => {
    props.cancelCallback()
  })
}

const handleInputEnter = (event: KeyboardEvent) => {
  if (mode.value === 'move') return
  runDialogShortcut(event, () => void confirm())
}

onMounted(() => {
  hotkeys('E,Enter', uuid, (event) => {
    if (event.repeat || event.isComposing || event.keyCode === 229) return
    if (mode.value === 'move') return
    void confirm()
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
      class="inner xml-export-dialog"
      ref="shell"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uuid"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc.stop="handleEscape"
    >
      <div :id="uuid" class="dialog-title dialog-header">
        <span>{{ props.dialogTitle }}</span>
      </div>
      <div class="dialog-content">
        <div class="form-row">
          <div class="form-label">{{ tLabel('rekordboxXmlExport.exportRootDir') }}</div>
          <div class="form-control">
            <bubbleBoxTrigger
              tag="button"
              wrapper-tag="span"
              wrapper-style="width: 100%"
              :id="uuid + 'targetRootDir'"
              type="button"
              @keydown.enter.stop
              :disabled="choosingDir || checkingDir"
              :aria-busy="choosingDir || checkingDir"
              :aria-label="
                [t('rekordboxXmlExport.selectExportRootDir'), targetRootDir]
                  .filter(Boolean)
                  .join(' — ')
              "
              class="choose-dir selectable"
              :title="targetRootDir"
              :aria-invalid="invalidField === 'targetRootDir' || !!directoryError"
              :aria-describedby="
                invalidField === 'targetRootDir' || directoryError ? uuid + '-error' : undefined
              "
              @click="chooseDirectory()"
            >
              {{ targetRootDir || t('rekordboxXmlExport.selectExportRootDir') }}
            </bubbleBoxTrigger>
            <p
              v-if="invalidField === 'targetRootDir' || directoryError"
              :id="uuid + '-error'"
              class="field-error selectable"
              role="alert"
            >
              {{ directoryError || t('rekordboxXmlExport.directoryRequired') }}
            </p>
          </div>
        </div>

        <div class="form-row">
          <div class="form-label">{{ tLabel('rekordboxXmlExport.exportMode') }}</div>
          <div class="form-control mode-options">
            <button
              type="button"
              @keydown.enter.stop
              :aria-pressed="mode === option.key"
              v-for="option in modeOptions"
              :key="option.key"
              class="mode-option"
              :class="{ active: mode === option.key }"
              @click="mode = props.lockMode || option.key"
            >
              {{ t(option.labelKey) }}
            </button>
          </div>
        </div>

        <div class="mode-hint" :class="{ danger: mode === 'move' }">
          {{ modeHint }}
        </div>

        <div class="form-row">
          <label class="form-label" :for="uuid + 'exportDirName'">{{
            tLabel('rekordboxXmlExport.exportDirName')
          }}</label>
          <div class="form-control">
            <input
              :id="uuid + 'exportDirName'"
              v-model.trim="exportDirName"
              class="text-input"
              :aria-invalid="invalidField === 'exportDirName'"
              :aria-describedby="invalidField === 'exportDirName' ? uuid + '-error' : undefined"
              type="text"
              @keydown.enter.stop="handleInputEnter"
            />
            <p
              v-if="invalidField === 'exportDirName'"
              :id="uuid + '-error'"
              class="field-error selectable"
              role="alert"
            >
              {{ t('rekordboxXmlExport.nameRequired') }}
            </p>
          </div>
        </div>

        <div class="form-row">
          <label class="form-label" :for="uuid + 'xmlFileName'">{{
            tLabel('rekordboxXmlExport.xmlFileName')
          }}</label>
          <div class="form-control">
            <input
              :id="uuid + 'xmlFileName'"
              v-model.trim="xmlFileName"
              class="text-input"
              :aria-invalid="invalidField === 'xmlFileName'"
              :aria-describedby="invalidField === 'xmlFileName' ? uuid + '-error' : undefined"
              type="text"
              @keydown.enter.stop="handleInputEnter"
            />
            <p
              v-if="invalidField === 'xmlFileName'"
              :id="uuid + '-error'"
              class="field-error selectable"
              role="alert"
            >
              {{ t('rekordboxXmlExport.nameRequired') }}
            </p>
          </div>
        </div>

        <div class="form-row">
          <label class="form-label" :for="uuid + 'xmlPlaylistName'">{{
            tLabel('rekordboxXmlExport.xmlPlaylistName')
          }}</label>
          <div class="form-control">
            <input
              :id="uuid + 'xmlPlaylistName'"
              v-model.trim="xmlPlaylistName"
              class="text-input"
              :aria-invalid="invalidField === 'xmlPlaylistName'"
              :aria-describedby="invalidField === 'xmlPlaylistName' ? uuid + '-error' : undefined"
              type="text"
              @keydown.enter.stop="handleInputEnter"
            />
            <p
              v-if="invalidField === 'xmlPlaylistName'"
              :id="uuid + '-error'"
              class="field-error selectable"
              role="alert"
            >
              {{ t('rekordboxXmlExport.nameRequired') }}
            </p>
          </div>
        </div>
      </div>
      <DialogActionFooter
        :action-label="actionLabel"
        :action-shortcut="mode === 'move' ? '' : 'E'"
        :destructive="mode === 'move'"
        :action-disabled="choosingDir || checkingDir"
        :cancel-disabled="checkingDir"
        @confirm="confirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.xml-export-dialog {
  width: 560px;
  min-height: min(420px, var(--dialog-available-height));
  display: flex;
  flex-direction: column;
}

.dialog-content {
  min-height: 0;
  overflow-y: auto;
  padding: 18px 20px 12px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  flex: 1 1 auto;
}

.form-row {
  display: flex;
  gap: 12px;
  align-items: center;
}

.form-label {
  width: 132px;
  font-size: 14px;
  text-align: right;
  flex: 0 0 auto;
}

.form-control {
  min-width: 0;
  flex: 1 1 auto;
}

.choose-dir,
.text-input {
  width: 100%;
  min-height: 36px;
  background-color: var(--bg-elev);
  border: 1px solid var(--border);
  color: var(--text);
  border-radius: 3px;
  box-sizing: border-box;
  font-size: 14px;
}

.choose-dir {
  text-align: left;
  cursor: pointer;
  padding: 7px 10px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;

  &:hover {
    background-color: var(--hover);
    border-color: var(--accent);
  }
}

.text-input {
  padding: 7px 10px;
  outline: none;

  &:focus {
    border-color: var(--accent);
  }
}

.mode-options {
  display: flex;
  gap: 10px;
}

.mode-option {
  color: var(--text);
  min-width: 110px;
  min-height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background-color: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 3px;
  cursor: pointer;
  user-select: none;
  font-size: 14px;

  &:hover {
    background-color: var(--hover);
    border-color: var(--accent);
  }

  &.active {
    border-color: var(--accent);
    background-color: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
  }
}

.choose-dir:focus-visible,
.mode-option:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.mode-hint {
  margin-left: 144px;
  font-size: 13px;
  color: var(--text-weak);
  line-height: 1.5;

  &.danger {
    color: var(--warning-text);
  }
}

.xml-export-dialog [aria-invalid='true'] {
  border-color: var(--danger-text);
}

.field-error {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--danger-text);
}
@media (max-width: 520px) {
  .form-row {
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
  }

  .form-label {
    width: auto;
    text-align: left;
  }

  .mode-options {
    flex-wrap: wrap;
  }

  .mode-hint {
    margin-left: 0;
  }
}
</style>
