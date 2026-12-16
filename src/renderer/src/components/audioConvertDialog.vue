<script setup lang="ts">
import { sameRendererFilePath, uniqueRendererFilePaths } from '@renderer/utils/filePathComparison'

import { ref, nextTick, onMounted, onUnmounted, computed, useTemplateRef, watch } from 'vue'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { t, tLabel } from '@renderer/utils/translate'
import singleCheckbox from '@renderer/components/singleCheckbox.vue'
import singleRadioGroup from '@renderer/components/singleRadioGroup.vue'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import DialogActionFooter from './DialogActionFooter.vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import hintIconAsset from '@renderer/assets/hint.svg?asset'
import { SUPPORTED_AUDIO_FORMATS, type SupportedAudioFormat } from '../../../shared/audioFormats'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import type { ConvertOptions, StandaloneConvertPayload } from './audioConvertDialog.types'
const hintIcon = hintIconAsset

const props = defineProps<{
  confirmCallback?: (payload: ConvertOptions | StandaloneConvertPayload) => void
  cancelCallback?: () => void
  sourceExts?: string[]
  standaloneMode?: boolean
  presetTargetFormat?: SupportedAudioFormat
  lockTargetFormat?: boolean
  lockNewFile?: boolean
  requireOutputDir?: boolean
}>()
const shell = useTemplateRef<HTMLElement>('shell')
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, () => cancel())
useConfirmDialogPresence()

const isSupportedAudioFormat = (fmt: string): fmt is SupportedAudioFormat =>
  (SUPPORTED_AUDIO_FORMATS as readonly string[]).includes(fmt)

type ConvertDefaults = ConvertOptions
const isStandaloneMode = computed(() => Boolean(props.standaloneMode))
const selectedFiles = ref<string[]>([])
const submitting = ref(false)
const choosing = ref(false)
const formError = ref('')
let dismissed = false
const outputDir = ref('')
const supportedFormats = ref<SupportedAudioFormat[]>([])
const loadState = ref<'loading' | 'ready' | 'failed'>('loading')
const availableTargetFormats = ref<SupportedAudioFormat[]>([])
const formatOptions = computed(() =>
  (targetFormatLocked.value && props.presetTargetFormat
    ? [props.presetTargetFormat]
    : supportedFormats.value
  ).map((fmt) => ({ label: fmt.toUpperCase(), value: fmt }))
)
const targetFormatLocked = computed(() =>
  Boolean(props.lockTargetFormat && props.presetTargetFormat)
)
const form = ref<ConvertDefaults>({
  targetFormat: 'mp3',
  bitrateKbps: 320,
  sampleRate: 44100,
  channels: 2,
  preserveMetadata: true,
  normalize: false,
  strategy: 'new_file',
  overwrite: false,
  backupOnReplace: true,
  addFingerprint: false
})

// 依据容器/编码支持情况，尽量保留元数据；无法保留时 FFmpeg 会忽略
const metadataHint = computed(() => t('convert.metadataHint'))
const metadataHintRef = useTemplateRef<HTMLButtonElement>('metadataHintRef')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const selectedFilesLabel = computed(() => {
  const count = selectedFiles.value.length
  if (count === 0) return t('convert.selectSourceFiles')
  return t('convert.selectedFiles', { count })
})
const selectedFilesTooltip = computed(() => {
  if (selectedFiles.value.length === 0) return t('convert.selectSourceFiles')
  return selectedFiles.value.join('\n')
})
const outputDirLabel = computed(() => outputDir.value || t('convert.selectOutputDir'))
const outputDirTooltip = computed(() => outputDir.value || t('convert.selectOutputDir'))
const strategy = computed({
  get: () => (props.lockNewFile ? 'new_file' : form.value.strategy),
  set: (value: string) => {
    if (!props.lockNewFile && (value === 'replace' || value === 'new_file'))
      form.value.strategy = value
  }
})
const shouldShowOutputDir = computed(
  () => props.requireOutputDir || (isStandaloneMode.value && strategy.value === 'new_file')
)
const preserveMetadataModel = computed<boolean>({
  get: () => form.value.preserveMetadata !== false,
  set: (value) => {
    form.value.preserveMetadata = value
  }
})
const addFingerprintModel = computed<boolean>({
  get: () => form.value.addFingerprint === true,
  set: (value) => {
    form.value.addFingerprint = value
  }
})
const selectedFileItems = computed(() =>
  selectedFiles.value.map((filePath) => {
    const parts = filePath.split(/[/\\]/)
    const fileName = parts[parts.length - 1] || filePath
    const lastSeparatorIndex = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
    return {
      filePath,
      fileName,
      parentPath: lastSeparatorIndex > 0 ? filePath.slice(0, lastSeparatorIndex) : ''
    }
  })
)
const scrollbarOptions = {
  scrollbars: { autoHide: 'leave' as const, autoHideDelay: 50, clickScroll: true },
  overflow: { x: 'hidden', y: 'scroll' } as const
}

