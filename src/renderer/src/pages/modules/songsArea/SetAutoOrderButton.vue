<script setup lang="ts">
import { t } from '@renderer/utils/translate'
import { useRuntimeStore, type SongsAreaPaneKey } from '@renderer/stores/runtime'

const props = defineProps<{ playlistUuid: string; playlistName: string; pane: SongsAreaPaneKey }>()
const runtime = useRuntimeStore()

async function open(event: MouseEvent) {
  const button = event.currentTarget
  const { playlistUuid, playlistName, pane } = props
  const { openSetAutoOrderDialog } = await import('./setAutoOrderDialog')
  if (
    props.playlistUuid !== playlistUuid ||
    props.pane !== pane ||
    runtime.confirmShow ||
    (button instanceof HTMLElement && !button.isConnected)
  )
    return
  openSetAutoOrderDialog(playlistUuid, playlistName, pane)
}
</script>

<template>
  <button
    type="button"
    class="button button--compact set-auto-order-button"
    aria-haspopup="dialog"
    @click.stop="open"
  >
    {{ t('playlist.setAutoOrder') }}
  </button>
</template>

<style scoped>
.set-auto-order-button {
  flex: 0 0 auto;
  white-space: nowrap;
}

.set-auto-order-button:not(:hover) {
  color: var(--text);
}

.set-auto-order-button:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
</style>
