<script setup lang="ts">
import { computed, ref, watch, nextTick, useTemplateRef } from 'vue'
import { formatPlayerTime } from '@shared/playerTime'
import { getTrackColorDefinition } from '@shared/trackAttributes'
import type { UsbSyncConflict, UsbSyncReport, UsbSyncChoice } from '@shared/pioneerUsbSync'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import PioneerUsbTrackFacts from './PioneerUsbTrackFacts.vue'
import PioneerUsbCompareList from './PioneerUsbCompareList.vue'
const props = defineProps<{
  report: UsbSyncReport
  choices: Record<string, UsbSyncChoice>
  review: boolean
}>()
const emit = defineEmits<{ choose: [key: string, side: UsbSyncChoice]; back: [] }>()
const tr = (key: string, values?: Record<string, unknown>) => t('pioneerUsb.compare.' + key, values)
const label = (row: UsbSyncConflict) => t('pioneerUsb.field.' + row.field)
const sides = ['device', 'one'] as const
const index = ref(props.report.conflicts.length ? 0 : -1)
const current = computed(() => props.report.conflicts[index.value])
const options = computed<UsbSyncChoice[]>(() =>
  current.value?.allowBoth ? ['device', 'one', 'both'] : ['device', 'one']
)
const track = computed(() => current.value?.track)
const nav = useTemplateRef<HTMLElement>('nav')
const sidebarRef = useTemplateRef<HTMLElement>('sidebarRef')
const compareListRef = useTemplateRef<InstanceType<typeof PioneerUsbCompareList>>('compareListRef')
const pending = computed(() => props.report.conflicts.filter((c) => !props.choices[c.key]).length)
const isSequence = (row: UsbSyncConflict) => ['playlist', 'members', 'order'].includes(row.field)
function formatConflictColor(
  row: UsbSyncConflict,
  side: 'device' | 'one' | 'baseline',
  raw: string
) {
  const num = Number(raw)
  if (!Number.isInteger(num) || num <= 0 || num > 8) return t('trackAttributes.colors.none')
  if (side !== 'baseline') {
    const custom = row.versions?.[side]?.colorName
    if (custom) return custom
  }
  const def = getTrackColorDefinition(num)
  return def ? t(def.i18nKey) : raw
}
function value(row: UsbSyncConflict, side: 'device' | 'one' | 'baseline') {
  const raw = row[side]
  if (!raw) return t('pioneerUsb.empty')
  if (row.field === 'rating' && /^[0-5]$/.test(raw))
    return '★'.repeat(Number(raw)) + '☆'.repeat(5 - Number(raw)) + '  ' + raw + '/5'
  if (row.field === 'color' && /^[0-8]$/.test(raw)) return formatConflictColor(row, side, raw)
  if (row.field === 'tags') return tr('tagId', { id: raw })
  return raw
}
const details = computed(() => {
  const item = track.value
  return item
    ? [
        item.artist,
        item.bpm ? item.bpm + ' BPM' : '',
        item.key,
        item.seconds ? formatPlayerTime(item.seconds) : ''
      ]
        .filter(Boolean)
        .join('  ·  ')
    : ''
})
function outcome(row: UsbSyncConflict) {
  const pick = props.choices[row.key]
  if (!pick) return tr('unresolved')
  if (pick === 'both') return tr('copy', { name: row.copyName })
  const source = t('pioneerUsb.' + pick)
  const count = row.lists?.[pick].length
  if (row.field === 'existence' && !row[pick]) return tr('remove')
  if (isSequence(row))
    return source + ' · ' + tr(row.field === 'order' ? 'entries' : 'tracks', { n: count })
  return source + ' · ' + value(row, pick)
}
function select(i: number) {
  index.value = i
  if (props.review) emit('back')
}
function handleSidebarKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const entries = Array.from(sidebarRef.value?.querySelectorAll<HTMLElement>('.entry') ?? [])
  if (!entries.length) return
  const target =
    event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('.entry') : null
  const currentPos = target ? entries.indexOf(target) : -1
  if (currentPos < 0) return
  event.preventDefault()
  event.stopPropagation()
  let nextPos = currentPos
  if (event.key === 'ArrowDown') nextPos = (currentPos + 1) % entries.length
  else if (event.key === 'ArrowUp') nextPos = (currentPos - 1 + entries.length) % entries.length
  else if (event.key === 'Home') nextPos = 0
  else if (event.key === 'End') nextPos = entries.length - 1
  const nextEntry = entries[nextPos]
  if (!nextEntry) return
  const nextIndexAttr = nextEntry.dataset.entryIndex
  if (nextIndexAttr !== undefined) {
    select(Number(nextIndexAttr))
  }
  nextEntry.focus({ preventScroll: true })
}
function handleScalarClick(key: string, side: 'device' | 'one') {
  if (typeof window !== 'undefined' && window.getSelection?.()?.toString().trim()) return
  emit('choose', key, side)
}
function next() {
  const all = props.report.conflicts
  for (let n = 1; n <= all.length; n++) {
    const i = (index.value + n) % all.length
    if (!props.choices[all[i].key]) return select(i)
  }
}
watch([index, () => props.review], async () => {
  await nextTick()
  nav.value?.querySelector('.active')?.scrollIntoView({ block: 'nearest' })
})
defineExpose({
  dismissOverlay: () => compareListRef.value?.dismissOverlay() ?? false
})
</script>
<template>
  <div v-if="review" class="review">
    <h3>{{ tr('review') }}</h3>
    <p>{{ tr('reviewHint') }}</p>
    <button
      v-for="(row, i) in report.conflicts"
      :key="row.key"
      type="button"
      class="review-row"
      @click="select(i)"
    >
      <span>{{ label(row) }}</span>
      <strong>{{ row.name }}</strong>
      <span>{{ outcome(row) }}</span>
      <span>{{ tr('edit') }}</span>
    </button>
    <button v-if="report.exclusive" type="button" class="review-row" @click="select(-1)">
      <span>{{ tr('unique') }}</span
      ><strong>{{
        tr('tracks', { n: report.exclusive.device.length + report.exclusive.one.length })
      }}</strong>
      <span>{{ tr('auto') }}</span
      ><span>{{ tr('view') }}</span>
    </button>
    <p v-if="report.state === 'separate'">{{ tr('safe') }}</p>
  </div>
  <div v-else class="workspace">
    <div ref="sidebarRef" class="sidebar" @keydown="handleSidebarKeydown">
      <div class="section">
        <strong>{{ tr('conflicts', { n: report.conflicts.length }) }}</strong>
        <button v-if="pending" type="button" class="jump" @click="next">
          {{ tr('pending', { n: pending }) }} ›
        </button>
      </div>
      <nav ref="nav" :aria-label="tr('conflicts', { n: report.conflicts.length })">
        <BubbleBoxTrigger
          v-for="(row, i) in report.conflicts"
          :key="row.key"
          tag="button"
          type="button"
          class="entry"
          :class="{ active: index === i }"
          :data-entry-index="i"
          :tabindex="index === i ? 0 : -1"
          :aria-current="index === i"
          :title="[row.name, row.context, outcome(row)].filter(Boolean).join('\n')"
          @click="select(i)"
        >
          <span class="mark" :class="{ chosen: choices[row.key] }">{{
            choices[row.key] ? '✓' : '○'
          }}</span>
          <span class="entry-label"
            ><b>{{ row.name }}</b
            ><span
              >{{ label(row) }} ·
              {{ choices[row.key] ? t('pioneerUsb.' + choices[row.key]) : tr('unresolved') }}</span
            ></span
          >
        </BubbleBoxTrigger>
      </nav>
      <button
        v-if="report.exclusive"
        type="button"
        class="entry exclusive"
        :class="{ active: index === -1 }"
        :data-entry-index="-1"
        :tabindex="index === -1 ? 0 : -1"
        :aria-current="index === -1"
        @click="select(-1)"
      >
        <span class="mark">＋</span>
        <span class="entry-label"
          ><b>{{ tr('unique') }}</b
          ><span
            >{{
              tr('tracks', { n: report.exclusive.device.length + report.exclusive.one.length })
            }}
            · {{ tr('auto') }}</span
          ></span
        >
      </button>
    </div>
    <section v-if="current" :key="current.key" class="detail">
      <div class="subject">
        <div class="subject-title">
          <span>{{ label(current) }}</span>
          <h3>{{ current.name }}</h3>
        </div>
        <p v-if="current.context && current.context !== current.name && !track">
          {{ current.context }}
        </p>
        <template v-if="track">
          <p v-if="details">{{ details }}</p>
          <p class="path">{{ track.path }}</p>
        </template>
      </div>
      <div v-if="!isSequence(current)" class="scalars">
        <div v-if="current.baseline !== undefined" class="baseline">
          {{ tr('base') }} · {{ value(current, 'baseline') }}
        </div>
        <div
          v-for="side in sides"
          :key="side"
          role="button"
          tabindex="0"
          class="scalar-card"
          :class="{ selected: choices[current.key] === side }"
          :aria-pressed="choices[current.key] === side"
          @click="handleScalarClick(current.key, side)"
          @keydown.enter.prevent="emit('choose', current.key, side)"
          @keydown.space.prevent="emit('choose', current.key, side)"
        >
          <span>{{ t('pioneerUsb.' + side) }}</span>
          <b :class="{ stars: current.field === 'rating' }">{{ value(current, side) }}</b>
        </div>
      </div>
      <PioneerUsbTrackFacts
        v-if="current.versions"
        :items="[current.versions.device, current.versions.one]"
        :omit="current.field"
      />
      <PioneerUsbCompareList
        v-if="current.lists"
        ref="compareListRef"
        :lists="current.lists"
        :entries="['order', 'tags', 'bank'].includes(current.field)"
      />
      <div class="decision">
        <div class="radios" role="radiogroup" :aria-label="tr('keep')">
          <strong>{{ tr('keep') }}</strong>
          <label
            v-for="side in options"
            :key="side"
            :class="{ selected: choices[current.key] === side }"
          >
            <input
              type="radio"
              :name="current.key"
              :value="side"
              :checked="choices[current.key] === side"
              @change="emit('choose', current.key, side)"
            />
            {{ t('pioneerUsb.' + side) }}
          </label>
        </div>
        <span v-if="current.allowBoth">{{
          choices[current.key] === 'both' ? outcome(current) : tr('playlistOnly')
        }}</span>
        <span v-else-if="current.field === 'existence' && choices[current.key]">{{
          outcome(current)
        }}</span>
        <span v-else-if="current.field === 'tags'">{{ tr('tagHint') }}</span>
      </div>
    </section>
    <section v-else-if="report.exclusive" class="detail">
      <div class="subject">
        <h3>{{ tr('unique') }}</h3>
        <p>{{ tr('safe') }}</p>
      </div>
      <PioneerUsbCompareList ref="compareListRef" :lists="report.exclusive" exclusive />
    </section>
  </div>
