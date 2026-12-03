<script setup lang="ts">
import singleCheckbox from './singleCheckbox.vue'
import DialogActionFooter from './DialogActionFooter.vue'
import hotkeys from 'hotkeys-js'
import { v4 as uuidV4 } from 'uuid'
import utils from '../utils/utils'
import { computed, ref, onUnmounted, onMounted, useTemplateRef } from 'vue'
import { t, tLabel } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useDialogFocus } from '@renderer/composables/useDialogFocus'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
const uuid = uuidV4()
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
const { keepTabInDialog } = useDialogFocus(shell)
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const folderPathVal = ref('')
const error = ref('')
const choosing = ref(false)
const checking = ref(false)

async function clickChooseDir() {
  if (choosing.value || checking.value) return
  choosing.value = true
  try {
    const paths = await window.electron.ipcRenderer.invoke('select-folder', false)
    if (paths?.[0]) {
      folderPathVal.value = paths[0]
      error.value = ''
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    choosing.value = false
  }
}
const deleteSongsAfterExport = ref(false)
const willDeleteSource = computed(() => !props.forceCopyOnly && deleteSongsAfterExport.value)
const useSetOrderFileNames = ref(true)
const generateM3u8 = ref(true)
const localStorageKey = 'exportDialog'
let localStorageData = localStorage.getItem(localStorageKey)
if (localStorageData === null) {
  localStorage.setItem(
    localStorageKey,
    JSON.stringify({
      deleteSongsAfterExport: true,
      useSetOrderFileNames: true,
      folderPathVal: ''
    })
  )
  deleteSongsAfterExport.value = true
  useSetOrderFileNames.value = true
} else {
  const parsedLocalStorageData = JSON.parse(localStorageData) as {
    deleteSongsAfterExport: boolean
    useSetOrderFileNames?: boolean
    folderPathVal?: string
  }
  deleteSongsAfterExport.value = parsedLocalStorageData.deleteSongsAfterExport
  useSetOrderFileNames.value = parsedLocalStorageData.useSetOrderFileNames !== false
  if (parsedLocalStorageData.folderPathVal) {
    folderPathVal.value = parsedLocalStorageData.folderPathVal
  }
}

const saveLocalStorage = () => {
  localStorage.setItem(
    localStorageKey,
    JSON.stringify({
      deleteSongsAfterExport: deleteSongsAfterExport.value,
      useSetOrderFileNames: useSetOrderFileNames.value,
      folderPathVal: folderPathVal.value
    })
  )
}

const confirm = async () => {
  if (!folderPathVal.value || choosing.value || checking.value || !dialogVisible.value) return
  checking.value = true
  try {
    const exists = await window.electron.ipcRenderer.invoke(
      'check-path-exists',
      folderPathVal.value
    )
    if (!dialogVisible.value) return
    if (!exists) {
      error.value = t('tracks.exportPathNotExist')
      return
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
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

const cancel = () => {
  saveLocalStorage()
  closeWithAnimation(() => {
    props.cancelCallback()
  })
}

onMounted(() => {
  shell.value?.querySelector<HTMLButtonElement>('.chooseDirDiv')?.focus()
  hotkeys('E,Enter', uuid, (event) => {
    if (event.repeat || event.isComposing) return
    confirm()
    return false
  })
  hotkeys('Esc', uuid, () => {
    cancel()
    return false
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
      ref="shell"
      class="inner export-dialog"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="uuid"
      @keydown.tab.capture="keepTabInDialog"
    >
      <div :id="uuid" class="dialog-title dialog-header">
        <span>{{ t(props.title) }} {{ t('export.exportTo') }}</span>
      </div>
      <div class="export-fields">
        <div>
          <label :for="uuid + '-folder'">{{ tLabel('tracks.exportToFolder') }}</label>
          <bubbleBoxTrigger
            tag="button"
            type="button"
            :id="uuid + '-folder'"
            class="chooseDirDiv"
            :title="folderPathVal"
            :aria-label="[t('library.selectFolder'), folderPathVal].filter(Boolean).join(' · ')"
            @keydown.enter.stop
            @click="clickChooseDir"
          >
            {{ folderPathVal || t('library.selectFolder') }}
          </bubbleBoxTrigger>
          <p v-if="error" class="pathNotExistHint" role="alert">{{ error }}</p>
        </div>
        <singleCheckbox v-if="!props.forceCopyOnly" v-model="deleteSongsAfterExport">
          {{ t('tracks.deleteAfterExport') }}
        </singleCheckbox>
        <div v-else class="copyOnlyHint">{{ t('tracks.exportCopyOnlyHint') }}</div>
        <singleCheckbox v-if="props.allowSetOrderFileNames" v-model="useSetOrderFileNames">
          {{ t('tracks.useSetOrderFileNames') }}
        </singleCheckbox>
        <div v-if="props.allowSetOrderFileNames">
          <singleCheckbox v-model="generateM3u8">
            {{ t('tracks.generateM3u8') }}
          </singleCheckbox>
          <div class="copyOnlyHint wplHint">{{ t('tracks.generateWplHint') }}</div>
        </div>
      </div>
      <DialogActionFooter
        :action-label="t(willDeleteSource ? 'tracks.exportAndDeleteSource' : 'common.export')"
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

  &:hover {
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
}
</style>
