<script setup lang="ts">
import { ref, computed, onUnmounted, onMounted, useTemplateRef } from 'vue'
import type { PropType } from 'vue'
import type { LibraryTransferActionMode } from '@renderer/utils/libraryTransfer'
import singleCheckbox from './singleCheckbox.vue'
import DialogActionFooter from './DialogActionFooter.vue'
import singleRadioGroup from '@renderer/components/singleRadioGroup.vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import selectSongListDialog from './selectSongListDialog.vue'
import showConfirmDialog from '@renderer/components/confirmDialog'
import libraryUtils from '@renderer/utils/libraryUtils'
import hintIconAsset from '@renderer/assets/hint.svg?asset'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import customFileSelector from './customFileSelector/customFileSelector.vue'
import hotkeys from 'hotkeys-js'
import { t, tLabel, toLibraryDisplayName } from '@renderer/utils/translate'
import { uniqueRendererFilePaths } from '@renderer/utils/filePathComparison'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
const hintIcon = hintIconAsset

type Mode = 'scan' | 'drop' | 'playlistImport' | 'neteaseCopy'

useConfirmDialogPresence()
const props = defineProps({
  mode: { type: String as () => Mode, required: true },
  libraryName: { type: String, default: 'FilterLibrary' },
  songListUuid: { type: String },
  openSongListAfterImport: { type: Boolean, default: false },
  getPlaylistEstimate: Function as PropType<() => string | Promise<string>>,
  /** 只影响歌单选择框上那个确认按钮的措辞：网易云导入一律是复制 */
  actionMode: { type: String as PropType<LibraryTransferActionMode>, default: 'move' },
  /** neteaseCopy：当前源歌单是否允许复制后移除（自建 / 我喜欢） */
  copySource: { type: String, default: 'netease' },
  canRemoveFromPlaylist: { type: Boolean, default: false },
  confirmCallback: { type: Function, required: true },
  cancelCallback: { type: Function, required: true }
})

type SettingData = {
  isDeleteSourceFile: boolean
  isComparisonSongFingerprint: boolean
  isPushSongFingerprintLibrary: boolean
  deduplicateMode: 'library' | 'batch' | 'none'
  removeFromPlaylist: boolean
}
const COPY_SETTINGS_KEY = 'neteaseCopyToLibraryDialog'
const defaultCopySettings = (): SettingData => ({
  isDeleteSourceFile: false,
  isComparisonSongFingerprint: true,
  isPushSongFingerprintLibrary: true,
  deduplicateMode: 'library',
  removeFromPlaylist: false
})
const settingData = ref<SettingData>({
  isDeleteSourceFile: true,
  isComparisonSongFingerprint: true,
  isPushSongFingerprintLibrary: true,
  deduplicateMode: 'library',
  removeFromPlaylist: false
})
const isNeteaseCopyMode = () => props.mode === 'neteaseCopy'
const willDeleteSource = computed(
  () => (props.mode === 'scan' || props.mode === 'drop') && settingData.value.isDeleteSourceFile
)
const willRemoveFromPlaylist = computed(
  () => isNeteaseCopyMode() && props.canRemoveFromPlaylist && settingData.value.removeFromPlaylist
)
const isDestructiveAction = computed(() => willDeleteSource.value || willRemoveFromPlaylist.value)
const actionLabel = computed(() => {
  if (willDeleteSource.value) return t('import.importAndDeleteSource')
  if (willRemoveFromPlaylist.value) return t('netease.copyAndRemoveFromPlaylist')
  if (isNeteaseCopyMode()) return t('netease.copyConfirm')
  return t('common.import')
})
if (isNeteaseCopyMode()) {
  try {
    const raw = localStorage.getItem(COPY_SETTINGS_KEY)
    const parsed = raw ? (JSON.parse(raw) as Partial<SettingData>) : null
    settingData.value = {
      ...defaultCopySettings(),
      isPushSongFingerprintLibrary: parsed?.isPushSongFingerprintLibrary ?? true,
      deduplicateMode: parsed?.deduplicateMode === 'none' ? 'none' : 'library',
      isComparisonSongFingerprint: parsed?.deduplicateMode !== 'none',
      removeFromPlaylist: parsed?.removeFromPlaylist === true
    }
  } catch {
    settingData.value = defaultCopySettings()
  }
} else {
  const defaultScanSettings = {
    isDeleteSourceFile: true,
    isComparisonSongFingerprint: true,
    isPushSongFingerprintLibrary: true,
    deduplicateMode: 'library' as const
  }
  try {
    const localStorageData = localStorage.getItem('scanNewSongDialog')
    if (localStorageData == null) {
      localStorage.setItem('scanNewSongDialog', JSON.stringify(defaultScanSettings))
      settingData.value = { ...defaultScanSettings, removeFromPlaylist: false }
    } else {
      const parsedLocalStorageData = JSON.parse(localStorageData) as Partial<SettingData> | null
      settingData.value = {
        isDeleteSourceFile: parsedLocalStorageData?.isDeleteSourceFile ?? true,
        isComparisonSongFingerprint: parsedLocalStorageData?.isComparisonSongFingerprint ?? true,
        isPushSongFingerprintLibrary: parsedLocalStorageData?.isPushSongFingerprintLibrary ?? true,
        deduplicateMode:
          parsedLocalStorageData?.deduplicateMode ??
          ((parsedLocalStorageData?.isComparisonSongFingerprint ?? true) ? 'library' : 'none'),
        removeFromPlaylist: false
      }
    }
  } catch {
    settingData.value = { ...defaultScanSettings, removeFromPlaylist: false }
  }
}

