<script setup lang="ts">
import { computed, ref, watch, useTemplateRef, shallowRef } from 'vue'
import { formatPlayerTime } from '@shared/playerTime'
import { formatSongHotCueTime } from '@shared/hotCues'
import type { UsbComparison, UsbCompareItem } from '@shared/pioneerUsbSync'
import { useFixedVirtualList } from '@renderer/components/customFileSelector/useFixedVirtualList'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import PioneerUsbTrackFacts from './PioneerUsbTrackFacts.vue'
import { compareUsbLists, type UsbDiffCell } from './usbConflictDiff'

const props = defineProps<{ lists: UsbComparison; exclusive?: boolean; entries?: boolean }>()
const tr = (key: string, values?: Record<string, unknown>) => t('pioneerUsb.compare.' + key, values)
const query = ref('')
const changes = ref(false)
const reference = ref<'both' | 'device' | 'one'>('both')
const columns = ['left', 'right'] as const
const sides = computed(() => ({
  left: reference.value === 'both' ? ('device' as const) : ('base' as const),
  right: reference.value === 'device' ? ('device' as const) : ('one' as const)
}))
const left = computed(() => props.lists[sides.value.left] ?? [])
const right = computed(() => props.lists[sides.value.right])
const diff = computed(() => compareUsbLists(left.value, right.value))
const cellDetail = (item: UsbCompareItem) => {
  if (item.slot !== undefined)
    return [
      item.artist,
      formatSongHotCueTime(item.start) +
        (item.end !== undefined && item.end >= 0 ? ' → ' + formatSongHotCueTime(item.end) : '')
    ]
      .filter(Boolean)
      .join(' · ')
  if (item.count !== undefined) return tr('tracks', { n: item.count })
  return [item.artist, item.key].filter(Boolean).join(' · ') || item.path || ''
}
const tooltip = (item: UsbCompareItem) =>
  [item.title, cellDetail(item), item.path].filter((v, i, a) => v && a.indexOf(v) === i).join('\n')
