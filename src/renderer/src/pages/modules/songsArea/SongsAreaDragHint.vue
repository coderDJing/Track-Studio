<script setup lang="ts">
defineProps<{
  visible: boolean
  title: string
  description?: string
}>()
</script>

<template>
  <Transition name="songs-area-drag-hint">
    <div v-if="visible" class="songs-area-drag-hint" role="status">
      <div class="title">{{ title }}</div>
      <div v-if="description" class="desc">{{ description }}</div>
    </div>
  </Transition>
</template>

<style scoped>
.songs-area-drag-hint {
  position: absolute;
  right: 20px;
  bottom: 20px;
  min-width: 168px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  z-index: 7;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.2);
}

.songs-area-drag-hint .title {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.2px;
}

.songs-area-drag-hint .desc {
  font-size: 11px;
  color: var(--text-weak);
}

.songs-area-drag-hint-enter-active,
.songs-area-drag-hint-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}

.songs-area-drag-hint-enter-from,
.songs-area-drag-hint-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.98);
}
</style>