const runtime = useRuntimeStore()
runtime.activeMenuUUID = ''

const selectedPaths = ref<string[]>([]) // 选中的文件和文件夹路径

// 取消记忆选中路径功能：不再从会话或本地存储中恢复
const customFileSelectorVisible = ref(false)
let clickChooseDirFlag = false
const clickChooseDir = async () => {
  if (clickChooseDirFlag || props.mode !== 'scan') return
  clickChooseDirFlag = true
  customFileSelectorVisible.value = true
  clickChooseDirFlag = false
}

const onFileSelectorConfirm = (paths: string[]) => {
  selectedPaths.value = uniqueRendererFilePaths(paths)
  if (selectedPaths.value.length > 0 && validationError.value === 'selectedPaths') {
    validationError.value = ''
  }
  customFileSelectorVisible.value = false
}

const onFileSelectorCancel = () => {
  customFileSelectorVisible.value = false
}

const selectedPathsDisplay = computed(() => {
  if (selectedPaths.value.length === 0) return ''
  let newPaths = selectedPaths.value.map((path) => {
    let parts = path.split(/[/\\]/)
    return parts[parts.length - 1] || parts[parts.length - 2] || path
  })
  let str = [] as string[]
  for (let item of newPaths) {
    str.push('"' + item + '"')
  }
  return str.join(',')
})

const songListSelected = ref('')
const selectSongListDialogShow = ref(false)
const clickChooseSongList = () => {
  selectSongListDialogShow.value = true
}
let songListSelectedPath = ''
let importingSongListUUID = ''
if (props.songListUuid) {
  importingSongListUUID = props.songListUuid
  let dirPath = libraryUtils.findDirPathByUuid(props.songListUuid)
  if (dirPath === null) {
    throw new Error(`dirPath error: ${JSON.stringify(dirPath)}`)
  }
  songListSelectedPath = dirPath
  let songListSelectedPathArr = songListSelectedPath.split('/')
  songListSelectedPathArr.shift()
  songListSelected.value = songListSelectedPathArr.join('\\')
}

const selectSongListDialogConfirm = (uuid: string) => {
  importingSongListUUID = uuid
  let dirPath = libraryUtils.findDirPathByUuid(uuid)
  if (dirPath === null) {
    throw new Error(`dirPath error: ${JSON.stringify(dirPath)}`)
  }
  songListSelectedPath = dirPath
  let songListSelectedPathArr = dirPath.split('/')
  songListSelectedPathArr.shift()
  songListSelected.value = songListSelectedPathArr.join('\\')
  if (validationError.value === 'songListPathVal') {
    validationError.value = ''
  }
  selectSongListDialogShow.value = false
}