const rows = computed(() => {
  const text = query.value.trim().toLowerCase()
  if (!text && !changes.value) return diff.value.rows
  return diff.value.rows.filter(
    (row) =>
      (!changes.value || row.different) &&
      (!text ||
        columns.some((side) => {
          const item = row[side]?.item
          return (
            item &&
            [item.title, item.artist, item.path, item.key].some((v) =>
              v?.toLowerCase().includes(text)
            )
          )
        }))
  )
})
const rowHeight = 44
const { totalHeight, visibleEntries, offsetTop, attachViewport, resetScroll } = useFixedVirtualList(
  rows,
  { rowHeight, overscan: 4 }
)
const scroll = useTemplateRef<HTMLElement>('scroll')
watch(scroll, attachViewport, { flush: 'post' })
const focus = shallowRef<{ left?: number; right?: number }>()
const selected = computed(() => [
  left.value[(focus.value?.left ?? 0) - 1],
  right.value[(focus.value?.right ?? 0) - 1]
])
function showFacts(side: 'left' | 'right', cell: UsbDiffCell, fromPointer = false) {
  if (props.entries) return
  if (fromPointer && typeof window !== 'undefined' && window.getSelection()?.toString().trim()) {
    return
  }
  focus.value =
    focus.value?.[side] === cell.position
      ? undefined
      : side === 'left'
        ? { left: cell.position, right: cell.peer }
        : { left: cell.peer, right: cell.position }
}
function closeFacts() {
  const restoreTarget = scroll.value?.querySelector<HTMLElement>('.cell.inspected') ?? scroll.value
  focus.value = undefined
  restoreTarget?.focus({ preventScroll: true })
}
watch([query, changes, reference], () => {
  resetScroll()
  focus.value = undefined
})
function summary(items: UsbCompareItem[]) {
  const count = tr(props.entries ? 'entries' : 'tracks', { n: items.length })
  if (props.entries || !items.length || !items.every((item) => item.seconds)) return count
  return count + ' · ' + formatPlayerTime(items.reduce((total, item) => total + item.seconds!, 0))
}
const summaries = computed(() => ({ left: summary(left.value), right: summary(right.value) }))
function badge(cell: UsbDiffCell) {
  if (cell.status === 'moved') return tr('to', { n: cell.peer })
  return tr(cell.status)
}
function handleSearchEscape(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (query.value) {
    event.preventDefault()
    event.stopPropagation()
    query.value = ''
  }
}
function dismissOverlay(): boolean {
  if (focus.value) {
    closeFacts()
    return true
  }
  return false
}
defineExpose({ dismissOverlay })
</script>
<template>
  <div class="comparison">
    <div class="filters">
      <div v-if="!exclusive" class="counters">
        <span class="left-only">{{ tr('leftOnly', { n: diff.leftOnly }) }}</span>
        <span class="right-only">{{ tr('rightOnly', { n: diff.rightOnly }) }}</span>
        <span class="movement">{{ tr('moves', { n: diff.moved }) }}</span>
        <span v-if="diff.changed">{{ tr('edits', { n: diff.changed }) }}</span>
      </div>
      <select v-if="lists.base" v-model="reference" :aria-label="tr('reference')">
        <option value="both">{{ tr('sideBySide') }}</option>
        <option value="device">{{ tr('base') }} / Device Library</option>
        <option value="one">{{ tr('base') }} / OneLibrary</option>
      </select>
      <label v-if="!exclusive"
        ><input v-model="changes" type="checkbox" />{{ tr('differences') }}</label
      >
      <input
        v-model="query"
        type="search"
        :placeholder="tr('search')"
        :aria-label="tr('search')"
        @keydown.esc="handleSearchEscape"
      />
    </div>
    <div class="pair headings">
      <div v-for="side in columns" :key="side" class="heading">
        <strong>{{ sides[side] === 'base' ? tr('base') : t('pioneerUsb.' + sides[side]) }}</strong>
        <span>{{ summaries[side] }}</span>
      </div>
    </div>
    <div ref="scroll" class="comparison-scroll" tabindex="0">
      <div v-if="!rows.length" class="none">
        {{ tr(query ? 'noResults' : changes ? 'sameList' : 'noItems') }}
      </div>
      <div :style="{ height: totalHeight + 'px' }">
        <div :style="{ transform: 'translateY(' + offsetTop + 'px)' }">
          <div
            v-for="{ item: row, index } in visibleEntries"
            :key="index"
            class="pair"
            :style="{ height: rowHeight + 'px' }"
          >
            <template v-for="side in columns" :key="side">
              <BubbleBoxTrigger
                v-if="row[side]"
                :title="tooltip(row[side].item)"
                :max-width="520"
                class="cell"
                :class="[
                  side,
                  row[side].status,
                  { inspected: focus?.[side] === row[side].position, interactive: !entries }
                ]"
                :role="entries ? undefined : 'button'"
                :tabindex="entries ? undefined : 0"
                :aria-pressed="entries ? undefined : focus?.[side] === row[side].position"
                @click="showFacts(side, row[side], true)"
                @keydown.enter.prevent="!$event.repeat && showFacts(side, row[side])"
                @keydown.space.prevent="!$event.repeat && showFacts(side, row[side])"
              >
                <span class="position">{{
                  row[side].item.slot === undefined
                    ? row[side].position
                    : String.fromCharCode(64 + row[side].item.slot!)
                }}</span>
                <div class="info">
                  <div>
                    <b>{{ row[side].item.title }}</b
                    ><small v-if="row[side].repeated">{{
                      tr('occurrence', { n: row[side].occurrence })
                    }}</small>
                  </div>
                  <span>{{ cellDetail(row[side].item) }}</span>
                </div>
                <span v-if="!exclusive && row[side].status !== 'same'" class="badge">{{
                  badge(row[side])
                }}</span>
                <div v-if="!entries" class="numbers">
                  <span v-if="row[side].item.bpm">{{ row[side].item.bpm }} BPM</span>
                  <span v-if="row[side].item.seconds">{{
                    formatPlayerTime(row[side].item.seconds!)
                  }}</span>
                </div>
              </BubbleBoxTrigger>
              <div v-else class="cell blank" aria-hidden="true"></div>
            </template>
          </div>
        </div>
      </div>
    </div>
    <PioneerUsbTrackFacts v-if="focus" :items="selected" :positions="focus" @close="closeFacts" />
  </div>
