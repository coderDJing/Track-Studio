<script setup lang="ts">
import { useI18n } from 'vue-i18n'

defineProps<{
  active: string
  items: { key: string; labelKey: string; kind: 'curve' | 'stem' | 'loop-source' | 'loop-repeat' }[]
}>()

const { t } = useI18n()
</script>

<template>
  <div class="envelope-preview-heading">
    <span class="envelope-preview-heading__title">{{ t('mixtape.workspace.envelopes') }}</span>
    <div class="envelope-preview-heading__legend">
      <span
        v-for="item in items"
        :key="item.key"
        class="envelope-preview-heading__item"
        :class="[{ 'is-active': item.key === active }, 'is-' + item.kind]"
        :style="{ '--legend-ink': `var(--mixtape-preview-${item.key})` }"
      >
        <span class="envelope-preview-heading__swatch" aria-hidden="true"></span>
        {{ t(item.labelKey) }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.envelope-preview-heading {
  position: relative;
  z-index: 11;
  display: flex;
  align-items: center;
  gap: 12px;
  height: 26px;
  padding-inline: var(--workspace-inset);
  background: var(--bg);
  white-space: nowrap;
  font-size: 11px;
}

.envelope-preview-heading__title {
  flex: none;
  font-weight: 600;
  color: var(--text);
}

.envelope-preview-heading__legend {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 3px;
  overflow-x: auto;
  scrollbar-width: thin;
}

.envelope-preview-heading__item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 6px;
  border-radius: 3px;
  color: var(--text-secondary);
}

.envelope-preview-heading__item.is-active {
  background: color-mix(in srgb, var(--legend-ink) 14%, var(--bg-elev));
  color: var(--text);
}

.envelope-preview-heading__swatch {
  width: 10px;
  height: 2px;
  border-radius: 1px;
  background: var(--legend-ink);
}

.is-stem .envelope-preview-heading__swatch {
  height: 6px;
}

.is-loop-source .envelope-preview-heading__swatch {
  height: 7px;
  background: var(--mixtape-loop-overview-source-bg);
  box-shadow: inset 0 0 0 1px var(--mixtape-loop-overview-source-border);
}

.is-loop-repeat .envelope-preview-heading__swatch {
  height: 7px;
  background: var(--mixtape-preview-loop-pattern);
}
</style>
