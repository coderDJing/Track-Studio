<script setup lang="ts">
import { externalScanStatus as status } from '@renderer/utils/externalPlaylist'
import { t } from '@renderer/utils/translate'
const dismiss = () => {
  status.value = null
}
</script>

<template>
  <aside v-if="status" class="external-scan" aria-live="polite">
    <span v-if="status.pending">{{
      t('tracks.auditionReading', { done: status.processed, total: status.total })
    }}</span>
    <template v-else>
      <details>
        <summary>
          {{ t('tracks.auditionReadFailed', { count: status.failed.length, total: status.total }) }}
        </summary>
        <ul class="selectable">
          <li v-for="path in status.failed" :key="path">{{ path }}</li>
        </ul>
      </details>
      <button type="button" @click="dismiss">{{ t('common.close') }}</button>
    </template>
  </aside>
</template>

<style scoped>
.external-scan {
  position: fixed;
  bottom: 12px;
  right: 12px;
  z-index: var(--z-dialog);
  display: flex;
  align-items: baseline;
  gap: 12px;
  max-width: min(480px, 85vw);
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-elev);
  color: var(--text);
  font-size: 13px;
}
summary,
button {
  cursor: pointer;
}
ul {
  max-height: 30vh;
  overflow: auto;
  padding-inline-start: 18px;
  overflow-wrap: anywhere;
}
button {
  color: inherit;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: 4px;
}
button:hover {
  border-color: var(--accent);
  background: var(--hover);
}
summary:focus-visible,
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>