</template>
<style scoped lang="scss">
.comparison {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 190px;
  font-size: 12px;
}
.filters,
.counters,
.heading,
label,
.cell,
.info > div {
  display: flex;
  align-items: center;
}
.filters {
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 14px;
  border-top: 1px solid var(--border);
}
.counters {
  margin-right: auto;
  gap: 12px;
  flex-wrap: wrap;
}
label {
  gap: 5px;
  cursor: pointer;
  white-space: nowrap;
}
input[type='checkbox'] {
  accent-color: var(--accent);
  margin: 0;
}
select,
input[type='search'] {
  box-sizing: border-box;
  font: inherit;
  color: var(--text);
  background: var(--bg-elev);
  border: 1px solid var(--border-strong);
  height: 24px;
  border-radius: 3px;
  padding: 0 6px;
}
select {
  max-width: 158px;
}
input[type='search'] {
  width: 164px;
  min-width: 100px;
}
.pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.headings {
  background: var(--bg-chrome);
  border-block: 1px solid var(--border);
}
.heading {
  gap: 4px 12px;
  padding: 7px 12px;
  justify-content: space-between;
  flex-wrap: wrap;
}
.heading span,
.position,
.info > span,
.numbers,
.none {
  color: var(--text-weak);
}
.heading:nth-child(2),
.cell:nth-child(2) {
  border-left: 1px solid var(--border-strong);
}
.comparison-scroll {
  overflow: auto;
  flex: 1;
  min-height: 0;
  outline-offset: -1px;
  scrollbar-gutter: stable;
}
.none {
  text-align: center;
  padding: 30px;
}
.cell {
  padding: 0 12px 0 6px;
  gap: 8px;
  min-width: 0;
  border-bottom: 1px solid var(--border);
  font-variant-numeric: tabular-nums;
  box-sizing: border-box;
  user-select: text;
}
.interactive {
  cursor: pointer;
}
.cell.inspected,
.cell:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
  background: color-mix(in srgb, var(--accent) 17%, transparent);
}
.cell:hover {
  background: var(--hover);
}
.position {
  text-align: right;
  min-width: 25px;
  font-size: 11px;
}
.info {
  min-width: 0;
  flex: 1;
}
.info b,
.info > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: block;
  line-height: 17px;
}
.info b {
  font-size: 13px;
  color: var(--text-bright);
  font-weight: 500;
}
.info small {
  margin-left: 6px;
  color: var(--text-weak);
  white-space: nowrap;
  font-size: 11px;
}
.numbers {
  display: grid;
  text-align: right;
  font-size: 11px;
  line-height: 16px;
}
.blank {
  background: var(--bg-chrome);
}
.left-only,
.left.only {
  --tone: var(--warning-text);
}
.right-only,
.right.only {
  --tone: var(--success-text);
}
.movement,
.moved,
.changed {
  --tone: var(--accent-text);
}
.counters span {
  color: var(--tone, var(--text-weak));
}
.only,
.moved,
.changed {
  background: color-mix(in srgb, var(--tone) 9%, transparent);
  box-shadow: inset 2px 0 var(--tone);
}
.badge {
  font-size: 11px;
  color: var(--tone);
  white-space: nowrap;
}
@media (max-width: 900px) {
  .cell {
    padding-inline: 3px 6px;
    gap: 5px;
  }
  .numbers {
    font-size: 10px;
  }
  .filters {
    gap: 6px;
  }
  .counters {
    gap: 8px;
  }
  .position {
    min-width: 17px;
  }
}
</style>