const setCompareFingerprint = (checked: boolean) => {
  settingData.value.deduplicateMode = checked ? 'library' : 'none'
}

const persistSettings = () => {
  if (isNeteaseCopyMode()) {
    localStorage.setItem(
      COPY_SETTINGS_KEY,
      JSON.stringify({
        isPushSongFingerprintLibrary: settingData.value.isPushSongFingerprintLibrary,
        deduplicateMode: settingData.value.deduplicateMode === 'none' ? 'none' : 'library',
        removeFromPlaylist: settingData.value.removeFromPlaylist === true
      })
    )
    return
  }
  localStorage.setItem('scanNewSongDialog', JSON.stringify(settingData.value))
}

const emits = defineEmits(['cancel'])
const { dialogVisible, closeWithAnimation } = useDialogTransition()

const flashArea = ref('') // 控制动画是否正在播放
const validationError = ref<'' | 'selectedPaths' | 'songListPathVal'>('')
const closing = ref(false)
let flashTimer: ReturnType<typeof setInterval> | null = null
const clearFlashTimer = () => {
  if (flashTimer !== null) {
    clearInterval(flashTimer)
    flashTimer = null
  }
}
const flashBorder = (flashAreaName: string) => {
  clearFlashTimer()
  flashArea.value = flashAreaName
  let count = 0
  flashTimer = setInterval(() => {
    count++
    if (count >= 3) {
      clearFlashTimer()
      flashArea.value = ''
    }
  }, 500)
}

const songListSelectedDisplay = computed(() => {
  let arr = songListSelected.value.split(/[/\\]/)
  if (arr[0]) arr[0] = toLibraryDisplayName(arr[0])
  return arr.join('\\')
})

const confirm = () => {
  if (closing.value) return
  if (props.mode === 'scan') {
    if (selectedPaths.value.length === 0) {
      validationError.value = 'selectedPaths'
      if (!flashArea.value) flashBorder('selectedPaths')
      fileSelectRef.value?.scrollIntoView?.({ block: 'nearest' })
      fileSelectRef.value?.focus({ preventScroll: true })
      return
    }
  }
  if (!songListSelected.value) {
    validationError.value = 'songListPathVal'
    if (!flashArea.value) flashBorder('songListPathVal')
    songListSelectRef.value?.scrollIntoView?.({ block: 'nearest' })
    songListSelectRef.value?.focus({ preventScroll: true })
    return
  }
  validationError.value = ''
  if (props.mode === 'scan' && runtime.isProgressing) {
    void showConfirmDialog({
      title: t('dialog.hint'),
      content: [t('import.waitForTask')],
      confirmShow: false
    })
    return
  }
  closing.value = true

  if (props.mode === 'playlistImport' || props.mode === 'neteaseCopy') {
    persistSettings()
    closeWithAnimation(() => {
      if (props.mode === 'neteaseCopy') {
        ;(props.confirmCallback as Function)({
          songListUuid: importingSongListUUID,
          songListPath: songListSelectedPath,
          isPushSongFingerprintLibrary: settingData.value.isPushSongFingerprintLibrary,
          deduplicateMode: settingData.value.deduplicateMode === 'none' ? 'none' : 'library',
          removeFromPlaylist: willRemoveFromPlaylist.value
        })
        return
      }
      ;(props.confirmCallback as Function)({
        songListUuid: importingSongListUUID,
        songListPath: songListSelectedPath,
        isPushSongFingerprintLibrary: settingData.value.isPushSongFingerprintLibrary,
        deduplicateMode: settingData.value.deduplicateMode
      })
    })
    return
  }

  if (props.mode === 'scan') {
    if (props.openSongListAfterImport) {
      runtime.openSongListAfterImportUUID = importingSongListUUID
    }
    runtime.importingSongListUUID = importingSongListUUID
    runtime.isProgressing = true
    window.electron.ipcRenderer.send('startImportSongs', {
      selectedPaths: JSON.parse(JSON.stringify(selectedPaths.value)),
      songListPath: songListSelectedPath,
      isDeleteSourceFile: willDeleteSource.value,
      isComparisonSongFingerprint: settingData.value.deduplicateMode === 'library',
      isPushSongFingerprintLibrary: settingData.value.isPushSongFingerprintLibrary,
      deduplicateMode: settingData.value.deduplicateMode,
      songListUUID: importingSongListUUID
    })
    persistSettings()
    // 清除已选中的路径，为下次使用做准备
    selectedPaths.value = []
    closeWithAnimation(() => {
      ;(props.confirmCallback as Function)()
    })
  } else if (props.mode === 'drop') {
    persistSettings()
    closeWithAnimation(() => {
      ;(props.confirmCallback as Function)({
        importingSongListUUID: importingSongListUUID,
        songListPath: songListSelectedPath,
        isDeleteSourceFile: willDeleteSource.value,
        isComparisonSongFingerprint: settingData.value.deduplicateMode === 'library',
        isPushSongFingerprintLibrary: settingData.value.isPushSongFingerprintLibrary,
        deduplicateMode: settingData.value.deduplicateMode
      })
    })
  }
}

