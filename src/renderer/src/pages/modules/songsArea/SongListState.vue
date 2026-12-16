<script setup lang="ts">
import { t } from '@renderer/utils/translate'

defineProps<{
  overlay?: boolean
  loading?: boolean
  title?: string
  hint?: string
  alert?: boolean
  compact?: boolean
  interactive?: boolean
  reserveRightSpace?: boolean
}>()
</script>
<template>
  <div
    v-if="loading"
    class="loading-wrapper"
    :class="{ 'state-overlay': overlay }"
    role="status"
    :aria-label="t('common.loading')"
  >
    <div class="loading"></div>
  </div>
  <div
    v-else
    class="songs-area-empty-overlay unselectable"
    :class="{ 'state-compact': compact, 'state-compact--reserve-right': reserveRightSpace }"
    :role="alert ? 'alert' : 'status'"
  >
    <div class="empty-box" :class="{ 'empty-box--interactive': interactive }">
      <div class="title">{{ title }}</div>
      <div v-if="hint" class="hint">{{ hint }}</div>
      <div v-if="$slots.actions" class="state-actions">
        <slot name="actions" />
      </div>
    </div>
  </div>
</template>
<style scoped lang="scss" src="./songsArea.scss"></style>

<style scoped>
.state-overlay {
  position: absolute;
  inset: 0;
  background: var(--bg);
  z-index: 1;
}
.empty-box--interactive {
  pointer-events: auto;
  cursor: pointer;
}
.state-actions {
  margin-top: 10px;
  pointer-events: auto;
}
.songs-area-empty-overlay.state-compact {
  inset: auto auto 12px 12px;
  max-width: calc(100% - 24px);
  justify-content: flex-start;
  z-index: 6;
}
.songs-area-empty-overlay.state-compact.state-compact--reserve-right {
  max-width: calc(100% - 148px);
}
.state-compact .empty-box {
  min-width: 0;
  min-height: 0;
  flex-direction: row;
  flex-wrap: wrap;
  justify-content: flex-start;
  gap: 8px;
  padding: 6px 8px;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 5px;
  pointer-events: auto;
}
.state-compact .title {
  font-size: 12px;
}
.state-compact .state-actions {
  margin-top: 0;
}
</style>
