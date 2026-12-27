<script setup lang="ts">
import { t } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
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
  <bubbleBoxTrigger
    tag="button"
    :title="t('playlist.setAutoOrder')"
    :aria-label="t('playlist.setAutoOrder')"
    type="button"
    class="button button--compact set-auto-order-button"
    aria-haspopup="dialog"
    @click.stop="open"
  >
    <span class="full">{{ t('playlist.setAutoOrder') }}</span>
    <span class="compact">{{ t('playlist.setAutoOrderCompact') }}</span>
  </bubbleBoxTrigger>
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

.compact {
  display: none;
}

@container songs-pane-header (max-width: 480px) {
  .full {
    display: none;
  }

  .compact {
    display: inline;
  }
}
</style>