const formatHint = computed(() => {
  if (loadState.value === 'loading') return t('common.loading')
  if (loadState.value === 'failed') return t('convert.loadFailed')
  if (supportedFormats.value.includes(form.value.targetFormat)) return ''
  return targetFormatLocked.value
    ? t('convert.targetUnavailable', { format: form.value.targetFormat.toUpperCase() })
    : t('convert.noTargetFormat')
})

const requiredHint = computed(() => {
  if (formatHint.value) return formatHint.value
  if (isStandaloneMode.value && !selectedFiles.value.length) return t('convert.selectSourceFiles')
  if (shouldShowOutputDir.value && !outputDir.value) return t('convert.selectOutputDir')
  return ''
})

const filterSupportedFormats = (available: SupportedAudioFormat[], sourceExts: string[]) => {
  // 过滤与源相同的格式（简单化：移除所有所选文件扩展名对应的目标格式）
  const srcSet = new Set(
    sourceExts
      .map((e) => String(e || '').toLowerCase())
      .map((e) => e.replace(/^\./, ''))
      .filter(Boolean) as Array<string>
  )
  let filtered = available
  if (srcSet.size === 1) {
    const only = Array.from(srcSet)[0]
    filtered = available.filter((fmt) => {
      // .aif 与 .aiff 视为同类
      if (only === 'aif' || only === 'aiff') {
        return !(fmt === 'aif' || fmt === 'aiff')
      }
      return fmt !== only
    })
    if (filtered.length === 0) filtered = available
  }
  return filtered
}

const resolvedSourceExts = computed(() => {
  if (!isStandaloneMode.value) return props.sourceExts || []
  return Array.from(
    new Set(
      selectedFiles.value
        .map((filePath) => filePath.match(/\.[^\\\/\.]+$/)?.[0] || '')
        .filter(Boolean)
    )
  )
})

const applySupportedFormats = () => {
  supportedFormats.value = filterSupportedFormats(
    availableTargetFormats.value,
    resolvedSourceExts.value
  )
  if (targetFormatLocked.value && props.presetTargetFormat) {
    form.value.targetFormat = props.presetTargetFormat
    return
  }
  if (supportedFormats.value.length === 0) {
    return
  }
  if (
    props.presetTargetFormat &&
    supportedFormats.value.includes(props.presetTargetFormat) &&
    !supportedFormats.value.includes(form.value.targetFormat)
  ) {
    form.value.targetFormat = props.presetTargetFormat
    return
  }
  if (!supportedFormats.value.includes(form.value.targetFormat)) {
    form.value.targetFormat = supportedFormats.value[0]
  }
}

watch(resolvedSourceExts, () => {
  applySupportedFormats()
})

const choosePaths = async (pick: () => Promise<unknown>, apply: (paths: string[]) => void) => {
  if (choosing.value || submitting.value || dismissed) return
  choosing.value = true
  formError.value = ''
  try {
    const paths = await pick()
    if (!dismissed && Array.isArray(paths)) {
      apply(paths.filter((file): file is string => typeof file === 'string' && file.length > 0))
    }
  } catch {
    if (!dismissed) formError.value = t('convert.pickerFailed')
  } finally {
    choosing.value = false
  }
}

const clickChooseFiles = () =>
  choosePaths(
    () => window.electron.ipcRenderer.invoke('select-audio-files'),
    (paths) => {
      selectedFiles.value = uniqueRendererFilePaths([...selectedFiles.value, ...paths])
    }
  )

const clickChooseOutputDir = () =>
  choosePaths(
    () => window.electron.ipcRenderer.invoke('select-folder', false),
    ([folder]) => {
      if (folder) outputDir.value = folder
    }
  )

const refocusShellIfLost = () => {
  if (
    typeof document !== 'undefined' &&
    shell.value &&
    (!document.activeElement || !shell.value.contains(document.activeElement))
  ) {
    shell.value.focus({ preventScroll: true })
  }
}

