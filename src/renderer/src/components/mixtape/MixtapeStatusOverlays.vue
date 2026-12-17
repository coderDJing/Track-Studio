<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { useMixtape } from '@renderer/composables/useMixtape'
import type { useMixtapeTransportToast } from '@renderer/composables/mixtape/useMixtapeTransportToast'
import {
  externalPlaylistImportBusy,
  externalPlaylistPickerSession,
  runExternalPlaylistProjectCreate,
  triggerExternalPlaylistImport
} from '@renderer/composables/mixtape/externalPlaylistImportFlow'
import MixtapeExternalPlaylistPickerDialog from './MixtapeExternalPlaylistPickerDialog.vue'

const props = defineProps<{
  mix: Pick<
    ReturnType<typeof useMixtape>,
    | 'tracks'
    | 'mixtapeItemsLoading'
    | 'sampleClips'
    | 'mixtapePlaylistId'
    | 'outputRunning'
    | 'mixtapeDropOverlayVisible'
    | 'mixtapeDropBusy'
    | 'mixtapeDropOverlayTitle'
    | 'mixtapeDropOverlayHint'
  >
  toast: ReturnType<typeof useMixtapeTransportToast>
}>()

const { t } = useI18n()
const portableBusy = ref(false)

const showEmptyQuickstart = computed(
  () =>
    !props.mix.tracks.value.length &&
    !props.mix.mixtapeItemsLoading.value &&
    !props.mix.sampleClips.clips.value.length &&
    !props.mix.mixtapeDropOverlayVisible.value &&
    !props.mix.outputRunning.value
)

const quickstartBusy = computed(() => externalPlaylistImportBusy.value || portableBusy.value)

async function handleQuickImportPlaylist() {
  if (quickstartBusy.value) return
  await triggerExternalPlaylistImport({
    referencePlaylistId: props.mix.mixtapePlaylistId.value,
    t,
    onToast: (msg) => props.toast.showTransportToast(msg, 'polite')
  })
}

async function handleQuickImportPortable() {
  if (quickstartBusy.value) return
  portableBusy.value = true
  try {
    const res = (await window.electron.ipcRenderer.invoke('mixtape:import-portable-project', {
      referencePlaylistId: props.mix.mixtapePlaylistId.value
    })) as
      { ok?: boolean; canceled?: boolean; playlistName?: string; trackCount?: number } | undefined
    if (res?.ok) {
      props.toast.showTransportToast(
        t('mixtape.studio.portableImportDone', {
          name: res.playlistName ?? 'Mixtape',
          count: res.trackCount ?? 0
        }),
        'polite'
      )
    } else if (res && !res.canceled) {
      props.toast.showTransportToast(t('mixtape.studio.portableArchiveFailed'))
    }
  } finally {
    portableBusy.value = false
  }
}

async function handlePickerConfirm(playlistIndex: number) {
  const session = externalPlaylistPickerSession.value
  if (!session) return
  externalPlaylistPickerSession.value = null
  await runExternalPlaylistProjectCreate({
    playlistFilePath: session.filePath,
    playlistIndex,
    referencePlaylistId: session.referencePlaylistId,
    t: session.t,
    onToast: session.onToast
  })
}

