<script setup lang="ts">
import { computed } from 'vue'
import { menuIconPath, type ContextMenuAction } from './contextMenuIcons'

const props = defineProps<{ action: ContextMenuAction }>()

const pathStyle = computed(() => {
  if (props.action.startsWith('trackAttributes.setColor.')) {
    const id = Number(props.action.slice('trackAttributes.setColor.'.length))
    if (id >= 1 && id <= 8) {
      return {
        fill: `var(--track-color-${id})`,
        stroke: `var(--track-color-${id})`
      }
    }
  }
  if (props.action.startsWith('trackAttributes.setRating.')) {
    return {
      fill: 'var(--track-star-color)',
      stroke: 'var(--track-star-color)'
    }
  }
  return undefined
})
</script>

<template>
  <svg class="menuIcon" viewBox="0 0 20 20" aria-hidden="true">
    <path :d="menuIconPath(action)" :style="pathStyle" />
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
