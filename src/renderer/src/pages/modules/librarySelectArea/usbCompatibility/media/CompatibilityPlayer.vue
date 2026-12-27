<script setup lang="ts">
import { computed, onMounted, useTemplateRef, watch } from 'vue'
import type { CatalogTrack } from '@shared/usbCompatibilityCatalog'
import type { UsbCleanupItem } from '@shared/pioneerUsbCleanup'
import { t } from '@renderer/utils/translate'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import UsbCleanupPlayer from '../../usbCleanup/UsbCleanupPlayer.vue'
import { cleanupAudioPath, type CleanupDrive } from '../../usbCleanup/usbCleanupMedia'

const props = defineProps<{ track: CatalogTrack; rootPath: string; runId: string }>()
const emit = defineEmits<{ close: [] }>()
const player = useTemplateRef<InstanceType<typeof UsbCleanupPlayer>>('player')
const drive = computed<CleanupDrive>(() => ({
  path: props.rootPath,
  libraryType: props.track.entries.deviceLibrary ? 'deviceLibrary' : 'oneLibrary'
}))
const item = computed<UsbCleanupItem | null>(() => {
  const { id, path, title, artist, durationSec } = props.track
  if (
    !props.rootPath ||
    !path ||
    /[:\x00]/.test(path) ||
    path.split(/[\\/]/).some((segment) => !segment || segment === '..' || segment === '.')
  )
    return null
  return { id, path, title, artist, durationSec, kind: 'unassigned', bytes: 0 }
})

function reveal() {
  if (item.value)
    window.electron.ipcRenderer.send(
      'show-item-in-folder',
      cleanupAudioPath(drive.value, item.value)
    )
}
const play = () => player.value?.play()
onMounted(play)
watch([() => props.track.id, () => props.runId], play, { flush: 'post' })
defineExpose({ toggle: () => player.value?.toggle(), stop: () => player.value?.stop() })
</script>

<template>
  <div class="compat-player">
    <UsbCleanupPlayer
      ref="player"
      :track="item"
      :drive="drive"
      :run-id="'compatibility-' + runId"
      :has-next="false"
      :has-previous="false"
      skip-duration-probe
      hide-skip-buttons
    />
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button"
      :disabled="!item"
      :title="t('tracks.showInFileExplorer')"
      @click="reveal"
    >
      {{ t('collectionHealth.locate') }}
    </BubbleBoxTrigger>
    <button class="button" type="button" @click="emit('close')">{{ t('common.close') }}</button>
  </div>
</template>

<style scoped lang="scss">
.compat-player {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  border-top: 1px solid var(--border);
  padding-right: 10px;
  background: var(--bg-elev);
}
.compat-player :deep(.cleanup-player) {
  border-top: 0;
  flex: 1;
}
</style>
