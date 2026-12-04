<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import MixtapePreviewRoute from './MixtapePreviewRoute.vue'
import MixtapePickerPlay from './MixtapePickerPlay.vue'
import MixtapeTrackPicker from './MixtapeTrackPicker.vue'
import MixtapeOrderEntrance from './MixtapeOrderEntrance.vue'
import type { OrderEntrance } from '@renderer/composables/mixtape/transitionDirectory'
import type { TransitionReviews } from '@renderer/composables/mixtape/useTransitionReviews'
import MixtapeOrderOptions from './MixtapeOrderOptions.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { formatPitchOffset } from '@shared/keyDisplay'
import { SET_AUTO_ORDER_MODES } from '@shared/setAutoOrder'
import { formatMixtapeChapterTimestamp } from '@shared/mixtapeChapterText'
import type { useHarmonicTimelineOrder } from '@renderer/composables/mixtape/useHarmonicTimelineOrder'
const { tool, entrances } = defineProps<{
  tool: ReturnType<typeof useHarmonicTimelineOrder>
  entrances: Map<string, OrderEntrance>
  reviews: TransitionReviews
}>()
const emit = defineEmits<{ entrance: [id: string] }>()
const { t } = useI18n()
const picking = ref(tool.tracks.value.length === 0)
const addButton = ref<HTMLButtonElement>()
function showPicker() {
  tool.preview.stop()
  picking.value = true
}
function closePicker() {
  picking.value = false
  if (!tool.tracks.value.length) close()
  else nextTick(() => addButton.value?.focus({ preventScroll: true }))
}
const panel = ref<HTMLElement>()
onMounted(() => {
  if (!picking.value) panel.value?.focus({ preventScroll: true })
})
function close() {
  if (!tool.busy.value) tool.visible.value = false
}
onBeforeUnmount(tool.preview.stop)
const rows = computed(() =>
  (tool.plan.value?.rows ?? []).map((row) => ({ ...row, entry: entrances.get(row.id) }))
)
watch(
  [rows, tool.focusEntrance],
  () => {
    const id = tool.focusEntrance.value
    if (!id || !rows.value.length || !panel.value) return
    if (document.activeElement === panel.value || document.activeElement === document.body) {
      const row = panel.value.querySelector<HTMLTableRowElement>(`tr[data-id="${CSS.escape(id)}"]`)
      const control = row?.querySelector<HTMLButtonElement>('.entry') ?? row
      control?.focus({ preventScroll: true })
      control?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    tool.focusEntrance.value = ''
  },
  { flush: 'post' }
)
const hasEnergy = computed(() => rows.value.some((row) => row.energy !== undefined))
const mixedEnergy = computed(() => {
  const measured = rows.value.filter((row) => row.energy !== undefined)
  return (
    measured.length > 1 &&
    (measured.some((row) => !row.energyVersion) ||
      new Set(measured.map((row) => row.energyVersion)).size > 1)
  )
})
const drag = ref<string | null>(null),
  over = ref<string | null>(null)
const scrollArea = ref<HTMLElement>()
watch(
  [scrollArea, () => (!picking.value && tool.followPlayhead.value ? tool.playingId.value : null)],
  ([area, id]) => {
    if (!id || !area || drag.value) return
    const row = area.querySelector<HTMLTableRowElement>(`tr[data-id="${CSS.escape(id)}"]`)
    if (!row) return
    const rect = row.getBoundingClientRect()
    const viewport = area.getBoundingClientRect()
    const top = viewport.top + (area.querySelector('thead')?.offsetHeight ?? 0)
    if (rect.top < top) area.scrollTop += rect.top - top
    else if (rect.bottom > viewport.bottom) area.scrollTop += rect.bottom - viewport.bottom
  },
  { flush: 'post' }
)
const guide = computed(() => {
  if (!drag.value || !over.value || drag.value === over.value) return null
  const target = rows.value.filter((row) => row.group === over.value)
  if (!target.length) return null
  const before =
    rows.value.indexOf(target[0]) < rows.value.findIndex((row) => row.group === drag.value)
  return { id: before ? target[0].id : target[target.length - 1].id, before }
})
function leaveTable(event: DragEvent) {
  if (
    !(event.relatedTarget instanceof Node) ||
    !(event.currentTarget as HTMLElement).contains(event.relatedTarget)
  )
    over.value = null
}
function endDrag() {
  drag.value = null
  over.value = null
}
function startDrag(event: DragEvent, group: string) {
  if (!tool.available.value || !event.dataTransfer) {
    event.preventDefault()
    return
  }
  drag.value = group
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('application/x-frkb-mixtape-order', group)
}
function hoverRow(event: DragEvent, group: string) {
  if (!drag.value || !tool.available.value) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = group === drag.value ? 'none' : 'move'
  over.value = group
}
function dropRow(event: DragEvent, group: string) {
  if (!drag.value) return
  event.preventDefault()
  tool.move(drag.value, group)
  endDrag()
}
async function stepRow(event: KeyboardEvent, group: string, delta: number) {
  const current = event.currentTarget as HTMLTableRowElement
  const groups = [...new Set(rows.value.map((r) => r.group))]
  const to = groups[groups.indexOf(group) + delta]
  if (!to) return
  tool.move(group, to)
  await nextTick()
  current.focus({ preventScroll: true })
  current.scrollIntoView({ block: 'nearest' })
}
</script>
<template>
  <section
    ref="panel"
    id="mixtape-order"
    tabindex="-1"
    class="harmonic-order"
    :class="{ 'is-picking': picking }"
    :aria-label="t('playlist.setAutoOrderPreview')"
    @keydown.esc.stop.prevent="close"
    @dragenter.stop
    @dragover.stop
    @dragleave.stop
    @drop.stop.prevent
  >
    <MixtapeTrackPicker v-if="picking" :tool="tool" @close="closePicker" />
    <template v-else>
      <header>
        <h2>{{ t('playlist.setAutoOrderPreview') }}</h2>
        <button
          ref="addButton"
          class="open-picker"
          type="button"
          :disabled="tool.busy.value"
          @click="showPicker"
        >
          ＋ {{ t('mixtape.picker.title') }}
        </button>
        <div
          v-if="rows.length > 1"
          class="modes"
          role="group"
          :aria-label="t('mixtape.harmonicOrder.edit')"
        >
          <button
            type="button"
            :aria-pressed="tool.mode.value === 'manual'"
            :disabled="tool.busy.value"
            @click="tool.mode.value = 'manual'"
          >
            {{ t('mixtape.harmonicOrder.manual') }}
          </button>
          <button
            v-for="mode in SET_AUTO_ORDER_MODES"
            :key="mode"
            :disabled="tool.busy.value"
            type="button"
            :aria-pressed="mode === tool.mode.value"
            @click="tool.mode.value = mode"
          >
            {{ t('playlist.setAutoOrderModes.' + mode) }}
          </button>
        </div>
        <MixtapeOrderOptions
          v-if="rows.length > 1 && tool.mode.value !== 'manual' && !tool.busy.value"
          v-model="tool.options.value"
        />
      </header>
      <div ref="scrollArea" class="order-scroll" @dragleave="leaveTable">
        <table>
          <thead>
            <tr>
              <th>{{ t('mixtape.harmonicOrder.slot') }}</th>
              <th>{{ t('tracks.title') }}</th>
              <th v-if="entrances.size">{{ t('mixtape.harmonicOrder.entry') }}</th>
              <th>{{ t('mixtape.harmonicOrder.keyJoin') }}</th>
              <th v-if="hasEnergy">{{ t('columns.energy') }}</th>
              <th>BPM</th>
              <th class="original-duration">{{ t('mixtape.harmonicOrder.duration') }}</th>
              <th>
                {{
                  t(
                    tool.plan.value?.orderChanged
                      ? 'mixtape.harmonicOrder.proposedTime'
                      : 'mixtape.directory.time'
                  )
                }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, i) in rows"
              :key="row.id"
              tabindex="0"
              :draggable="tool.available.value && !tool.plan.value?.staleOrder"
              :data-id="row.id"
              :data-group="row.group"
              :class="{
                'is-playing': tool.playingId.value === row.id,
                'is-selected': tool.selection.value.has(row.id),
                'is-dragging': drag === row.group,
                'insert-before': guide?.id === row.id && guide.before,
                'insert-after': guide?.id === row.id && !guide.before
              }"
              :aria-current="
                tool.selection.value.size === 1 && tool.selection.value.has(row.id)
                  ? 'true'
                  : undefined
              "
              :aria-keyshortcuts="rows.length > 1 ? 'Enter ArrowUp ArrowDown' : 'Enter'"
              @click="tool.selectTrack(row.id)"
              @keydown.enter.self.stop.prevent="tool.selectTrack(row.id)"
              :aria-describedby="rows.length > 1 ? 'order-move-hint' : undefined"
              @dragstart="startDrag($event, row.group)"
              @dragover="hoverRow($event, row.group)"
              @drop.stop="dropRow($event, row.group)"
              @dragend="endDrag"
              @keydown.up.self.stop.prevent="stepRow($event, row.group, -1)"
              @keydown.down.self.stop.prevent="stepRow($event, row.group, 1)"
            >
              <td>
                <BubbleBoxTrigger
                  v-if="tool.playingId.value === row.id"
                  tag="span"
                  role="img"
                  class="order-playing"
                  :title="t('mixtape.harmonicOrder.playing')"
                  :aria-label="t('mixtape.harmonicOrder.playing')"
                >
                  <svg viewBox="0 0 12 12" aria-hidden="true">
                    <path
                      d="M2 6v5M6 1v10M10 4v7"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                    />
                  </svg>
                </BubbleBoxTrigger>
                <span v-else-if="rows.length > 1" class="grip" aria-hidden="true"></span>
                <span v-if="row.from !== i + 1" class="prior">{{ row.from }} → </span>{{ i + 1 }}
              </td>
              <td class="song-name">
                <MixtapePickerPlay
                  :row="row"
                  :preview="tool.preview"
                  @toggle="tool.preview.toggle(row.id)"
                />
                <span
                  v-if="row.locked"
                  class="chain"
                  role="img"
                  :aria-label="t('mixtape.harmonicOrder.linked')"
                  :class="{
                    'chain-head': rows[i - 1]?.group !== row.group,
                    'chain-tail': rows[i + 1]?.group !== row.group
                  }"
                >
                  <svg
                    v-if="rows[i - 1]?.group !== row.group"
                    viewBox="0 0 16 16"
                    aria-hidden="true"
                  >
                    <path d="M5.5 6V4a2.5 2.5 0 0 1 5 0v2M3.5 6h9v7h-9z" />
                  </svg> </span
                ><BubbleBoxTrigger
                  tag="span"
                  :title="[row.title, row.artist, row.genre].filter(Boolean).join(' · ')"
                  >{{ row.title
                  }}<small v-if="row.artist" class="order-artist">{{
                    row.artist
                  }}</small></BubbleBoxTrigger
                >
              </td>
              <td v-if="entrances.size" class="entry-cell">
                <MixtapeOrderEntrance
                  v-if="row.entry"
                  :entry="row.entry"
                  :show-previous="
                    !!tool.plan.value?.orderChanged && row.entry.previous.id !== rows[i - 1]?.id
                  "
                  :marked="reviews.has(row.entry.ids)"
                  :disabled="!tool.canOpen.value"
                  @open="emit('entrance', row.id)"
                />
                <span v-else aria-hidden="true">—</span>
              </td>
              <td class="join-key">
                <BubbleBoxTrigger
                  v-if="row.pitchDelta"
                  tag="button"
                  type="button"
                  class="pitch-preview"
                  :aria-label="
                    t('mixtape.harmonicOrder.pitchPreview', {
                      before: row.priorKey,
                      after: row.key,
                      n: formatPitchOffset(row.pitchDelta)
                    })
                  "
                  :aria-pressed="
                    tool.preview.activeId.value === row.id &&
                    tool.preview.activePitch.value === row.pitchDelta
                  "
                  draggable="true"
                  @dragstart.stop.prevent
                  @mousedown.stop
                  @pointerdown.stop
                  @keydown.enter.stop
                  @keydown.space.stop
                  @keyup.space.stop
                  @click.stop="tool.preview.toggle(row.id, row.pitchDelta)"
                  :title="
                    t('mixtape.harmonicOrder.pitchPreview', {
                      before: row.priorKey,
                      after: row.key,
                      n: formatPitchOffset(row.pitchDelta)
                    })
                  "
                >
                  {{ row.priorKey }} → {{ row.key }}
                  <b>{{ formatPitchOffset(row.pitchDelta) }}</b> </BubbleBoxTrigger
                ><template v-else>{{ row.key || '—' }}</template
                ><small v-if="row.relation" :class="{ distant: row.relation === 'distant' }">{{
                  t('mixtape.harmonicOrder.' + row.relation)
                }}</small>
              </td>
              <td v-if="hasEnergy">{{ row.energy ?? '—' }}</td>
              <td class="bpm">
                {{ row.bpm ? Number(row.bpm.toFixed(1)) : '—' }}
                <BubbleBoxTrigger
                  v-if="row.speedPercent !== undefined"
                  tag="small"
                  :title="t('mixtape.harmonicOrder.tempoDifference')"
                  >{{ row.speedPercent > 0 ? '+' : ''
                  }}{{ Number(row.speedPercent.toFixed(1)) }}%</BubbleBoxTrigger
                >
              </td>
              <td class="original-duration">{{ row.sourceDuration || '—' }}</td>
              <td>
                {{ (row.at < 0 ? '−' : '') + formatMixtapeChapterTimestamp(Math.abs(row.at)) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="mixedEnergy">{{ t('playlist.setAutoOrderMixedEnergy') }}</p>
      <p v-if="rows.length > 1" id="order-move-hint">{{ t('mixtape.harmonicOrder.dragHint') }}</p>
      <p
        role="status"
        v-if="
          !tool.plan.value ||
          tool.plan.value.staleOrder ||
          tool.plan.value.unsafeTempo ||
          (rows.length > 1 && tool.mode.value !== 'manual')
        "
      >
        {{
          t(
            !tool.plan.value
              ? 'mixtape.harmonicOrder.loading'
              : tool.plan.value.staleOrder
                ? 'mixtape.harmonicOrder.failed'
                : tool.plan.value.unsafeTempo
                  ? 'mixtape.harmonicOrder.tempo'
                  : !tool.plan.value.changed
                    ? 'mixtape.harmonicOrder.current'
                    : tool.plan.value.pitchCount
                      ? 'mixtape.harmonicOrder.pitchHint'
                      : 'mixtape.harmonicOrder.hint'
          )
        }}
      </p>
      <footer>
        <MixtapePreviewRoute :route="tool.preview.routing" />
        <button type="button" @click="close" :disabled="tool.busy.value">
          {{ t(rows.length === 1 ? 'common.close' : 'common.cancel') }}</button
        ><button
          type="button"
          v-if="rows.length > 1"
          class="apply"
          @click="tool.commit"
          :disabled="
            !tool.available.value || !tool.plan.value?.changed || tool.plan.value.unsafeTempo
          "
        >
          {{
            tool.plan.value?.pitchCount
              ? t(
                  tool.plan.value.orderChanged
                    ? 'mixtape.harmonicOrder.applyOrderPitch'
                    : 'mixtape.harmonicOrder.applyPitch',
                  { n: tool.plan.value.pitchCount }
                )
              : t('playlist.setAutoOrderApply')
          }}
        </button>
      </footer>
    </template>
  </section>
</template>
<style scoped>
.pitch-preview {
  white-space: nowrap;
  background: transparent;
  color: inherit;
  font: inherit;
  border: 0;
  border-radius: 3px;
  padding: 2px 3px;
  cursor: pointer;
}
.pitch-preview:hover,
.pitch-preview:focus-visible,
.pitch-preview[aria-pressed='true'] {
  background: var(--hover);
  color: var(--accent);
}
.pitch-preview b {
  color: var(--accent);
  font-size: 11px;
  font-weight: 600;
}
.harmonic-order {
  display: flex;
  flex-direction: column;
  max-height: min(34vh, 290px);
  min-height: 0;
  overflow: auto;
  border-top: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 12px;
}
.harmonic-order:focus {
  outline: none;
}
header,
footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 16px;
}
header {
  border-bottom: 1px solid var(--border);
}
h2 {
  margin: 0;
  font-size: 14px;
}
.open-picker {
  margin-inline-end: auto;
}
.harmonic-order.is-picking {
  height: min(48vh, 400px);
  max-height: min(48vh, 400px);
}
.modes {
  display: flex;
  border: 1px solid var(--border);
  border-radius: 4px;
  overflow: hidden;
}
button {
  font: inherit;
  color: inherit;
  background: transparent;
  cursor: pointer;
  border: 0;
  padding: 4px 9px;
}
button:hover {
  background: var(--hover);
}
button[aria-pressed='true'] {
  background: var(--bg);
  box-shadow: inset 0 -2px var(--accent);
}
.order-scroll {
  flex: 1 1 auto;
  min-height: 52px;
  overflow: auto;
}
table {
  border-collapse: collapse;
  width: 100%;
  font-variant-numeric: tabular-nums;
}
th,
td {
  text-align: left;
  padding: 7px 6px;
}
th {
  background: var(--bg-elev);
  position: sticky;
  top: 0;
  color: var(--text-weak);
  font-weight: 500;
}
th:first-child,
td:first-child {
  padding-left: 16px;
  white-space: nowrap;
}
td {
  border-top: 1px solid var(--border);
}
td:nth-child(2) {
  overflow-wrap: anywhere;
}
.prior,
p {
  color: var(--text-weak);
}
p {
  margin: 3px 16px;
}
.entry-cell > span,
.order-artist,
.original-duration {
  color: var(--text-weak);
}
.order-artist {
  margin-inline-start: 6px;
}
@media (max-width: 880px) {
  .order-artist,
  .original-duration {
    display: none;
  }
}
.join-key {
  white-space: nowrap;
}
.join-key small {
  margin-inline-start: 6px;
  color: var(--text-weak);
}
.join-key small.distant {
  color: var(--text-secondary);
}
.grip {
  display: inline-block;
  width: 8px;
  height: 12px;
  margin-right: 7px;
  vertical-align: -1px;
  background: radial-gradient(circle, currentColor 1px, transparent 1.25px) 0 0 / 4px 4px;
  color: var(--text-weak);
}
.order-playing {
  display: inline-flex;
  width: 10px;
  height: 12px;
  margin-inline: -1px 6px;
  vertical-align: -1px;
  color: var(--accent);
}
.is-playing .song-name {
  color: var(--accent);
}
tbody tr[draggable='true'] {
  cursor: grab;
}
tbody tr:hover,
tbody tr:focus-visible {
  background: var(--hover);
}
tbody tr:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -2px;
}
tbody tr.is-selected {
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elev));
}
tbody tr.is-selected td:first-child {
  box-shadow: inset 2px 0 var(--accent);
}
.bpm {
  white-space: nowrap;
}
.bpm small {
  margin-inline-start: 4px;
  color: var(--text-weak);
}
tbody tr.is-dragging {
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-elev));
}
.insert-before td {
  box-shadow: inset 0 2px var(--accent);
}
.insert-after td {
  box-shadow: inset 0 -2px var(--accent);
}
th:nth-child(2),
td.song-name {
  padding-left: 22px;
}
.song-name {
  position: relative;
}
.chain {
  position: absolute;
  inset: 0 auto 0 4px;
  width: 12px;
  color: var(--text-weak);
}
.chain::after {
  content: '';
  position: absolute;
  left: 5px;
  top: -1px;
  bottom: 0;
  border-left: 1px solid currentColor;
}
.chain-head::after {
  top: calc(50% + 6px);
}
.chain-tail::after {
  bottom: 50%;
  width: 5px;
  border-bottom: 1px solid currentColor;
  border-bottom-left-radius: 2px;
}
.chain svg {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.3;
}
footer {
  justify-content: flex-end;
  border-top: 1px solid var(--border);
}
footer > button {
  border: 1px solid var(--border);
  border-radius: 4px;
}
footer .apply:enabled {
  border-color: var(--accent);
}
button:disabled {
  cursor: default;
  opacity: 0.5;
}
</style>
