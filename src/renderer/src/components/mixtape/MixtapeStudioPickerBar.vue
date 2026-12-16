<script setup lang="ts">
import MixtapeReplacementPicker from './MixtapeReplacementPicker.vue'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import { focusSongFromGlobalSearch } from '@renderer/utils/focusSongFromGlobalSearch'
import { icloudOpen } from '@renderer/utils/icloudLibrary'
import type { StudioSourceLocation } from '@shared/mixtapeStudioSource'
import type {
  StudioExportImportRequest,
  StudioExportImportResult,
  StudioExportPicker
} from '@shared/mixtapeStudioExport'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const { t } = useI18n()
const runtime = useRuntimeStore()
const request = ref<StudioExportPicker>()
const busy = ref(false)
const error = ref('')
const sourcePlaylistId = computed(() => runtime.songsArea.songListUUID)
const source = computed(() => libraryUtils.getLibraryTreeByUUID(sourcePlaylistId.value))
const destination = computed(() => {
  const libraryName = runtime.libraryAreaSelected
  if (icloudOpen.value || (libraryName !== 'FilterLibrary' && libraryName !== 'CuratedLibrary'))
    return null
  if (source.value?.type !== 'songList') return null
  const songListUUID = sourcePlaylistId.value
  const songListPath = libraryUtils.findDirPathByUuid(songListUUID)
  return songListPath
    ? { songListUUID, songListPath, libraryName, name: source.value.dirName }
    : null
})
function handleExportPick(_event: unknown, value: StudioExportPicker) {
  icloudOpen.value = false
  request.value = value
  error.value = ''
}
async function cancel() {
  const pending = request.value
  if (!pending || busy.value) return
  request.value = undefined
  await editExportImport({ action: 'cancel', token: pending.token }).catch(() => undefined)
}
const editExportImport = (args: StudioExportImportRequest): Promise<StudioExportImportResult> =>
  window.electron.ipcRenderer.invoke('mixtape:studio-import-export', args)

