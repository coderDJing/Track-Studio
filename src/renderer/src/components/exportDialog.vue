<script setup lang="ts">
import singleCheckbox from './singleCheckbox.vue'
import DialogActionFooter from './DialogActionFooter.vue'
import { runDialogShortcut } from '@renderer/utils/runDialogShortcut'
import { computed, nextTick, ref, onMounted, useTemplateRef } from 'vue'
import { t, tLabel } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
const props = defineProps({
  title: {
    type: String,
    default: ''
  },
  confirmCallback: {
    type: Function,
    required: true
  },
  cancelCallback: {
    type: Function,
    required: true
  },
  forceCopyOnly: {
    type: Boolean,
    default: false
  },
  allowSetOrderFileNames: {
    type: Boolean,
    default: false
  }
})
const shell = useTemplateRef<HTMLElement>('shell')
const { dialogVisible, closeWithAnimation } = useDialogTransition()
useConfirmDialogPresence()
const cancel = () => {
  closeWithAnimation(() => props.cancelCallback())
}
const {
  titleId: uuid,
  keepTabInDialog,
  handleEscape
} = useScopedDialogFocus(shell, cancel, {
  focusShell: false
})
const folderPathVal = ref('')
const error = ref('')
const choosing = ref(false)
const checking = ref(false)

async function clickChooseDir() {
  if (choosing.value || checking.value || !dialogVisible.value) return
  choosing.value = true
  try {
    const paths = await window.electron.ipcRenderer.invoke('select-folder', false)
    if (dialogVisible.value && typeof paths?.[0] === 'string') {
      folderPathVal.value = paths[0]
      error.value = ''
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    choosing.value = false
  }
}
const localStorageKey = 'exportDialog'
function readExportPreferences() {
  try {
    return JSON.parse(localStorage.getItem(localStorageKey) ?? '{}') as {
      deleteSongsAfterExport?: boolean
      useSetOrderFileNames?: boolean
      generateM3u8?: boolean
      folderPathVal?: string
    } | null
  } catch {
    return null
  }
}

const preferences = readExportPreferences()
const deleteSongsAfterExport = ref(preferences?.deleteSongsAfterExport === true)
const willDeleteSource = computed(() => !props.forceCopyOnly && deleteSongsAfterExport.value)
const useSetOrderFileNames = ref(preferences?.useSetOrderFileNames !== false)
const generateM3u8 = ref(preferences?.generateM3u8 !== false)
if (typeof preferences?.folderPathVal === 'string') folderPathVal.value = preferences.folderPathVal

const saveLocalStorage = () => {
  try {
    localStorage.setItem(
      localStorageKey,
      JSON.stringify({
        deleteSongsAfterExport: deleteSongsAfterExport.value,
        useSetOrderFileNames: useSetOrderFileNames.value,
        generateM3u8: generateM3u8.value,
        folderPathVal: folderPathVal.value
      })
    )
  } catch {
    // 浏览器存储不可用时，不影响用户确认的导出。
  }
}

const confirm = async () => {
  if (!folderPathVal.value || choosing.value || checking.value || !dialogVisible.value) return
  checking.value = true
  error.value = ''
  try {
    const exists = await window.electron.ipcRenderer.invoke(
      'check-path-exists',
      folderPathVal.value,
      'directory'
    )
    if (!dialogVisible.value) return
    if (!exists) {
      error.value = t('tracks.exportPathNotDirectory')
      await nextTick()
      shell.value?.querySelector<HTMLButtonElement>('.chooseDirDiv')?.focus({ preventScroll: true })
      return
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    await nextTick()
    shell.value?.focus({ preventScroll: true })
    return
  } finally {
    checking.value = false
  }
  saveLocalStorage()
  closeWithAnimation(() => {
    props.confirmCallback({
      folderPathVal: folderPathVal.value,
      deleteSongsAfterExport: willDeleteSource.value,
      useSetOrderFileNames: props.allowSetOrderFileNames && useSetOrderFileNames.value,
      generateM3u8: props.allowSetOrderFileNames && generateM3u8.value
    })
  })
}

const handleKeydown = (event: KeyboardEvent) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.key === 'Escape') handleEscape(event)
  else if (
    !willDeleteSource.value &&
    (event.key.toLowerCase() === 'e' || (event.key === 'Enter' && event.target === shell.value))
  ) {
    runDialogShortcut(event, () => void confirm())
  }
}

