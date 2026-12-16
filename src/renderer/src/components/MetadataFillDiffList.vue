<script setup lang="ts">
import {
  METADATA_FILL_COVER_DIFF,
  type MetadataFillFieldDiff
} from '@shared/metadataFillConfidence'
import { t } from '@renderer/utils/translate'

defineProps<{
  diffs: MetadataFillFieldDiff[]
}>()

function label(field: MetadataFillFieldDiff['field']) {
  return t(field === 'cover' ? 'metadata.cover' : `metadata.${field}`)
}

function text(value: string) {
  if (value === METADATA_FILL_COVER_DIFF.add) return t('metadata.confirm.coverAdded')
  if (value === METADATA_FILL_COVER_DIFF.replace) return t('metadata.confirm.coverReplace')
  if (value === METADATA_FILL_COVER_DIFF.present) return t('metadata.confirm.coverPresent')
  return value || t('metadata.review.empty')
}
</script>

<template>
  <div class="diffs">
    <div v-for="diff in diffs" :key="diff.field" class="diff">
      <span class="diff-field">{{ label(diff.field) }}</span>
      <span class="diff-before">{{ text(diff.before) }}</span>
      <span class="diff-arrow" aria-hidden="true">→</span>
      <span class="sr-only">{{ t('metadata.confirm.changeTo') }}</span>
      <span class="diff-after">{{ text(diff.after) }}</span>
    </div>
  </div>
</template>

<style scoped lang="scss">
.diffs {
  display: grid;
  gap: 5px;
  min-width: 0;
}
.diff {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr) auto minmax(0, 1fr);
  gap: 8px;
  align-items: start;
  font-size: 12px;
  line-height: 1.4;
}
.diff-field,
.diff-before,
.diff-arrow {
  color: var(--text-secondary, #888);
}
.diff-before,
.diff-after,
.diff-field {
  min-width: 0;
  overflow-wrap: anywhere;
}
.diff-before,
.diff-after {
  user-select: text;
}
.diff-after {
  color: var(--text);
}
.diff-arrow {
  padding-top: 1px;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 760px) {
  .diff {
    grid-template-columns: 64px minmax(0, 1fr);
  }
  .diff-arrow {
    display: none;
  }
  .diff-before {
    text-decoration: line-through;
  }
  .diff-after {
    grid-column: 2;

    &::before {
      content: '→ ';
      color: var(--text-secondary, #888);
    }
  }
}
</style>
