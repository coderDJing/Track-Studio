<script setup lang="ts">
import { computed, type PropType } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import PlaylistSearchText from './PlaylistSearchText.vue'

const props = defineProps({
  searchQuery: {
    type: String,
    default: ''
  },
  value: {
    type: [String, Number] as PropType<string | number>,
    required: true
  },
  badgeText: {
    type: String,
    required: true
  },
  badgeTitle: {
    type: String,
    required: true
  },
  onlyWhenOverflow: {
    type: Boolean,
    default: true
  }
})

const valueTitle = computed(() => String(props.value))
</script>

<template>
  <bubbleBoxTrigger
    tag="span"
    class="cell-title__text"
    :title="valueTitle"
    :only-when-overflow="onlyWhenOverflow"
  >
    <PlaylistSearchText :value="value" :query="searchQuery" />
  </bubbleBoxTrigger>
  <bubbleBoxTrigger tag="span" class="curated-artist-count-badge" :title="badgeTitle">
    {{ badgeText }}
  </bubbleBoxTrigger>
</template>

<style scoped lang="scss">
.cell-title__text {
  display: block;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.curated-artist-count-badge {
  flex: 0 0 auto;
  margin-left: auto;
  box-sizing: border-box;
  min-width: 18px;
  max-width: 56px;
  height: 16px;
  line-height: 14px;
  padding: 0 4px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--border-strong, var(--border)) 70%, transparent);
  background: color-mix(in srgb, var(--text) 10%, transparent);
  color: var(--text-weak);
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  text-shadow: none;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
