<script setup lang="ts">
import { t } from '@renderer/utils/translate'

const collapsed = defineModel<boolean>({ required: true })
</script>

<template>
  <button
    type="button"
    class="deck-toggle"
    data-native-space-activation
    :aria-expanded="!collapsed"
    aria-controls="horizontal-deck-workspace"
    @click="collapsed = !collapsed"
  >
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <rect x="2.5" y="3" width="15" height="14" rx="2" />
      <path d="M3 7.5h14" />
      <path :d="collapsed ? 'm7.5 10.8 2.5 2.5 2.5-2.5' : 'm7.5 13 2.5-2.5 2.5 2.5'" />
    </svg>
    <span :class="{ inactive: collapsed }">{{ t('horizontalBrowse.collapseDecks') }}</span>
    <span :class="{ inactive: !collapsed }">{{ t('horizontalBrowse.expandDecks') }}</span>
  </button>
</template>

<style scoped lang="scss">
.deck-toggle {
  display: inline-grid;
  grid-template-columns: 16px auto;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 7px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-weak);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
  &[aria-expanded='false'] {
    background: color-mix(in srgb, var(--accent) 12%, var(--bg));
    color: var(--text);
  }
  &:hover {
    background: var(--hover);
    color: var(--text);
  }
  &:focus-visible {
    outline: 1px solid var(--accent);
  }
  span {
    grid-area: 1 / 2;
  }
  .inactive {
    visibility: hidden;
  }
  svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
}
</style>
