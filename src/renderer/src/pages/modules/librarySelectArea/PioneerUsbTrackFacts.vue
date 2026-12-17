<script setup lang="ts">
import { computed } from 'vue'
import { formatPlayerTime } from '@shared/playerTime'
import { getTrackColorDefinition } from '@shared/trackAttributes'
import type { UsbCompareItem } from '@shared/pioneerUsbSync'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
const props = defineProps<{
  items: (UsbCompareItem | undefined)[]
  positions?: { left?: number; right?: number }
  omit?: string
}>()
defineEmits<{ close: [] }>()
const tr = (key: string) => t('pioneerUsb.compare.' + key)
const fields = computed(() => {
  const get = (item: UsbCompareItem | undefined) => {
    if (!item) return [tr('missing')]
    return [
      [item.title, item.artist].filter(Boolean).join(' · '),
      [
        item.bpm ? item.bpm + ' BPM' : '',
        item.key,
        item.seconds ? formatPlayerTime(item.seconds) : ''
      ]
        .filter(Boolean)
        .join(' · '),
      item.album,
      item.added,
      item.plays?.toString(),
      item.rating === undefined ? '' : item.rating + ' / 5',
      item.colorId
        ? item.colorName ||
          (getTrackColorDefinition(item.colorId)
            ? t(getTrackColorDefinition(item.colorId)!.i18nKey)
            : '')
        : '',
      item.comment,
      item.path
    ]
  }
  const [left, right] = props.items.map(get)
  return [
    'recording',
    'audio',
    'album',
    'added',
    'plays',
    'rating',
    'color',
    'comment',
    'file'
  ].flatMap((field, i) => {
    if (field === props.omit || (!left[i] && !right[i])) return []
    const label = ['rating', 'color', 'comment'].includes(field)
      ? t('pioneerUsb.field.' + field)
      : tr(field)
    return [{ label, left: left[i], right: right[i] }]
  })
})
</script>
<template>
  <div class="facts" :class="{ inline: positions }">
    <div v-if="positions" class="fact-row pinned">
      <BubbleBoxTrigger
        tag="button"
        type="button"
        :title="tr('close')"
        :aria-label="tr('close')"
        @click="$emit('close')"
        >×</BubbleBoxTrigger
      >
      <strong>{{ positions.left ? '#' + positions.left : '—' }}</strong>
      <strong>{{ positions.right ? '#' + positions.right : '—' }}</strong>
    </div>
    <div
      v-for="row in fields"
      :key="row.label"
      class="fact-row"
      :class="{ changed: row.left !== row.right }"
    >
      <span>{{ row.label }}</span
      ><span>{{ row.left || '—' }}</span
      ><span>{{ row.right || '—' }}</span>
    </div>
  </div>
</template>
<style scoped lang="scss">
.facts {
  overflow: auto;
  min-height: 84px;
  font-size: 12px;
  flex: 1 1 auto;
  user-select: text;
}
.facts.inline {
  flex: 0 1 166px;
  min-height: 74px;
  border-top: 1px solid var(--border-strong);
}
.fact-row {
  display: grid;
  grid-template-columns: 88px repeat(2, minmax(0, 1fr));
  border-top: 1px solid var(--border);
  overflow-wrap: anywhere;
}
.fact-row > * {
  padding: 6px 12px;
}
.fact-row > span:first-child {
  color: var(--text-weak);
}
.fact-row > *:last-child {
  border-left: 1px solid var(--border);
}
.changed {
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}
.pinned {
  position: sticky;
  top: 0;
  background: var(--bg-chrome);
  align-items: center;
}
.pinned button {
  cursor: pointer;
  border: none;
  padding: 0 12px;
  text-align: left;
  background: transparent;
  color: var(--text);
  font-size: 18px;
}
.pinned button:hover {
  color: var(--accent-text);
}
.pinned button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
</style>
