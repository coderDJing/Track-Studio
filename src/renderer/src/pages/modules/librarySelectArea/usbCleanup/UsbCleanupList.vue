<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { formatPlayerTime } from '@shared/playerTime'
import type { UsbCleanupItem, UsbCleanupKind } from '@shared/pioneerUsbCleanup'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useFixedVirtualList } from '@renderer/components/customFileSelector/useFixedVirtualList'
import type { PioneerDriveIcon } from '../useRekordboxSourceIcons'
import UsbCleanupWaveform from './UsbCleanupWaveform.vue'
import UsbCleanupPlayer from './UsbCleanupPlayer.vue'
import {
  tr,
  art,
  formatSpace,
  historyText,
  issueText,
  itemName,
  itemTooltip,
  listRows,
  canSelect,
  isAudio,
  changeSelection,
  type CleanupSort
} from './usbCleanupRows'

const props = defineProps<{
  items: UsbCleanupItem[]
  kind: UsbCleanupKind
  checked: ReadonlySet<string>
  drive: PioneerDriveIcon
  runId: string
  busy: boolean
  scanning: boolean
  repairCount: number
  repairDisabled: string
}>()
const emit = defineEmits<{ select: [checked: Set<string>]; repair: [] }>()
const audio = computed(() => props.kind === 'unassigned' || props.kind === 'orphan')
const player = useTemplateRef<InstanceType<typeof UsbCleanupPlayer>>('player')
const query = ref('')
const sort = ref<CleanupSort>('bytes')
const descending = ref(true)
const playingId = ref('')
const historyId = ref('')
const anchor = ref('')
const rows = computed(() =>
  listRows(props.items, props.kind, query.value, sort.value, descending.value)
)
const current = computed(() => rows.value.findIndex((row) => row.id === playingId.value))
const activeTrack = computed(() => rows.value[current.value] ?? null)
const expanded = computed(() =>
  historyId.value ? rows.value.find((row) => row.id === historyId.value) : null
)
const disabled = computed(() => props.busy || !props.runId)
const rowHeight = 48
const viewport = useTemplateRef<HTMLElement>('viewport')
const { totalHeight, visibleEntries, offsetTop, attachViewport, resetScroll, scrollToIndex } =
  useFixedVirtualList(rows, { rowHeight, overscan: 3 })
watch(viewport, attachViewport, { flush: 'post' })
watch(
  () => props.kind,
  () => {
    query.value = ''
    if (sort.value === 'history' || sort.value === 'duration') sort.value = 'bytes'
  }
)
watch([query, () => props.kind, () => props.runId], () => {
  player.value?.stop()
  playingId.value = ''
  historyId.value = ''
  anchor.value = ''
  resetScroll()
})
function sortBy(column: CleanupSort) {
  descending.value = sort.value === column ? !descending.value : column !== 'name'
  sort.value = column
  resetScroll()
  anchor.value = ''
}
const ariaSort = (column: CleanupSort) =>
  sort.value !== column ? 'none' : descending.value ? 'descending' : 'ascending'

function select(index: number, shift: boolean) {
  const row = rows.value[index]
  if (!row || !canSelect(row) || props.busy) return
  const start = shift && anchor.value ? rows.value.findIndex((r) => r.id === anchor.value) : -1
  const targets =
    start < 0 ? [row] : rows.value.slice(Math.min(start, index), Math.max(start, index) + 1)
  emit('select', changeSelection(props.checked, targets, !props.checked.has(row.id)))
  if (start < 0) anchor.value = row.id
}