const removeSelectedFile = (filePath: string) => {
  selectedFiles.value = selectedFiles.value.filter((item) => !sameRendererFilePath(item, filePath))
  void Promise.resolve().then(() => {
    const remaining = shell.value?.querySelector<HTMLButtonElement>('.delete-button')
    if (remaining) remaining.focus({ preventScroll: true })
    else
      shell.value?.querySelector<HTMLButtonElement>('.picker-box')?.focus({ preventScroll: true })
  })
}

const clearSelectedFiles = () => {
  selectedFiles.value = []
  void Promise.resolve().then(() => {
    shell.value?.querySelector<HTMLButtonElement>('.picker-box')?.focus({ preventScroll: true })
  })
}

const loadOptions = async () => {
  loadState.value = 'loading'
  await nextTick()
  refocusShellIfLost()
  try {
    const [setting, targetFormats] = await Promise.all([
      window.electron.ipcRenderer.invoke('getSetting'),
      window.electron.ipcRenderer.invoke('audio:convert:list-target-formats') as Promise<string[]>
    ])
    availableTargetFormats.value = targetFormats.filter(isSupportedAudioFormat)
    if (setting?.convertDefaults) {
      const next: Partial<ConvertDefaults> = { ...setting.convertDefaults }
      if (next.targetFormat && !isSupportedAudioFormat(next.targetFormat)) delete next.targetFormat
      form.value = { ...form.value, ...next }
    }
    applySupportedFormats()
    loadState.value = 'ready'
  } catch (err) {
    console.error('[AudioConvertDialog] load options failed:', err)
    loadState.value = 'failed'
  }
}

onMounted(loadOptions)
onUnmounted(() => {
  dismissed = true
})

