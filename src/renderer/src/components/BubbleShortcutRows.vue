<script setup lang="ts">
import type { TooltipShortcut } from '@shared/miniPlayerWindow'

defineProps<{
  title: string
  shortcut: string
  secondary: TooltipShortcut
}>()
</script>

<template>
  <div class="shortcut-rows">
    <span :class="{ 'shortcut-rows__heading': !shortcut }">{{ title }}</span>
    <span v-if="shortcut" class="shortcut-rows__keys">{{ shortcut }}</span>
    <span>{{ secondary.title }}</span>
    <span class="shortcut-rows__keys">{{ secondary.shortcut }}</span>
  </div>
</template>

<style scoped lang="scss">
.shortcut-rows {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 3px 12px;
  overflow-wrap: anywhere;
}

.shortcut-rows__heading {
  grid-column: 1 / -1;
  white-space: pre-line;
}

.shortcut-rows__keys {
  display: flex;
  gap: 6px;
  align-items: center;
}

.shortcut-rows__keys::before {
  content: '';
  flex: 0 0 16px;
  height: 16px;
  background: currentColor;
  mask: url('@renderer/assets/shortcutIcon.svg') center / contain no-repeat;
}
</style>