onMounted(() => {
  shell.value?.querySelector<HTMLButtonElement>('.chooseDirDiv')?.focus({ preventScroll: true })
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
      class="inner export-dialog"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uuid"
      @keydown.tab.capture="keepTabInDialog"
      @keydown="handleKeydown"
    >
      <div :id="uuid" class="dialog-title dialog-header">
        <span>{{ t(props.title) }} {{ t('export.exportTo') }}</span>
      </div>
      <div class="export-fields">
        <div>
          <label :for="uuid + '-folder'">{{ tLabel('tracks.exportToFolder') }}</label>
          <bubbleBoxTrigger
            tag="button"
            :id="uuid + '-folder'"
            type="button"
            class="chooseDirDiv"
            :title="folderPathVal"
            :aria-disabled="choosing || checking"
            :aria-label="[t('library.selectFolder'), folderPathVal].filter(Boolean).join(' · ')"
            @keydown.enter.stop
            @click="clickChooseDir"
          >
            {{ folderPathVal || t('library.selectFolder') }}
          </bubbleBoxTrigger>
          <p v-if="error" class="pathNotExistHint" role="alert">{{ error }}</p>
        </div>
        <singleCheckbox
          v-if="!props.forceCopyOnly"
          v-model="deleteSongsAfterExport"
          :disabled="checking"
        >
          {{ t('tracks.deleteAfterExport') }}
        </singleCheckbox>
        <div v-else class="copyOnlyHint">{{ t('tracks.exportCopyOnlyHint') }}</div>
        <singleCheckbox
          v-if="props.allowSetOrderFileNames"
          v-model="useSetOrderFileNames"
          :disabled="checking"
        >
          {{ t('tracks.useSetOrderFileNames') }}
        </singleCheckbox>
        <div v-if="props.allowSetOrderFileNames">
          <singleCheckbox v-model="generateM3u8" :disabled="checking">
            {{ t('tracks.generateM3u8') }}
          </singleCheckbox>
          <div class="copyOnlyHint wplHint">{{ t('tracks.generateWplHint') }}</div>
        </div>
      </div>
      <DialogActionFooter
        :action-label="t(willDeleteSource ? 'tracks.exportAndDeleteSource' : 'common.export')"
        :action-shortcut="willDeleteSource ? '' : 'E'"
        :destructive="willDeleteSource"
        :action-disabled="!folderPathVal || choosing || checking"
        :action-disabled-hint="!folderPathVal ? t('library.selectFolder') : ''"
        @confirm="confirm"
        @cancel="cancel"
      />
    </div>
  </div>
</template>
<style lang="scss" scoped>
.export-dialog {
  width: 450px;
  display: flex;
  flex-direction: column;
}
.export-fields {
  min-height: 0;
  overflow: auto;
  padding: 16px 20px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}
.chooseDirDiv {
  width: 100%;
  min-height: 30px;
  margin-top: 4px;
  text-align: start;
  cursor: pointer;
  background-color: var(--bg-elev);
  border: 1px solid var(--border);
  color: var(--text);
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
  font-size: 14px;
  padding: 4px 8px;
  border-radius: 3px;
  box-sizing: border-box;

  &[aria-disabled='true'] {
    cursor: wait;
  }

  &:hover:not([aria-disabled='true']) {
    background-color: var(--hover);
    border-color: var(--accent);
  }
}

.chooseDirDiv:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.copyOnlyHint {
  font-size: 13px;
  color: var(--text-weak);
  line-height: 1.5;
}

.wplHint {
  margin: 4px 0 0 28px;
}

.pathNotExistHint {
  font-size: 12px;
  color: var(--danger-text);
  margin: 4px 0 0;
  overflow-wrap: anywhere;
  line-height: 1.4;
  user-select: text;
}
</style>
