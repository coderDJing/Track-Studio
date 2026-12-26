<script setup lang="ts">
import { onMounted, onUnmounted, watch } from 'vue'
import type { SongsAreaPaneKey } from '@renderer/stores/runtime'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { useSetHealthCheck } from './composables/useSetHealthCheck'
import SetHealthDialog from './SetHealthDialog.vue'

const props = defineProps<{
  playlistUuid: string
  playlistName: string
  pane: SongsAreaPaneKey
  visible: boolean
}>()
const emit = defineEmits<{ close: []; hide: [] }>()
const check = useSetHealthCheck(props.playlistUuid)

// 收起弹窗时释放焦点和快捷键，原窗格继续跟踪批次，直到磁盘复查结束。
function dismiss() {
  if (check.phase.value === 'running' || check.phase.value === 'rechecking') emit('hide')
  else emit('close')
}

watch(check.phase, (phase) => {
  if (props.visible || phase !== 'idle') return
  if (check.notice.value || check.state.value === 'failed') {
    const key = check.notice.value
      ? 'playlist.health.' + check.notice.value
      : 'playlist.preflightFailed'
    const message = t(key, { count: check.report.value?.counts.analysis })
    emitter.emit('songsArea/clipboardHint', { message: props.playlistName + ' · ' + message })
  }
  emit('close')
})

function itemsChanged(payload?: { uuids?: string[] }) {
  if (payload?.uuids?.includes(props.playlistUuid)) check.changed()
}

onMounted(() => {
  emitter.on('setList/itemsChanged', itemsChanged)
  void check.run()
})
onUnmounted(() => emitter.off('setList/itemsChanged', itemsChanged))
</script>

<template>
  <SetHealthDialog
    v-if="visible"
    :playlist-uuid="playlistUuid"
    :playlist-name="playlistName"
    :pane="pane"
    :check="check"
    @close="dismiss"
  />
</template>