</template>
<style scoped lang="scss">
.workspace,
.review {
  flex: 1;
  min-height: 0;
  font-size: 13px;
  overflow: auto;
}
.workspace {
  display: grid;
  grid-template-columns: clamp(185px, 21%, 250px) minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
}
.sidebar,
.detail {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.sidebar {
  background: var(--bg-chrome);
  border-right: 1px solid var(--border);
}
.section,
.subject-title,
.radios,
label {
  display: flex;
  align-items: center;
  gap: 8px;
}
.section {
  justify-content: space-between;
  padding: 10px 12px;
  font-size: 12px;
}
nav {
  overflow: auto;
  min-height: 0;
  flex: 1;
}
button {
  cursor: pointer;
  font: inherit;
  color: inherit;
  text-align: left;
  border: 0;
  background: none;
}
button:focus-visible,
input:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
button:hover,
label:hover {
  background: var(--hover);
}
.jump {
  color: var(--accent-text);
  padding: 3px;
  font-size: 12px;
}
.entry {
  width: 100%;
  padding: 9px 10px;
  box-sizing: border-box;
  display: flex;
  gap: 7px;
  align-items: baseline;
  border-left: 3px solid transparent;
}
.entry.active {
  border-left-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}
.entry-label {
  min-width: 0;
  display: grid;
  gap: 4px;
}
.entry-label > * {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.entry-label b {
  font-weight: 500;
  color: var(--text-bright);
}
.entry-label span,
.decision > span,
p,
.subject-title > span,
.scalars span,
.baseline,
.review-row > span:first-child {
  color: var(--text-weak);
  font-size: 12px;
}
.mark {
  color: var(--warning-text);
  font-weight: 600;
}
.chosen {
  color: var(--success-text);
}
.exclusive {
  border-top: 1px solid var(--border);
}
.exclusive .mark {
  color: var(--accent-text);
}
.detail {
  overflow: auto;
}
.subject {
  padding: 12px 14px;
  overflow-wrap: anywhere;
  max-height: 100px;
  overflow: auto;
  flex-shrink: 0;
}
.subject-title > span {
  white-space: nowrap;
}
h3 {
  font-size: 15px;
  color: var(--text-bright);
  margin: 0;
}
p {
  margin: 5px 0 0;
}
.path,
.subject,
.scalars b {
  user-select: text;
}
.scalars {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  padding: 4px 14px 14px;
  flex-shrink: 0;
  max-height: 35%;
  overflow: auto;
}
.baseline {
  grid-column: span 2;
  overflow-wrap: anywhere;
}
.scalars .scalar-card {
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  padding: 10px 12px;
  display: grid;
  gap: 8px;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.scalars .scalar-card:hover {
  background: var(--hover);
}
.scalars .scalar-card:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.scalars b {
  font-weight: 500;
  white-space: pre-wrap;
}
.scalars .stars {
  font-size: 16px;
  letter-spacing: 1px;
}
.decision {
  padding: 10px 14px;
  display: grid;
  gap: 6px;
  border-top: 1px solid var(--border);
  margin-top: auto;
  overflow-wrap: anywhere;
}
.radios {
  flex-wrap: wrap;
}
label {
  cursor: pointer;
  border: 1px solid var(--border-strong);
  padding: 5px 9px;
  border-radius: 4px;
}
.selected,
.scalars .selected {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}
input {
  margin: 0;
  accent-color: var(--accent);
}
.review {
  padding: 16px 20px;
}
.review p {
  margin: 7px 0 14px;
}
.review-row {
  display: grid;
  align-items: baseline;
  gap: 14px;
  grid-template-columns: 15% 30% 1fr auto;
  border-top: 1px solid var(--border);
  width: 100%;
  padding: 12px 6px;
  overflow-wrap: anywhere;
}
.review-row span:last-child {
  color: var(--accent-text);
}
@media (max-width: 780px) {
  .workspace {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }
  .sidebar,
  nav {
    flex-direction: row;
    display: flex;
    overflow: auto;
    flex-shrink: 0;
  }
  .sidebar {
    border-bottom: 1px solid var(--border);
  }
  .entry {
    width: 170px;
    flex-shrink: 0;
  }
  .section {
    display: none;
  }
  .radios {
    gap: 4px;
  }
  label {
    padding: 4px;
  }
}
</style>
