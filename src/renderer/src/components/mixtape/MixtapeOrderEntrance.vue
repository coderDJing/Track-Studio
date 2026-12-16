<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { OrderEntrance } from '@renderer/composables/mixtape/transitionDirectory'
import { formatSongHotCueTime } from '@shared/hotCues'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  entry: OrderEntrance
  showPrevious: boolean
  marked: boolean
  disabled: boolean
}>()
const emit = defineEmits<{ open: [] }>()
const { t } = useI18n()
function onEntryKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    if (!props.disabled) emit('open')
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (!['ArrowUp', 'ArrowDown', '[', ']', 'Home', 'End'].includes(event.key)) return
  const container = (event.currentTarget as HTMLElement | null)?.closest(
    'table, ul, ol, section, [role="grid"], [role="list"], div'
  )
  const root =
    container?.parentElement?.closest('table, section, [data-order-preview]') ?? container
  const entries = root ? [...root.querySelectorAll<HTMLButtonElement>('button.entry')] : []
  if (entries.length < 2) return
  const idx = entries.indexOf(event.currentTarget as HTMLButtonElement)
  if (idx < 0) return
  const forward = event.key === 'ArrowDown' || event.key === ']'
  const targetIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? entries.length - 1
        : Math.max(0, Math.min(entries.length - 1, idx + (forward ? 1 : -1)))
  if (targetIdx === idx) return
  event.preventDefault()
  event.stopPropagation()
  entries[targetIdx]?.focus({ preventScroll: true })
  entries[targetIdx]?.scrollIntoView({ block: 'nearest' })
}
const length = computed(() => {
  const beats = props.entry.beats
  const bars = Math.round(beats / 4)
  if (bars > 0 && Math.abs(beats - bars * 4) < 0.01)
    return t('mixtape.transitionSize.bars', { n: bars })
  return t('mixtape.harmonicOrder.entryBeats', {
    n: beats > 0 && beats < 0.1 ? '<0.1' : Number(beats.toFixed(1))
  })
})
const effects = computed(() =>
  props.entry.effects.map((effect) =>
    t(
      effect === 'filter' || effect === 'roll'
        ? 'mixtape.harmonicOrder.' + effect
        : 'mixtape.audition.' + effect
    )
  )
)
const stamp = (sec: number) =>
  (sec < 0 ? '−' : '') + formatSongHotCueTime(Math.abs(sec)).replace(/\.?0+$/, '')
const hint = computed(() =>
  [
    t('mixtape.harmonicOrder.listenEntry', { names: props.entry.names.join(' → ') }),
    stamp(props.entry.range.start) + ' – ' + stamp(props.entry.range.end) + ' · ' + length.value,
    ...effects.value,
    props.entry.locked && t('mixtape.transitionSize.locked'),
    props.marked && t('mixtape.review.filter')
  ]
    .filter(Boolean)
    .join('\n')
)
</script>
<template>
  <BubbleBoxTrigger
    tag="button"
    type="button"
    class="entry"
    :class="{ flagged: marked }"
    :aria-label="hint"
    :title="hint"
    :aria-disabled="disabled"
    draggable="true"
    @pointerdown.stop
    @mousedown.stop
    @dragstart.stop.prevent
    @dblclick.stop
    @keydown="onEntryKeydown"
    @keyup.space.stop
    @click.stop="!disabled && emit('open')"
  >
    <small v-if="showPrevious" class="entry-source">{{
      t('mixtape.harmonicOrder.entryFrom', { title: entry.previous.title })
    }}</small>
    <svg v-if="marked" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 14V2.5c3-2 5.5 1.7 9 0v7c-3.5 1.5-6-1.5-9 0" />
    </svg>
    <svg v-if="entry.locked" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5.5 6V4a2.5 2.5 0 0 1 5 0v2M3.5 6h9v7h-9z" />
    </svg>
    <span>{{
      effects[0] ||
      (entry.ids.length > 2 ? t('mixtape.harmonicOrder.entryTracks', { n: entry.ids.length }) : '')
    }}</span>
    {{ length }}
    <svg class="open" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 12l8-8M5 4h7v7" /></svg>
  </BubbleBoxTrigger>
</template>
<style scoped>
.entry {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 4px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text);
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
.entry:hover,
.entry:focus-visible {
  color: var(--accent);
  background: var(--hover);
}
.entry:focus-visible {
  outline: 1px solid var(--focus-border, var(--accent));
}
.entry[aria-disabled='true'] {
  opacity: 0.5;
  cursor: default;
}
.entry svg {
  height: 12px;
  width: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.entry.flagged svg:first-child {
  color: var(--warning-text);
}
.entry .open {
  width: 10px;
  height: 10px;
  color: var(--text-weak);
}
.entry-source {
  max-width: 12em;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text-weak);
}
@media (max-width: 880px) {
  .entry-source {
    max-width: 6em;
  }
}
.entry span:empty {
  display: none;
}
</style>