function activate(row: UsbCleanupItem) {
  if (disabled.value || !isAudio(row)) return
  playingId.value = row.id
}
async function play(row: UsbCleanupItem, percent?: number) {
  if (disabled.value || !isAudio(row)) return
  activate(row)
  await nextTick()
  if (disabled.value || activeTrack.value?.id !== row.id) return
  if (percent === undefined) player.value?.toggle()
  else player.value?.play(percent)
}
function step(delta: number) {
  const index = current.value + delta
  const row = rows.value[index]
  if (!row || disabled.value) return
  scrollToIndex(index)
  void play(row, 0)
}
function clearSearch(event: KeyboardEvent) {
  if (query.value && !event.isComposing) {
    event.stopPropagation()
    event.preventDefault()
    query.value = ''
  }
}
defineExpose({ stop: () => player.value?.stop() })
</script>
<template>
  <section class="results">
    <div class="tools">
      <strong>{{ tr('category.' + kind) }}</strong>
      <span>{{ tr('count', { count: rows.length }) }}</span>
      <input
        v-model="query"
        type="search"
        :placeholder="tr('search')"
        :aria-label="tr('search')"
        @keydown.esc="clearSearch"
      />
    </div>
    <div class="hint">
      <span>{{ kind === 'issue' && repairCount ? art('hint') : tr('hint.' + kind) }}</span>
      <BubbleBoxTrigger
        v-if="kind === 'issue' && repairCount"
        tag="span"
        class="repair-action"
        :title="repairDisabled"
      >
        <button
          type="button"
          class="button button--primary button--compact open-artwork"
          :disabled="busy || !!repairDisabled"
          @click="emit('repair')"
        >
          {{ art('title') }}
        </button>
      </BubbleBoxTrigger>
    </div>
    <div class="table" :class="{ audio, tracked: kind === 'unassigned' }">
      <div class="grid header">
        <span></span>
        <button type="button" :aria-sort="ariaSort('name')" @click="sortBy('name')">
          {{ tr('name') }}
        </button>
        <div v-if="audio">{{ tr('waveform') }}</div>
        <button
          v-if="audio"
          type="button"
          :aria-sort="ariaSort('duration')"
          @click="sortBy('duration')"
        >
          {{ tr('duration') }}
        </button>
        <button
          v-if="kind === 'unassigned'"
          type="button"
          :aria-sort="ariaSort('history')"
          @click="sortBy('history')"
        >
          {{ tr('history') }}
        </button>
        <button type="button" class="size" :aria-sort="ariaSort('bytes')" @click="sortBy('bytes')">
          {{ tr('size') }}
        </button>
      </div>
      <div ref="viewport" class="viewport" tabindex="0">
        <div v-if="!rows.length" class="none">
          {{ tr(query ? 'noMatch' : scanning ? 'searching' : 'empty') }}
        </div>
        <div :style="{ height: totalHeight + 'px' }">
          <div :style="{ transform: 'translateY(' + offsetTop + 'px)' }">
            <div
              v-for="{ item, index } in visibleEntries"
              :key="item.id"
              class="grid entry"
              :class="{ checked: checked.has(item.id), active: activeTrack?.id === item.id }"
              :style="{ height: rowHeight + 'px' }"
              @click="activate(item)"
              @dblclick="play(item)"
            >
              <div class="check" @click.stop @dblclick.stop>
                <input
                  v-if="canSelect(item)"
                  type="checkbox"
                  :checked="checked.has(item.id)"
                  :aria-label="tr('select', { name: itemName(item) })"
                  @click="select(index, $event.shiftKey)"
                />
                <span v-else class="warning" aria-hidden="true">!</span>
              </div>
              <BubbleBoxTrigger class="identity" :title="itemTooltip(item)" :max-width="570">
                <span class="headline">
                  <span class="ellipsis" :class="{ warning: item.issue && !item.issueTracks }">
                    <span v-if="kind === 'orphan' && item.hasCue" class="cue">Cue · </span>
                    {{ itemName(item) }}
                  </span>
                  <span v-if="item.issueTracks" class="ellipsis warning reason">
                    {{ issueText(item) }}
                  </span>
                </span>
                <span class="ellipsis path">{{ item.path }}</span>
              </BubbleBoxTrigger>
              <div v-if="audio" class="wave">
                <UsbCleanupWaveform
                  v-if="runId"
                  :drive="drive"
                  :run-id="runId"
                  :track="item"
                  :disabled="disabled"
                  @seek="play(item, $event)"
                />
              </div>
              <span v-if="audio">{{
                item.durationSec ? formatPlayerTime(item.durationSec) : '—'
              }}</span>
              <div v-if="kind === 'unassigned'" class="facts">
                <BubbleBoxTrigger
                  v-if="item.history?.length"
                  tag="button"
                  type="button"
                  class="history"
                  :aria-expanded="historyId === item.id"
                  :title="item.history.length > 6 ? tr('openHistory') : historyText(item)"
                  :max-width="490"
                  @click.stop="historyId = historyId === item.id ? '' : item.id"
                  @dblclick.stop
                >
                  {{ tr('sessions', { count: item.history.length }) }}
                </BubbleBoxTrigger>
                <span v-if="item.hasCue" class="cue">Cue</span>
                <span v-if="item.playCount !== undefined" class="plays">{{
                  tr('plays', { count: item.playCount })
                }}</span>
              </div>
              <span class="size">{{ formatSpace(item.bytes) }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
    <section v-if="expanded" class="sessions">
      <div class="session-title">
        <BubbleBoxTrigger class="ellipsis" :title="itemName(expanded)" :only-when-overflow="true">
          {{ itemName(expanded) }}
        </BubbleBoxTrigger>
        <button type="button" class="button button--compact" @click="historyId = ''">
          {{ tr('collapse') }}
        </button>
      </div>
      <div tabindex="0" class="session-details">{{ historyText(expanded) }}</div>
    </section>
    <UsbCleanupPlayer
      v-if="audio && runId"
      ref="player"
      :drive="drive"
      :run-id="runId"
      :track="activeTrack"
      :disabled="disabled"
      :has-previous="current > 0"
      :has-next="current >= 0 && current + 1 < rows.length"
      @previous="step(-1)"
      @next="step(1)"
    />
  </section>
</template>
<style scoped lang="scss">
.results,
.table {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.tools {
  padding: 10px 12px 4px;
  display: flex;
  gap: 8px;
  align-items: center;
  color: var(--text-weak);
  strong {
    font-size: 13px;
    color: var(--text-bright);
  }
  input {
    width: min(48%, 300px);
    margin-left: auto;
    min-width: 80px;
    padding: 4px 7px;
    border: 1px solid var(--vscode-input-border);
    color: var(--text);
    background: var(--vscode-input-bg);
    border-radius: 3px;
    font: inherit;
  }
}
.hint {
  display: flex;
  align-items: center;
  gap: 5px 12px;
  flex-wrap: wrap;
  color: var(--text-weak);
  margin: 0;
  padding: 2px 12px 9px;
  line-height: 1.5;
}
.repair-action {
  margin-left: auto;
}
.table {
  flex: 1;
  overflow-x: auto;
  --columns: 32px minmax(130px, 1fr) 82px;
  --minimum: 260px;
  &.audio {
    --columns: 32px minmax(150px, 1fr) minmax(90px, 24%) 60px 82px;
    --minimum: 460px;
  }
  &.tracked {
    --columns: 32px minmax(155px, 1fr) minmax(90px, 21%) 64px 138px 82px;
    --minimum: 630px;
  }
}
.grid {
  display: grid;
  grid-template-columns: var(--columns);
  align-items: center;
  padding-right: 12px;
  box-sizing: border-box;
  font-variant-numeric: tabular-nums;
}
.header,
.viewport {
  min-width: var(--minimum);
  overflow-y: auto;
  scrollbar-gutter: stable;
}
.header {
  flex-shrink: 0;
  height: 28px;
  border-block: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text-weak);
  button {
    border: none;
    font: inherit;
    color: inherit;
    height: 100%;
    text-align: left;
    background: transparent;
    padding: 0;
    cursor: pointer;
    &[aria-sort='ascending']::after {
      content: ' ↑';
    }
    &[aria-sort='descending']::after {
      content: ' ↓';
    }
    &:not([aria-sort='none']),
    &:hover {
      color: var(--text-bright);
    }
  }
}
.grid .size {
  text-align: right;
}
.viewport {
  flex: 1;
  min-height: 0;
}
.none {
  text-align: center;
  color: var(--text-weak);
  margin-top: 28px;
}
.entry {
  border-bottom: 1px solid var(--border);
  &:hover {
    background: var(--hover);
  }
  &.checked {
    background: color-mix(in srgb, var(--accent) 12%, var(--bg));
  }
  &.active {
    box-shadow: inset 3px 0 var(--accent);
  }
}
.check {
  display: grid;
  place-items: center;
  input {
    cursor: pointer;
    accent-color: var(--accent);
  }
}
.identity {
  overflow: hidden;
  padding-right: 8px;
}
.headline {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.reason {
  flex: none;
  max-width: 45%;
}
.ellipsis {
  display: block;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
.path,
.plays {
  color: var(--text-weak);
  font-size: 11px;
}
.path {
  margin-top: 3px;
}
.wave {
  min-width: 0;
  height: 32px;
  margin-right: 10px;
}
.warning {
  color: var(--warning-text);
}
.facts {
  display: flex;
  align-items: center;
  gap: 3px 6px;
  flex-wrap: wrap;
  font-size: 11px;
}
.history {
  color: var(--accent-text);
  font: inherit;
  border: 0;
  padding: 0;
  background: transparent;
  cursor: pointer;
  &:hover,
  &[aria-expanded='true'] {
    text-decoration: underline;
  }
}
.sessions {
  display: flex;
  flex-direction: column;
  padding: 6px 10px;
  border-top: 1px solid var(--border);
  background: var(--bg-elev);
  max-height: 23%;
  min-height: 42px;
}
.session-title {
  display: flex;
  align-items: center;
  gap: 10px;
  justify-content: space-between;
  button {
    flex: none;
  }
}
.session-details {
  white-space: pre-line;
  line-height: 1.6;
  color: var(--text-weak);
  overflow: auto;
  overflow-wrap: anywhere;
}
.cue {
  color: var(--harmonic-match);
}
:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
</style>
