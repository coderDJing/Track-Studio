<script setup lang="ts">
import { defineAsyncComponent, ref } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useRuntimeStore, type SongsAreaPaneKey } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'

defineProps<{ playlistUuid: string; playlistName: string; pane: SongsAreaPaneKey }>()
const runtime = useRuntimeStore()
const SetHealthSession = defineAsyncComponent(() => import('./SetHealthSession.vue'))
const session = ref<'closed' | 'visible' | 'background'>('closed')
</script>

<template>
  <bubbleBoxTrigger
    tag="button"
    wrapper-tag="span"
    wrapper-style="flex-shrink: 0"
    class="button button--compact set-health-button"
    type="button"
    aria-haspopup="dialog"
    :aria-label="t('playlist.health.title')"
    :class="{ running: session === 'background' }"
    :title="t(session === 'background' ? 'playlist.health.resume' : 'playlist.health.hint')"
    @click.stop="!runtime.confirmShow && (session = 'visible')"
  >
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M1 8h3l2-5 3 10 2-5h4"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
    <span>{{ t('playlist.health.button') }}</span>
  </bubbleBoxTrigger>
  <Teleport v-if="session !== 'closed'" to="body">
    <SetHealthSession
      :visible="session === 'visible'"
      :playlist-uuid="playlistUuid"
      :playlist-name="playlistName"
      :pane="pane"
      @hide="session = 'background'"
      @close="session = 'closed'"
    />
  </Teleport>
</template>

<style scoped>
.set-health-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.set-health-button:not(:hover) {
  color: var(--text);
}

.set-health-button.running {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 15%, var(--bg-elev));
}

.set-health-button:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

@container songs-pane-header (max-width: 700px) {
  .set-health-button span {
    display: none;
  }

  .set-health-button {
    min-width: 24px;
    padding: 0 4px;
  }
}
</style>