const cancel = () => {
  if (closing.value) return
  closing.value = true
  persistSettings()
  // 取消时清空当前已选，确保下次新打开为空
  selectedPaths.value = []
  closeWithAnimation(() => {
    ;(props.cancelCallback as Function)()
    emits('cancel')
  })
}

const estimateText = ref('')
const showFingerprintOptions = computed(
  () =>
    props.mode !== 'playlistImport' ||
    props.libraryName === 'FilterLibrary' ||
    props.libraryName === 'CuratedLibrary'
)
const innerStyle = computed(() =>
  props.mode === 'playlistImport' || props.mode === 'neteaseCopy'
    ? 'width: 500px; height: auto; display: flex; flex-direction: column'
    : 'width: 500px; height: 530px; display: flex; flex-direction: column'
)
const shell = useTemplateRef<HTMLElement>('shell')
const { titleId: uuid, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, cancel)
const fileSelectRef = useTemplateRef<HTMLButtonElement>('fileSelectRef')
const songListSelectRef = useTemplateRef<HTMLButtonElement>('songListSelectRef')
const isInteractiveShortcutTarget = (target: EventTarget | null) =>
  typeof Element !== 'undefined' &&
  target instanceof Element &&
  Boolean(
    target.closest(
      'button, a, input, textarea, select, [role="button"], [role="checkbox"], [role="radio"], [contenteditable]:not([contenteditable="false"])'
    )
  )
onMounted(() => {
  hotkeys('E,Enter', uuid, (event) => {
    if (isDestructiveAction.value || event.repeat || event.isComposing || event.keyCode === 229)
      return
    if (event.key === 'Enter' && isInteractiveShortcutTarget(event.target)) return
    event.preventDefault()
    confirm()
  })
  if (props.getPlaylistEstimate) {
    Promise.resolve()
      .then(props.getPlaylistEstimate)
      .then((estimate) => {
        estimateText.value = estimate
      })
      .catch((error: unknown) => console.error('Failed to read playlist import estimate', error))
  }
})