async function importExport() {
  const pending = request.value
  const target = destination.value
  if (!pending || !target || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const { songListUUID, songListPath, libraryName } = target
    const result = await editExportImport({
      action: 'copy',
      token: pending.token,
      songListUUID,
      songListPath
    })
    if (request.value !== pending) return
    if (result.status === 'imported') {
      request.value = undefined
      if (runtime.songsArea.songListUUID === songListUUID) {
        await focusSongFromGlobalSearch(
          runtime,
          runtime.songsAreaPanels.activePane,
          {
            libraryName,
            songListUUID,
            filePath: result.filePath
          },
          false
        )
      }
    } else {
      const messages = {
        cancelled: 'exportImportUnavailable',
        unavailable: 'exportImportUnavailable',
        changed: 'exportFileChanged',
        'invalid-playlist': 'exportChoosePlaylist',
        failed: 'exportImportFailed'
      }
      error.value = t(`mixtape.studio.${messages[result.status]}`)
    }
  } catch (failure) {
    console.error('[mixtape] import export failed', failure)
    if (request.value === pending) error.value = t('mixtape.studio.exportImportFailed')
  } finally {
    busy.value = false
  }
}
function handleFocusSource(_event: unknown, location: StudioSourceLocation) {
  icloudOpen.value = false
  void focusSongFromGlobalSearch(runtime, runtime.songsAreaPanels.activePane, location, false)
}
function showProject(
  _event: unknown,
  item: { songListUUID: string; filePath?: string; rowKey?: string }
) {
  icloudOpen.value = false
  const pane = runtime.songsAreaPanels.activePane
  runtime.songsArea.djPlaylist = undefined
  if (item.filePath && item.rowKey) {
    void focusSongFromGlobalSearch(
      runtime,
      pane,
      { ...item, filePath: item.filePath, libraryName: 'MixtapeLibrary' },
      false
    )
  } else {
    runtime.lastSongListUUIDByLibrary.MixtapeLibrary = item.songListUUID
    runtime.libraryAreaSelected = 'MixtapeLibrary'
    runtime.songsArea.songListUUID = item.songListUUID
  }
}
function onKeydown(event: KeyboardEvent) {
  if (
    !request.value ||
    busy.value ||
    event.defaultPrevented ||
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    document.querySelector('[aria-modal="true"], .dialog-visible') ||
    (event.target instanceof Element &&
      event.target.closest('input,select,textarea,[contenteditable="true"]'))
  )
    return
  if (event.key === 'Escape') {
    event.preventDefault()
    void cancel()
  } else if (event.key === 'Enter' && destination.value) {
    event.preventDefault()
    void importExport()
  }
}
const statusText = computed(
  () => error.value || destination.value?.name || t('mixtape.studio.exportChoosePlaylist')
)
function onBarKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (
    event.key !== 'ArrowLeft' &&
    event.key !== 'ArrowRight' &&
    event.code !== 'BracketLeft' &&
    event.code !== 'BracketRight' &&
    event.key !== '[' &&
    event.key !== ']'
  )
    return
  const host = event.currentTarget as HTMLElement | null
  if (!host) return
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button:enabled')]
  if (buttons.length < 2) return
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const forward = event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
  const next = buttons[(Math.max(0, idx) + (forward ? 1 : -1) + buttons.length) % buttons.length]
  if (next) {
    event.preventDefault()
    event.stopPropagation()
    next.focus({ preventScroll: true })
  }
}
onMounted(() => {
  window.electron.ipcRenderer.on('mixtape:studio-show-project', showProject)
  window.electron.ipcRenderer.on('mixtape:studio-focus-source', handleFocusSource)
  window.electron.ipcRenderer.on('mixtape:studio-pick-export-playlist', handleExportPick)
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => {
  window.electron.ipcRenderer.removeListener('mixtape:studio-show-project', showProject)
  window.electron.ipcRenderer.removeListener('mixtape:studio-focus-source', handleFocusSource)
  window.electron.ipcRenderer.removeListener(
    'mixtape:studio-pick-export-playlist',
    handleExportPick
  )
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <MixtapeReplacementPicker />
  <div v-if="request" class="studio-picker-bar studio-export-picker" @keydown="onBarKeydown">
    <BubbleBoxTrigger
      tag="strong"
      class="studio-picker-title"
      only-when-overflow
      :title="t('mixtape.studio.importExportName', { name: request.fileName })"
    >
      {{ t('mixtape.studio.importExportName', { name: request.fileName }) }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger tag="span" role="status" only-when-overflow :title="statusText">{{
      statusText
    }}</BubbleBoxTrigger>
    <BubbleBoxTrigger
      tag="button"
      type="button"
      wrapper-tag="span"
      :disabled="busy"
      :title="t('common.cancel')"
      shortcut="Esc"
      @click="cancel"
      >{{ t('common.cancel') }}</BubbleBoxTrigger
    >
    <BubbleBoxTrigger
      tag="button"
      type="button"
      wrapper-tag="span"
      class="is-primary"
      :disabled="busy || !destination"
      :title="t('mixtape.studio.exportAddToPlaylist')"
      shortcut="Enter"
      @click="importExport"
    >
      {{ t(busy ? 'common.loading' : 'mixtape.studio.exportAddToPlaylist') }}
    </BubbleBoxTrigger>
  </div>
</template>

<style scoped>
.studio-picker-bar {
  flex: none;
  min-height: 38px;
  padding: 4px 12px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 9px;
  color: var(--text);
  background: var(--bg-elev);
  border-block-end: 1px solid var(--border);
  font-size: 12px;
}
.studio-picker-bar span[role='status'] {
  flex: 1;
  color: var(--text-secondary);
}
.studio-picker-title {
  max-width: 48%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.studio-export-picker span[role='status'] {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.studio-picker-bar :deep(button) {
  padding: 4px 9px;
  border: 1px solid var(--vscode-input-border, var(--border));
  border-radius: 4px;
  color: var(--text);
  background: var(--vscode-btn-bg, var(--bg-elev));
  cursor: pointer;
}
.studio-picker-bar :deep(button.is-primary) {
  border-color: var(--accent);
  background: var(--accent);
  color: #ffffff;
}
.studio-picker-bar :deep(button:focus-visible) {
  outline: 1px solid var(--focus-border, var(--accent));
}
.studio-picker-bar :deep(button:disabled) {
  opacity: 0.5;
  cursor: default;
}
</style>
