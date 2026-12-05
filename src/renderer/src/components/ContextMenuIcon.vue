<script setup lang="ts">
import { menuIconPath, type ContextMenuAction } from './contextMenuIcons'

defineProps<{ action: ContextMenuAction }>()
</script>

<template>
  <svg class="menuIcon" viewBox="0 0 20 20" aria-hidden="true">
    <path :d="menuIconPath(action)" />
  </svg>
</template>

<style scoped>
.menuIcon {
  width: 17px;
  height: 17px;
  flex: none;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.55;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}
</style>