onUnmounted(() => {
  clearFlashTimer()
})
</script>
<template>
  <div
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    @pointerdown.self.prevent="shell?.focus({ preventScroll: true })"
  >
    <div
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="`${uuid}-title`"
      :style="innerStyle"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc.stop="handleEscape"
    >
      <div :id="`${uuid}-title`" class="dialog-title dialog-header">
        <span v-if="props.mode === 'neteaseCopy'">
          {{
            t('netease.copyToLibraryTitle', {
              libraryType: toLibraryDisplayName(props.libraryName)
            })
          }}
        </span>
        <span v-else-if="props.mode === 'playlistImport'">
          {{ t(props.copySource === 'qqmusic' ? 'qqMusic.importTitle' : 'netease.importTitle') }}
          ·
          {{ toLibraryDisplayName(props.libraryName) }}
        </span>
        <span v-else>{{
          t('library.importNewTracks', { libraryType: toLibraryDisplayName(props.libraryName) })
        }}</span>
      </div>
      <div style="padding: 20px; font-size: 14px; flex: 1; overflow-y: auto">
        <template v-if="props.mode === 'playlistImport'">
          <div class="netease-import-estimate">
            <div v-if="estimateText" class="netease-import-estimate__summary">
              {{ estimateText }}
            </div>
            {{ t(props.copySource === 'qqmusic' ? 'qqMusic.importHint' : 'netease.importHint') }}
            <div v-if="estimateText" class="netease-import-estimate__note">
              {{
                t(
                  props.copySource === 'qqmusic'
                    ? 'qqMusic.importEstimateCopyNote'
                    : 'netease.importEstimateCopyNote'
                )
              }}
            </div>
          </div>
        </template>
        <template v-else-if="props.mode === 'neteaseCopy'">
          <div class="netease-import-estimate">
            {{ t(props.copySource === 'qqmusic' ? 'qqMusic.copyHint' : 'netease.copyHint') }}
          </div>
        </template>
        <template v-if="props.mode === 'scan'">
          <div>{{ tLabel('library.selectFilesAndFolders') }}</div>
          <div style="margin-top: 10px">
            <button
              ref="fileSelectRef"
              class="chooseDirDiv flashing-border"
              :class="{ 'is-flashing': flashArea == 'selectedPaths' }"
              :aria-invalid="validationError === 'selectedPaths'"
              :aria-describedby="
                validationError === 'selectedPaths' ? `${uuid}-paths-error` : undefined
              "
              type="button"
              @keydown.enter.stop
              @click="clickChooseDir()"
            >
              {{ selectedPathsDisplay || t('library.clickToSelect') }}
            </button>
            <bubbleBox
              :dom="fileSelectRef || undefined"
              :title="selectedPathsDisplay || t('library.clickToSelect')"
              :max-width="320"
            />
            <p
              v-if="validationError === 'selectedPaths'"
              :id="`${uuid}-paths-error`"
              class="import-field-error selectable"
              role="alert"
            >
              {{ t('library.selectFilesAndFolders') }}
            </p>
          </div>
        </template>

        <div style="margin-top: 20px">{{ tLabel('library.selectPlaylist') }}</div>
        <div style="margin-top: 10px">
          <button
            ref="songListSelectRef"
            class="chooseDirDiv flashing-border"
            :class="{ 'is-flashing': flashArea == 'songListPathVal' }"
            :aria-invalid="validationError === 'songListPathVal'"
            :aria-describedby="
              validationError === 'songListPathVal' ? `${uuid}-playlist-error` : undefined
            "
            type="button"
            @keydown.enter.stop
            @click="clickChooseSongList()"
          >
            {{ songListSelectedDisplay || t('library.clickToSelect') }}
          </button>
          <bubbleBox
            :dom="songListSelectRef || undefined"
            :title="songListSelectedDisplay || t('library.clickToSelect')"
            :max-width="320"
          />
          <p
            v-if="validationError === 'songListPathVal'"
            :id="`${uuid}-playlist-error`"
            class="import-field-error selectable"
            role="alert"
          >
            {{ t('library.selectPlaylist') }}
          </p>
        </div>

        <div
          v-if="props.mode !== 'playlistImport' && props.mode !== 'neteaseCopy'"
          style="margin-top: 20px"
        >
          <label for="import-checkbox-deleteAfterImport" style="user-select: none">{{
            tLabel('library.deleteAfterImport')
          }}</label>
        </div>
        <div
          v-if="props.mode !== 'playlistImport' && props.mode !== 'neteaseCopy'"
          style="margin-top: 10px"
        >
          <singleCheckbox
            id="import-checkbox-deleteAfterImport"
            v-model="settingData.isDeleteSourceFile"
          />
        </div>

        <template v-if="props.mode === 'neteaseCopy' && props.canRemoveFromPlaylist">
          <div style="margin-top: 20px">
            <label for="import-checkbox-removeAfterCopy" style="user-select: none">{{
              tLabel(
                props.copySource === 'qqmusic'
                  ? 'qqMusic.removeAfterCopy'
                  : 'netease.removeAfterCopy'
              )
            }}</label>
          </div>
          <div style="margin-top: 10px; display: inline-flex; align-items: center; gap: 6px">
            <singleCheckbox
              id="import-checkbox-removeAfterCopy"
              v-model="settingData.removeFromPlaylist"
            />
            <bubbleBoxTrigger
              tag="button"
              type="button"
              class="import-hint-button"
              :title="
                t(
                  props.copySource === 'qqmusic'
                    ? 'qqMusic.removeAfterCopyHint'
                    : 'netease.removeAfterCopyHint'
                )
              "
              :aria-label="
                t(
                  props.copySource === 'qqmusic'
                    ? 'qqMusic.removeAfterCopyHint'
                    : 'netease.removeAfterCopyHint'
                )
              "
              :max-width="280"
              @mousedown.stop.prevent
              @click.stop.prevent
            >
              <img :src="hintIcon" alt="" class="theme-icon import-hint-icon" :draggable="false" />
            </bubbleBoxTrigger>
          </div>
        </template>

        <div v-if="showFingerprintOptions" style="margin-top: 20px">
          <label for="import-checkbox-addToFingerprintLibrary" style="user-select: none">{{
            tLabel('library.addToFingerprintLibrary')
          }}</label>
        </div>
        <div
          v-if="showFingerprintOptions"
          style="margin-top: 10px; display: inline-flex; align-items: center; gap: 6px"
        >
          <singleCheckbox
            id="import-checkbox-addToFingerprintLibrary"
            v-model="settingData.isPushSongFingerprintLibrary"
          />
          <bubbleBoxTrigger
            tag="button"
            type="button"
            class="import-hint-button"
            :title="t('library.fingerprintHint')"
            :aria-label="t('library.fingerprintHint')"
            :max-width="240"
            @mousedown.stop.prevent
            @click.stop.prevent
          >
            <img :src="hintIcon" alt="" class="theme-icon import-hint-icon" :draggable="false" />
          </bubbleBoxTrigger>
        </div>

        <div v-if="props.mode === 'neteaseCopy'" style="margin-top: 20px">
          <label for="import-checkbox-compareFingerprint" style="user-select: none">{{
            tLabel('netease.compareFingerprint')
          }}</label>
        </div>
        <div
          v-if="props.mode === 'neteaseCopy'"
          style="margin-top: 10px; display: inline-flex; align-items: center; gap: 6px"
        >
          <singleCheckbox
            id="import-checkbox-compareFingerprint"
            :model-value="settingData.deduplicateMode !== 'none'"
            @update:model-value="setCompareFingerprint"
          />
          <bubbleBoxTrigger
            tag="button"
            type="button"
            class="import-hint-button"
            :title="t('netease.compareFingerprintHint')"
            :aria-label="t('netease.compareFingerprintHint')"
            :max-width="280"
            @mousedown.stop.prevent
            @click.stop.prevent
          >
            <img :src="hintIcon" alt="" class="theme-icon import-hint-icon" :draggable="false" />
          </bubbleBoxTrigger>
        </div>

        <div v-if="showFingerprintOptions && props.mode !== 'neteaseCopy'" style="margin-top: 20px">
          {{ tLabel('library.deduplicateMode') }}
        </div>
        <div v-if="showFingerprintOptions && props.mode !== 'neteaseCopy'" style="margin-top: 10px">
          <singleRadioGroup
            v-model="settingData.deduplicateMode"
            :options="[
              { label: t('library.deduplicateModeLibrary'), value: 'library' },
              { label: t('library.deduplicateModeBatch'), value: 'batch' },
              { label: t('library.deduplicateModeNone'), value: 'none' }
            ]"
            name="dedupMode"
            :option-font-size="12"
          >
            <template #option="{ opt }">
              <span class="label">{{ opt.label }}</span>
              <bubbleBoxTrigger
                v-if="opt.value !== 'none'"
                tag="button"
                type="button"
                class="import-hint-button import-hint-button--inline"
                :title="
                  opt.value === 'library'
                    ? t('library.deduplicateHint')
                    : t('library.deduplicateBatchHint')
                "
                :aria-label="
                  opt.value === 'library'
                    ? t('library.deduplicateHint')
                    : t('library.deduplicateBatchHint')
                "
                :max-width="320"
                @mousedown.stop.prevent
                @click.stop.prevent
              >
                <img
                  :src="hintIcon"
                  alt=""
                  class="theme-icon import-hint-icon import-hint-icon--small"
                  :draggable="false"
                />
              </bubbleBoxTrigger>
            </template>
          </singleRadioGroup>
        </div>
      </div>

      <DialogActionFooter
        :action-label="actionLabel"
        :destructive="isDestructiveAction"
        :action-shortcut="isDestructiveAction ? '' : 'E'"
        @confirm="confirm"
        @cancel="cancel"
      />
    </div>
  </div>
  <selectSongListDialog
    v-if="selectSongListDialogShow"
    :library-name="props.libraryName"
    :action-mode="props.actionMode"
    @confirm="selectSongListDialogConfirm"
    @cancel="
      () => {
        selectSongListDialogShow = false
      }
    "
  />

  <customFileSelector
    v-model:visible="customFileSelectorVisible"
    :multi-select="true"
    :allow-mixed-selection="true"
    :initial-selected-paths="selectedPaths"
    @confirm="onFileSelectorConfirm"
    @cancel="onFileSelectorCancel"
  />
