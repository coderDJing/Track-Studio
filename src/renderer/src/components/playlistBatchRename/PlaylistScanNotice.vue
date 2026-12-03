<script setup lang="ts">
import { t } from '@renderer/utils/translate'
import type { BatchRenameSongListTarget } from './index'

defineProps<{ failed: BatchRenameSongListTarget[]; trackCount: number; disabled?: boolean }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div class="scan-notice">
    <p role="status">
      {{ t('batchRename.scanIncomplete', { failed: failed.length, count: trackCount }) }}
    </p>
    <ul class="selectable">
      <li v-for="playlist in failed" :key="playlist.uuid">{{ playlist.path || playlist.name }}</li>
    </ul>
    <button type="button" class="button" :disabled="disabled" @click="$emit('retry')">
      {{ t('common.retry') }}
    </button>
  </div>
</template>

<style scoped>
.scan-notice {
  border-inline-start: 3px solid var(--warning-text);
  padding: 4px 12px;
  font-size: 13px;
  color: var(--text);
}
p {
  margin: 0;
}
ul {
  margin: 6px 0 8px;
  padding-inline-start: 18px;
  overflow-wrap: anywhere;
  color: var(--text-weak);
}
</style>
