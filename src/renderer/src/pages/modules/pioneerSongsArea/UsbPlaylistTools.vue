<script setup lang="ts">
import { computed, onUnmounted } from 'vue'
import { startUsbReadTest, stopUsbReadTest, usbReadReport } from './usbReadTest'
import type { ISongInfo, IPioneerPlaylistTrack } from '../../../../../types/globals'
import type { SongsAreaPaneKey } from '@renderer/stores/runtime'
import { showPioneerUsbWriteError } from '@renderer/utils/pioneerUsbWrite'
import { t } from '@renderer/utils/translate'
import type { UsbOrderSource } from '@shared/usbOrder'
import { createUsbOrderSession, type ApplyUsbOrder } from './usbOrderSession'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'

const props = defineProps<{
  source: UsbOrderSource
  name: string
  uuid: string
  pane: SongsAreaPaneKey
  rows: IPioneerPlaylistTrack[]
  project: (row: IPioneerPlaylistTrack, i: number) => ISongInfo
  apply: ApplyUsbOrder
  refresh: () => Promise<void>
  disabled: boolean
}>()
const key = computed(() => JSON.stringify([props.source, props.uuid, props.name]))
let disposed = false
async function open() {
  const id = key.value
  const { openSetAutoOrderDialog } = await import('../songsArea/setAutoOrderDialog')
  if (disposed || id !== key.value || props.disabled || running.value) return
  try {
    const usb = createUsbOrderSession(
      { ...props.source },
      props.name,
      () => (!disposed && key.value === id && !props.disabled ? props.rows : []),
      props.project,
      props.apply,
      props.refresh
    )
    openSetAutoOrderDialog(props.uuid, props.name, props.pane, usb)
  } catch (error) {
    await showPioneerUsbWriteError(error)
  }
}
const report = computed(() =>
  usbReadReport.value?.source.usbUuid === props.source.usbUuid ? usbReadReport.value : undefined
)
const running = computed(() => !!report.value?.running)
const status = computed(() => (report.value ? t('playlist.usbReadStats', { ...report.value }) : ''))
function start() {
  if (running.value) stopUsbReadTest()
  else
    startUsbReadTest(
      { ...props.source },
      props.rows.map((song) => song.filePath)
    )
}
onUnmounted(() => {
  disposed = true
})
</script>
<template>
  <div class="usb-tools">
    <bubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button button--compact"
      :title="t('playlist.usbAutoHint')"
      :disabled="disabled || rows.length < 2 || running"
      @click="open"
      >{{ t('playlist.setAutoOrder') }}</bubbleBoxTrigger
    >
    <bubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button button--compact"
      :title="t('playlist.usbCheckHint')"
      :disabled="!running && (!!usbReadReport?.running || !rows.length)"
      @click="start"
      >{{ t(running ? 'playlist.usbStop' : 'playlist.usbCheck') }}</bubbleBoxTrigger
    >
    <span role="status">{{ status }}</span>
  </div>
</template>
<style scoped>
.usb-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
  color: var(--text-weak);
}
</style>