</template>
<style lang="scss" scoped>
.chooseDirDiv {
  width: 100%;
  height: 25px;
  background-color: var(--bg-elev);
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
  font-size: 14px;
  padding-left: 5px;
  line-height: 25px;
  border-radius: 3px;
  border: 1px solid var(--border);
  color: var(--text);
  box-sizing: border-box;
  &:hover {
    background-color: var(--hover);
    border-color: var(--accent);
  }
}

.formLabel {
  width: 110px;
  min-width: 110px;
  text-align: right;
  font-size: 14px;
  line-height: 20px;
  display: inline-flex;
  align-items: center;
}

/* 已统一 label 为右对齐，这里移除遗留类 */

.settingLabel {
  display: table-cell;
  text-align: right;
  font-size: 14px;
  white-space: nowrap;
  padding-right: 8px;
  height: 20px;
  line-height: 20px;
  vertical-align: middle;
}

.settingsTable {
  display: table;
  width: 100%;
  border-collapse: separate;
  border-spacing: 0 10px;
}

/* 仅对第一组表格（选择路径/歌单）启用固定布局与固定标签列宽，避免改变其他区域视觉布局 */
.settingsTable:first-of-type {
  table-layout: fixed;
}

.settingsTable:first-of-type .settingLabel {
  width: 126px;
}

.settingsRow {
  display: table-row;
}

.settingCell {
  display: table-cell;
  width: 100%;
  height: 20px;
  vertical-align: middle;
  overflow: hidden; /* 避免内容撑开表格，配合子元素省略号 */
}

.netease-import-estimate {
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-weak);
  padding: 10px;
  border-radius: 4px;
  background-color: var(--bg);
  border: 1px solid var(--border);
}

button.chooseDirDiv {
  color: var(--text);
  text-align: left;

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
}

.netease-import-estimate__summary {
  font-size: 13px;
  color: var(--text);
  margin-bottom: 6px;
}

.netease-import-estimate__note {
  margin-top: 6px;
}

.import-field-error {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--danger-text);
}

button.chooseDirDiv[aria-invalid='true'] {
  border-color: var(--danger-text);
}

.import-hint-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
}

.import-hint-button--inline {
  margin-left: 4px;
}

.import-hint-icon {
  display: block;
  width: 15px;
  height: 15px;
}

.import-hint-icon--small {
  width: 14px;
  height: 14px;
}
</style>