function handlePickerCancel() {
  externalPlaylistPickerSession.value = null
}
</script>
<template>
  <div v-if="showEmptyQuickstart" class="mixtape-empty-quickstart" data-mixtape-empty-quickstart>
    <div class="mixtape-empty-quickstart__card">
      <div class="mixtape-empty-quickstart__title">
        {{ t('mixtape.studio.emptyQuickstart.title') }}
      </div>
      <div class="mixtape-empty-quickstart__sub">
        {{ t('mixtape.studio.emptyQuickstart.subtitle') }}
      </div>
      <div class="mixtape-empty-quickstart__actions">
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="quickstart-btn quickstart-btn--primary"
          data-quickstart-external-playlist
          :disabled="quickstartBusy"
          :title="t('mixtape.studio.emptyQuickstart.playlistHint')"
          @click="handleQuickImportPlaylist"
        >
          {{ t('mixtape.studio.importExternalPlaylist') }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="quickstart-btn"
          data-quickstart-portable-archive
          :disabled="quickstartBusy"
          :title="t('mixtape.studio.emptyQuickstart.portableHint')"
          @click="handleQuickImportPortable"
        >
          {{ t('mixtape.studio.importPortableProject') }}
        </BubbleBoxTrigger>
      </div>
    </div>
  </div>
  <MixtapeExternalPlaylistPickerDialog
    v-if="externalPlaylistPickerSession"
    :file-path="externalPlaylistPickerSession.filePath"
    :format="externalPlaylistPickerSession.format"
    :playlists="externalPlaylistPickerSession.playlists"
    :busy="externalPlaylistImportBusy"
    @confirm="handlePickerConfirm"
    @cancel="handlePickerCancel"
  />
  <Transition name="mixtape-drop-overlay">
    <div
      v-if="mix.mixtapeDropOverlayVisible.value"
      class="mixtape-drop-overlay"
      :class="{ 'is-busy': mix.mixtapeDropBusy.value }"
    >
      <div class="mixtape-drop-overlay__panel">
        <div class="mixtape-drop-overlay__title">{{ mix.mixtapeDropOverlayTitle.value }}</div>
        <div class="mixtape-drop-overlay__hint">{{ mix.mixtapeDropOverlayHint.value }}</div>
      </div>
    </div>
  </Transition>
  <Transition name="mixtape-transport-toast">
    <div
      v-if="toast.transportToastVisible.value"
      class="mixtape-transport-toast"
      :role="toast.transportToastPriority.value === 'assertive' ? 'alert' : 'status'"
      :aria-live="toast.transportToastPriority.value"
      @click="toast.dismissTransportToast()"
    >
      <div class="mixtape-transport-toast__message">{{ toast.transportToastMessage.value }}</div>
    </div>
  </Transition>
</template>
<style scoped>
.mixtape-empty-quickstart {
  position: fixed;
  inset: 76px 0 38%;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.mixtape-empty-quickstart__card {
  pointer-events: auto;
  max-width: min(460px, calc(100vw - 40px));
  padding: 14px 18px;
  border: 1px dashed color-mix(in srgb, var(--accent) 36%, var(--border));
  border-radius: 6px;
  background: color-mix(in srgb, var(--bg-elev) 90%, transparent);
  backdrop-filter: blur(6px);
  text-align: center;
  color: var(--text);
}

.mixtape-empty-quickstart__title {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
}

.mixtape-empty-quickstart__sub {
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--text-secondary);
  line-height: 1.45;
}

.mixtape-empty-quickstart__actions {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}

.quickstart-btn {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.quickstart-btn:hover:enabled {
  background: var(--hover);
  border-color: var(--accent);
}

.quickstart-btn--primary {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  background: color-mix(in srgb, var(--accent) 12%, var(--bg));
}

.quickstart-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.mixtape-drop-overlay {
  position: absolute;
  inset: 35px 0 0;
  z-index: var(--z-dialog);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  background: var(--mixtape-drop-overlay-bg);
}

.mixtape-drop-overlay__panel {
  min-width: 280px;
  max-width: min(460px, calc(100vw - 48px));
  padding: 18px 22px;
  border: 1px solid var(--mixtape-surface-overlay-border);
  border-radius: 8px;
  background: var(--mixtape-surface-overlay);
  box-shadow: 0 18px 42px var(--mixtape-surface-overlay-shadow);
  color: var(--mixtape-surface-overlay-text);
  text-align: center;
}

.mixtape-drop-overlay__title {
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
}

.mixtape-drop-overlay__hint {
  margin-top: 6px;
  color: var(--mixtape-surface-overlay-subtext);
  font-size: 13px;
  line-height: 1.45;
}

.mixtape-drop-overlay-enter-active,
.mixtape-drop-overlay-leave-active {
  transition:
    opacity 0.14s ease,
    transform 0.14s ease;
}

.mixtape-drop-overlay-enter-from,
.mixtape-drop-overlay-leave-to {
  opacity: 0;
  transform: scale(0.985);
}

.mixtape-transport-toast {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: var(--z-dialog-raised);
  width: min(360px, calc(100vw - 32px));
  box-sizing: border-box;
  padding: 11px 13px;
  border: 1px solid var(--mixtape-mask-card-error-border);
  border-radius: 8px;
  background: var(--mixtape-mask-card-error-bg);
  color: var(--text);
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.24);
  backdrop-filter: blur(10px);
  pointer-events: auto;
  cursor: pointer;
}

.mixtape-transport-toast[role='status'] {
  background: var(--bg-elev);
  border-color: var(--border);
  border-inline-start: 3px solid var(--accent);
}
.mixtape-transport-toast__message {
  font-size: 12px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.mixtape-transport-toast-enter-active,
.mixtape-transport-toast-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}

.mixtape-transport-toast-enter-from,
.mixtape-transport-toast-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
