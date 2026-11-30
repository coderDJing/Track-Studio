<script setup lang="ts">
defineProps<{
  overlay?: boolean
  loading?: boolean
  title?: string
  hint?: string
  alert?: boolean
  compact?: boolean
}>()
</script>
<template>
  <div v-if="loading" class="loading-wrapper" :class="{ 'state-overlay': overlay }" role="status">
    <div class="loading"></div>
  </div>
  <div
    v-else
    class="songs-area-empty-overlay unselectable"
    :class="{ 'state-compact': compact }"
    :role="alert ? 'alert' : 'status'"
  >
    <div class="empty-box">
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
.state-actions {
  margin-top: 10px;
  pointer-events: auto;
}
.songs-area-empty-overlay.state-compact {
  inset: auto 12px 12px;
  justify-content: flex-start;
  z-index: 6;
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
}
.state-compact .title {
  font-size: 12px;
}
.state-compact .state-actions {
  margin-top: 0;
}
</style>
