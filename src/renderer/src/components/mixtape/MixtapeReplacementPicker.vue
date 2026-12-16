<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import { readStudioSourceGrid } from '@shared/mixtapeStudioSourceGrid'
import type {
  ReplacementCommand,
  ReplacementEvent,
  ReplacementPick
} from '@shared/mixtapeReplacement'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const { t } = useI18n(),
  runtime = useRuntimeStore(),
  ipc = window.electron.ipcRenderer
const pick = shallowRef<ReplacementPick>(),
  busy = ref(false),
  error = ref(false)
const selected = computed(() => {
  if (!pick.value) return
  const pane = runtime.songsAreaPanels.panes[runtime.songsAreaPanels.activePane]
  if (pane.selectedSongFilePath.length !== 1) return
  const key = pane.selectedSongFilePath[0]
  const row = pane.songInfoArr.find((r) => [r.mixtapeItemId, r.setItemId, r.filePath].includes(key))
  if (!row?.filePath) return
  const playlistId = row.mixtapeOriginPlaylistUuid || pane.songListUUID
  return {
    filePath: row.filePath,
    sourceSetItemId: row.setItemId,
    title: row.title || row.fileName,
    artist: row.artist,
    album: row.album,
    genre: row.genre,
    key: row.key,
    bpm: row.bpm,
    grid: readStudioSourceGrid(row) ?? undefined,
    playlistId,
    playlistPath: row.mixtapeOriginPathSnapshot || libraryUtils.findDirPathByUuid(playlistId) || ''
  }
})
watch(selected, () => {
  error.value = false
})
const send = (cmd: ReplacementCommand) => ipc.invoke('mixtape:studio-replacement', cmd)
function onEvent(_event: unknown, event: ReplacementEvent) {
  if (event.kind === 'pick') {
    pick.value = event.pick
    error.value = false
  }
  if (event.kind === 'cancel' && pick.value?.token === event.token) pick.value = undefined
}
async function finish(choose: boolean) {
  const active = pick.value,
    song = selected.value
  if (!active || busy.value || (choose && !song)) return
  busy.value = true
  try {
    const ok = await send(
      choose && song
        ? { action: 'choose', token: active.token, song: JSON.parse(JSON.stringify(song)) }
        : { action: 'cancel', token: active.token }
    )
    if (active === pick.value) {
      if (ok) pick.value = undefined
      else error.value = true
    }
  } catch {
    if (active === pick.value) error.value = true
  } finally {
    busy.value = false
  }
}
function onKeydown(event: KeyboardEvent) {
  if (
    !pick.value ||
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
    void finish(false)
  } else if (event.key === 'Enter' && selected.value) {
    event.preventDefault()
    void finish(true)
  }
}
const statusText = computed(() =>
  error.value
    ? t('mixtape.studio.replacement.unavailable')
    : selected.value?.title || t('mixtape.studio.replacement.choose')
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
  ipc.on('mixtape:studio-replacement', onEvent)
  window.addEventListener('keydown', onKeydown)
})
onUnmounted(() => {
  ipc.removeListener('mixtape:studio-replacement', onEvent)
  window.removeEventListener('keydown', onKeydown)
})
</script>
<template>
  <div v-if="pick" class="studio-picker-bar replacement-picker" @keydown="onBarKeydown">
    <BubbleBoxTrigger
      tag="strong"
      class="studio-picker-title"
      only-when-overflow
      :title="t('mixtape.studio.replacement.for', { name: pick.title })"
      >{{ t('mixtape.studio.replacement.for', { name: pick.title }) }}</BubbleBoxTrigger
    >
    <BubbleBoxTrigger tag="span" role="status" only-when-overflow :title="statusText">{{
      statusText
    }}</BubbleBoxTrigger>
    <span v-if="!error && selected && (selected.bpm || selected.key)" class="replacement-meta">
      <b v-if="selected.bpm">{{ Number(selected.bpm).toFixed(1) }} BPM</b>
      <b v-if="selected.key">{{ selected.key }}</b>
    </span>
    <BubbleBoxTrigger
      tag="button"
      type="button"
      wrapper-tag="span"
      :disabled="busy"
      :title="t('common.cancel')"
      shortcut="Esc"
      @click="finish(false)"
      >{{ t('common.cancel') }}</BubbleBoxTrigger
    >
    <BubbleBoxTrigger
      tag="button"
      type="button"
      wrapper-tag="span"
      class="is-primary"
      :disabled="busy || !selected"
      :title="t('mixtape.studio.replacement.preview')"
      shortcut="Enter"
      @click="finish(true)"
    >
      {{ t('mixtape.studio.replacement.preview') }}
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
.replacement-picker span[role='status'] {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.replacement-meta {
  flex: none !important;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.replacement-meta b {
  font-weight: 500;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  padding: 1px 6px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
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
