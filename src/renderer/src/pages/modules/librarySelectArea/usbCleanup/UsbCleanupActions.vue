<script setup lang="ts">
import { computed, ref, shallowRef, onBeforeUnmount } from 'vue'
import type { UsbCleanupItem } from '@shared/pioneerUsbCleanup'
import { t } from '@renderer/utils/translate'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { showPioneerUsbWriteError } from '@renderer/utils/pioneerUsbWrite'
import { cleanupSource, type CleanupDrive } from './usbCleanupMedia'
import {
  addCleanupTracks,
  cleanupPlaylistMode,
  copyCleanupTracks,
  loadCleanupPlaylists,
  type LocalTarget,
  type PlaylistChoice,
  type PlaylistOption
} from './usbCleanupActions'
import UsbCleanupPlaylistDialog from './UsbCleanupPlaylistDialog.vue'

const props = defineProps<{
  tracks: readonly UsbCleanupItem[]
  drive: CleanupDrive
  runId: string
  disabled: boolean
}>()
const emit = defineEmits<{
  busy: [value: boolean]
  changed: [succeeded: boolean]
  notice: [value: string]
}>()
const copyTargets = [
  { target: 'FilterLibrary', label: 'library.copyToFilter' },
  { target: 'CuratedLibrary', label: 'library.copyToCurated' },
  { target: 'SetLibrary', label: 'usbCleanupMedia.addToSet' }
] as const
const running = ref(false)
const blocked = computed(
  () => running.value || props.disabled || !props.runId || !props.tracks.length
)
const mode = computed(() => cleanupPlaylistMode(props.tracks, props.drive))
const hint = computed(() =>
  props.tracks.length
    ? t('usbCleanupMedia.keepOriginal', { count: props.tracks.length })
    : t('usbCleanupMedia.select')
)
const dialog = shallowRef<{
  options: PlaylistOption[]
  recovery: boolean
  count: number
  finish: (choice: PlaylistChoice | null) => void
}>()
onBeforeUnmount(() => dialog.value?.finish(null))

async function run(target: LocalTarget | 'usb') {
  if (blocked.value) return
  const { drive, runId } = props
  const ids = props.tracks.map((row) => row.id)
  running.value = true
  emit('busy', true)
  emit('notice', '')
  try {
    if (target !== 'usb') {
      const count = await copyCleanupTracks(drive, runId, ids, target)
      if (count) emit('notice', t('usbCleanupMedia.copied', { count }))
      return
    }
    if (!mode.value) return
    const { libraryType, recovery } = mode.value
    const options = recovery ? [] : await loadCleanupPlaylists(drive, libraryType)
    const choice = await new Promise<PlaylistChoice | null>((finish) => {
      dialog.value = { options, recovery, count: ids.length, finish }
    })
    dialog.value = undefined
    if (!choice || runId !== props.runId) return
    let succeeded = false
    try {
      await addCleanupTracks({ ...cleanupSource(drive, runId), ...choice, libraryType, ids })
      succeeded = true
    } finally {
      // A failed write can also invalidate the scan and consume its session.
      emit('changed', succeeded)
    }
  } catch (error) {
    await showPioneerUsbWriteError(error, t('usbCleanupMedia.failed'))
  } finally {
    running.value = false
    emit('busy', false)
  }
}
</script>
<template>
  <div class="organize">
    <BubbleBoxTrigger v-for="item in copyTargets" :key="item.target" tag="span" :title="hint">
      <button type="button" class="button" :disabled="blocked" @click="run(item.target)">
        {{ t(item.label) }}
      </button>
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      tag="span"
      :title="tracks.length && !mode ? t('usbCleanupMedia.onlyAssigned') : hint"
    >
      <button type="button" class="button" :disabled="blocked || !mode" @click="run('usb')">
        {{ t(mode?.recovery ? 'usbCleanupMedia.recover' : 'usbCleanupMedia.add') }}
      </button>
    </BubbleBoxTrigger>
    <UsbCleanupPlaylistDialog
      v-if="dialog"
      :options="dialog.options"
      :recovery="dialog.recovery"
      :count="dialog.count"
      @finish="dialog.finish"
    />
  </div>
</template>
<style scoped lang="scss">
.organize {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  .button {
    white-space: nowrap;
    padding-inline: 8px;
    min-height: 26px;
    font-size: 12px;
  }
  .button:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: 1px;
  }
}
</style>
