<script setup lang="ts">
defineProps<{
  visible: boolean
  title: string
  description?: string
  aboveFloatingActions?: boolean
}>()
</script>

<template>
  <Transition name="songs-area-drag-hint">
    <div
      v-if="visible"
      class="songs-area-drag-hint"
      :class="{ 'songs-area-drag-hint--above-actions': aboveFloatingActions }"
      role="status"
    >
      <div class="title">{{ title }}</div>
      <div v-if="description" class="desc">{{ description }}</div>
    </div>
  </Transition>
</template>

<style scoped>
.songs-area-drag-hint {
  position: absolute;
  right: 18px;
  bottom: 18px;
  min-width: 176px;
  max-width: 320px;
  padding: 8px 12px 8px 14px;
  border-radius: 9px;
  border: 1px solid var(--drag-ghost-border, var(--border));
  background: var(--drag-ghost-bg, var(--bg-elev));
  color: var(--text);
  z-index: 9;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  box-shadow: var(--drag-ghost-shadow, 0 8px 24px rgba(0, 0, 0, 0.24));
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  overflow: hidden;
}

.songs-area-drag-hint--above-actions {
  bottom: 52px;
}

.songs-area-drag-hint::before {
  content: '';
  position: absolute;
  left: 0;
  top: 6px;
  bottom: 6px;
  width: 2.5px;
  border-radius: 0 2px 2px 0;
  background: var(--accent);
}

.songs-area-drag-hint .title {
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: 0.15px;
}

.songs-area-drag-hint .desc {
  font-size: 11px;
  line-height: 1.35;
  color: var(--text-weak);
}

.songs-area-drag-hint-enter-active,
.songs-area-drag-hint-leave-active {
  transition:
    opacity 0.16s cubic-bezier(0.2, 0, 0, 1),
    transform 0.16s cubic-bezier(0.2, 0, 0, 1);
}

.songs-area-drag-hint-enter-from,
.songs-area-drag-hint-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.97);
}
</style>