const confirm = async () => {
  if (requiredHint.value || choosing.value || submitting.value || dismissed) return
  submitting.value = true
  formError.value = ''
  const files = [...selectedFiles.value]
  const nextConvertDefaults = { ...form.value }
  const payloadOptions: ConvertOptions = {
    ...form.value,
    strategy: strategy.value,
    outputDir: shouldShowOutputDir.value ? outputDir.value : undefined
  }
  if (payloadOptions.outputDir) {
    const isDirectory = await window.electron.ipcRenderer
      .invoke('check-path-exists', payloadOptions.outputDir, 'directory')
      .catch(() => false)
    if (dismissed) return
    if (!isDirectory) {
      formError.value = t('convert.outputUnavailable')
      submitting.value = false
      shell.value?.focus({ preventScroll: true })
      return
    }
  }
  try {
    const setting = await window.electron.ipcRenderer.invoke('getSetting')
    if (dismissed) return
    const persistedTargetFormat = setting?.convertDefaults?.targetFormat
    if (
      targetFormatLocked.value &&
      typeof persistedTargetFormat === 'string' &&
      isSupportedAudioFormat(persistedTargetFormat)
    ) {
      nextConvertDefaults.targetFormat = persistedTargetFormat
    }
    const next = { ...setting, convertDefaults: nextConvertDefaults }
    await window.electron.ipcRenderer.invoke('setSetting', next)
  } catch {}
  if (dismissed) return
  dismissed = true
  closeWithAnimation(() => {
    if (isStandaloneMode.value) {
      props.confirmCallback?.({
        files,
        outputDir: payloadOptions.outputDir,
        options: payloadOptions
      })
      return
    }
    props.confirmCallback?.(payloadOptions)
  })
}
const cancel = () => {
  if (dismissed) return
  dismissed = true
  closeWithAnimation(() => {
    props.cancelCallback?.()
  })
}
const handleKeydown = (event: KeyboardEvent) => {
  if (strategy.value === 'replace' || event.ctrlKey || event.altKey || event.metaKey) return
  const fromTextField =
    event.target instanceof HTMLElement &&
    !!event.target.closest(
      'input:not([type="checkbox"]):not([type="radio"]), select, textarea, [contenteditable], [role="combobox"]'
    )
  if (
    (!fromTextField && event.key.toLowerCase() === 'e') ||
    (event.target === shell.value && event.key === 'Enter')
  ) {
    runDialogShortcut(event, confirm)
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
      v-dialog-drag="'.dialog-title'"
      style="
        width: 560px;
        height: min(90vh, 800px);
        min-height: min(520px, var(--dialog-available-height));
        display: flex;
        flex-direction: column;
      "
      ref="shell"
      class="inner"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
      @keydown="handleKeydown"
    >
      <div :id="titleId" class="dialog-title dialog-header">
        <span>{{ t(isStandaloneMode ? 'menu.formatConversionTool' : 'convert.title') }}</span>
      </div>
      <OverlayScrollbarsComponent
        class="dialog-content-scroll"
        :options="scrollbarOptions"
        element="div"
      >
        <div v-if="loadState !== 'ready'" class="dialog-content">
          <p role="status">{{ formatHint }}</p>
          <button
            v-if="loadState === 'failed'"
            type="button"
            class="button action-button"
            @keydown.enter.stop
            @click="loadOptions"
          >
            {{ t('common.retry') }}
          </button>
        </div>
        <div v-else class="dialog-content" :inert="submitting">
          <template v-if="isStandaloneMode">
            <div>{{ tLabel('convert.sourceFiles') }}</div>
            <div class="standalone-actions">
              <bubbleBoxTrigger
                tag="button"
                type="button"
                class="picker-box"
                :aria-disabled="choosing"
                :title="selectedFilesTooltip"
                @keydown.enter.stop
                @click="clickChooseFiles"
              >
                {{ t('convert.chooseFiles') }}
              </bubbleBoxTrigger>
              <button
                type="button"
                class="button action-button"
                :disabled="!selectedFiles.length"
                @keydown.enter.stop
                @click="clearSelectedFiles"
              >
                {{ t('fileSelector.clearAll') }}
              </button>
            </div>

            <div class="selected-files-panel">
              <div class="selected-files-header">
                {{ selectedFiles.length ? selectedFilesLabel : t('convert.selectedFilesTitle') }}
              </div>
              <div class="selected-files-body">
                <div v-if="selectedFileItems.length === 0" class="selected-files-empty">
                  {{ t('convert.noSelectedFiles') }}
                </div>
                <OverlayScrollbarsComponent
                  v-else
                  class="selected-files-scroll"
                  :options="scrollbarOptions"
                  element="div"
                >
                  <div class="selected-files-list">
                    <div
                      v-for="item in selectedFileItems"
                      :key="item.filePath"
                      class="selected-file-item"
                    >
                      <div class="selected-file-meta">
                        <bubbleBoxTrigger
                          tag="div"
                          class="selected-file-name"
                          :title="item.fileName"
                        >
                          {{ item.fileName }}
                        </bubbleBoxTrigger>
                        <bubbleBoxTrigger
                          tag="div"
                          class="selected-file-path"
                          :title="item.filePath"
                        >
                          {{ item.parentPath || item.filePath }}
                        </bubbleBoxTrigger>
                      </div>
                      <button
                        type="button"
                        @keydown.enter.stop
                        class="button action-button delete-button"
                        @click="removeSelectedFile(item.filePath)"
                      >
                        {{ t('convert.removeFile') }}
                      </button>
                    </div>
                  </div>
                </OverlayScrollbarsComponent>
              </div>
            </div>
          </template>
          <template v-if="shouldShowOutputDir">
            <div style="margin-top: 20px">{{ tLabel('convert.outputDir') }}</div>
            <div style="margin-top: 10px">
              <bubbleBoxTrigger
                tag="button"
                type="button"
                @keydown.enter.stop
                class="picker-box"
                :aria-disabled="choosing"
                :title="outputDirTooltip"
                @click="clickChooseOutputDir()"
              >
                {{ outputDirLabel }}
              </bubbleBoxTrigger>
            </div>
          </template>

          <div :style="{ marginTop: isStandaloneMode ? '20px' : '0' }">
            {{ tLabel('convert.targetFormat') }}
          </div>
          <div style="margin-top: 10px">
            <BaseSelect
              v-model="form.targetFormat"
              :options="formatOptions"
              :width="220"
              :disabled="targetFormatLocked"
              :aria-label="t('convert.targetFormat')"
            />
            <p v-if="formatHint" role="status">{{ formatHint }}</p>
          </div>

          <div style="margin-top: 20px">{{ tLabel('convert.strategy') }}</div>
          <div style="margin-top: 10px">
            <singleRadioGroup
              v-model="strategy"
              name="convertStrategy"
              :options="
                props.lockNewFile
                  ? [{ label: t('convert.newFile'), value: 'new_file' }]
                  : [
                      { label: t('convert.newFile'), value: 'new_file' },
                      { label: t('convert.replaceOriginal'), value: 'replace' }
                    ]
              "
              :option-font-size="12"
            />
          </div>

          <p v-if="strategy === 'replace'" class="replace-hint">{{ t('convert.replaceHint') }}</p>

          <div style="margin-top: 20px">
            <label for="convert-checkbox-preserveMetadata" style="user-select: none">{{
              tLabel('convert.preserveMetadata')
            }}</label>
            <button
              ref="metadataHintRef"
              type="button"
              class="hint-icon-btn"
              :aria-label="metadataHint"
              @keydown.enter.stop
            >
              <img :src="hintIcon" alt="" :draggable="false" class="theme-icon" />
            </button>
            <bubbleBox :dom="metadataHintRef || undefined" :title="metadataHint" :max-width="240" />
          </div>
          <div style="margin-top: 10px">
            <singleCheckbox
              id="convert-checkbox-preserveMetadata"
              v-model="preserveMetadataModel"
            />
          </div>

          <div style="margin-top: 20px">
            <label for="convert-checkbox-addFingerprint" style="user-select: none">{{
              tLabel('convert.addFingerprint')
            }}</label>
          </div>
          <div style="margin-top: 10px">
            <singleCheckbox id="convert-checkbox-addFingerprint" v-model="addFingerprintModel" />
          </div>
        </div>
      </OverlayScrollbarsComponent>
      <p v-if="formError" class="form-error" role="alert">{{ formError }}</p>
      <DialogActionFooter
        :action-label="
          t(strategy === 'replace' ? 'convert.convertAndReplace' : 'convert.startConversion')
        "
        :destructive="strategy === 'replace'"
        :action-shortcut="strategy === 'replace' ? '' : 'E'"
        :action-disabled="!!requiredHint || choosing || submitting"
        :action-disabled-hint="requiredHint"
        @confirm="confirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.form-error,
.replace-hint {
  color: var(--warning-text);
  font-size: 12px;
  line-height: 1.5;
}
.form-error {
  flex: none;
  margin: 0;
  padding: 8px 20px;
  border-top: 1px solid var(--border);
  user-select: text;
}
.replace-hint {
  margin: 8px 0 0;
}

.dialog-content-scroll {
  flex: 1;
  min-height: 0;
}

.dialog-content {
  padding: 20px;
  font-size: 14px;
  min-height: 100%;
  box-sizing: border-box;
}

.picker-box {
  min-height: 36px;
  width: 100%;
  display: block;
  text-align: start;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background-color: var(--bg-elev);
  color: var(--text);
  box-sizing: border-box;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;

  &[aria-disabled='true'] {
    opacity: 0.55;
    cursor: default;
  }

  &:hover:not([aria-disabled='true']) {
    background-color: var(--hover);
    border-color: var(--accent);
  }
}

.standalone-actions {
  margin-top: 10px;
  display: flex;
  gap: 10px;
  align-items: center;
}

.standalone-actions .picker-box {
  flex: 1;
  min-width: 0;
}

.action-button {
  min-width: 68px;
  text-align: center;
  flex-shrink: 0;
}

.selected-files-panel {
  margin-top: 12px;
  height: 192px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background-color: var(--bg);
  display: flex;
  flex-direction: column;
}

.selected-files-header {
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  color: var(--text);
  font-weight: 600;
  flex-shrink: 0;
}

.selected-files-body {
  flex: 1;
  min-height: 0;
}

.selected-files-empty {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px 12px;
  box-sizing: border-box;
  color: var(--text-weak);
}

.selected-files-scroll {
  height: 100%;
}

.selected-files-list {
  display: flex;
  flex-direction: column;
}

.selected-file-item {
  display: flex;
  gap: 12px;
  align-items: center;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
}

.selected-file-item:last-child {
  border-bottom: none;
}

.selected-file-meta {
  min-width: 0;
  flex: 1;
}

.selected-file-name,
.selected-file-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hint-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  margin-left: 6px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  vertical-align: middle;
  cursor: pointer;

  img {
    width: 15px;
    height: 15px;
    display: block;
  }

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
}

.selected-file-name {
  color: var(--text);
}

.selected-file-path {
  margin-top: 4px;
  color: var(--text-weak);
  font-size: 12px;
  user-select: text;
}

.delete-button {
  min-width: 56px;
}
.picker-box:focus-visible,
.action-button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>
