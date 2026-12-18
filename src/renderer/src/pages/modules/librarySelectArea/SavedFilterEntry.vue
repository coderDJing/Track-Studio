<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import BubbleBox from '@renderer/components/bubbleBox.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'

const props = defineProps<{
  entryId?: string
  name: string
  active: boolean
  missingCount: number
  trackCount?: number | null
}>()
const emit = defineEmits<{
  open: []
  menu: [event: MouseEvent]
  editScope: [anchor: HTMLButtonElement | null]
}>()
const entryButton = useTemplateRef<HTMLButtonElement>('entryButton')
const nameSpan = useTemplateRef<HTMLSpanElement>('nameSpan')
const warnButton = useTemplateRef<HTMLButtonElement>('warnButton')
const missingHint = computed(() =>
  props.missingCount
    ? `${t('savedFilters.unavailableTargets', { count: props.missingCount })} · ${t('savedFilters.editScope')}`
    : ''
)

function editScope() {
  emit('editScope', warnButton.value ?? entryButton.value)
}
</script>

<template>
  <div
    class="saved-filter-entry-row"
    :class="{
      'is-active': active,
      'has-missing': missingCount > 0,
      'has-count': !missingCount && typeof trackCount === 'number'
    }"
  >
    <button
      ref="entryButton"
      type="button"
      class="saved-filter-entry"
      :data-entry-id="entryId"
      :aria-current="active ? 'true' : undefined"
      @click="emit('open')"
      @contextmenu.stop.prevent="emit('menu', $event)"
    >
      <span ref="nameSpan" class="saved-filter-entry__name">{{ name }}</span>
    </button>
    <span
      v-if="!missingCount && typeof trackCount === 'number'"
      class="saved-filter-entry__count"
      aria-hidden="true"
    >
      {{ trackCount }}
    </span>
    <bubbleBoxTrigger
      v-if="missingCount"
      tag="span"
      class="saved-filter-entry__warn-anchor"
      :title="missingHint"
    >
      <button
        ref="warnButton"
        type="button"
        class="saved-filter-entry__warn"
        :aria-label="`${name} — ${missingHint}`"
        @click.stop="editScope"
      >
        !
      </button>
    </bubbleBoxTrigger>
    <BubbleBox :dom="nameSpan" :title="name" only-when-overflow />
  </div>
</template>

<style scoped>
.saved-filter-entry-row {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
  height: 26px;
  border-radius: 4px;
}
.saved-filter-entry-row:hover,
.saved-filter-entry-row.is-active {
  background-color: var(--hover);
}
.saved-filter-entry-row.is-active::before {
  position: absolute;
  inset-block: 5px;
  inset-inline-start: 0;
  width: 2px;
  border-radius: 1px;
  background: var(--accent);
  content: '';
  pointer-events: none;
}
.saved-filter-entry {
  position: relative;
  display: flex;
  align-items: center;
  flex: 1;
  box-sizing: border-box;
  min-width: 0;
  height: 100%;
  padding: 0 8px 0 23px;
  border: 0;
  border-radius: 4px;
  color: var(--text);
  background: transparent;
  font: inherit;
  font-size: 13px;
  line-height: 26px;
  text-align: start;
  cursor: pointer;
}
.saved-filter-entry-row.has-missing .saved-filter-entry,
.saved-filter-entry-row.has-count .saved-filter-entry {
  padding-right: 4px;
}
.saved-filter-entry__count {
  flex: 0 0 auto;
  min-width: 18px;
  height: 16px;
  margin-right: 6px;
  padding: 0 6px;
  box-sizing: border-box;
  border-radius: 8px;
  background-color: var(--hover);
  color: var(--text-weak);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
.saved-filter-entry-row:hover .saved-filter-entry__count,
.saved-filter-entry-row.is-active .saved-filter-entry__count {
  background-color: var(--bg-elev);
}
.saved-filter-entry__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.saved-filter-entry:focus-visible {
  outline: 1px dashed var(--text);
  outline-offset: -3px;
}
.saved-filter-entry__warn-anchor {
  flex: none;
  display: inline-flex;
  align-items: center;
  margin-right: 4px;
}
.saved-filter-entry__warn {
  display: inline-grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--warning-text) 55%, transparent);
  border-radius: 50%;
  background: color-mix(in srgb, var(--warning-text) 14%, transparent);
  color: var(--warning-text);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
}
.saved-filter-entry__warn:hover {
  background: color-mix(in srgb, var(--warning-text) 24%, transparent);
}
.saved-filter-entry__warn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
</style>
