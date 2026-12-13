<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatPlayerTime } from '@shared/playerTime'
import { useCopyTracklistTimestamps } from '../../composables/mixtape/tracklistTimestamps'
import type { useMixtape } from '../../composables/useMixtape'
import type { useStudioTrackOrder } from '../../composables/mixtape/useStudioTrackOrder'
import { arrangementKey } from '@shared/mixtapeTrackPitch'
import { keyRelation } from '../../composables/mixtape/studioHarmonicBridge'
import { useTracklistDetails } from '../../composables/mixtape/useTracklistDetails'
import type { useMixtapeTrackPitch } from '../../composables/mixtape/useMixtapeTrackPitch'
import MixtapeHarmonicMatch from './MixtapeHarmonicMatch.vue'
import confirmDialog from '../confirmDialog'
import rightClickMenu from '../rightClickMenu'
import type { IMenu } from 'src/types/globals'
import {
  indexTrackEntrances,
  type TransitionDirectoryRow
} from '../../composables/mixtape/transitionDirectory'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { harmonyMove } from '@shared/mixtapeHarmony'
import MixtapeHarmonyMode from './MixtapeHarmonyMode.vue'
import MixtapeHarmonyIcon from './MixtapeHarmonyIcon.vue'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'
import MixtapeStudioOrderPreview from './MixtapeStudioOrderPreview.vue'

const { mix, rows, order, pitch, full } = defineProps<{
  pitch: ReturnType<typeof useMixtapeTrackPitch>
  full: boolean
  mix: ReturnType<typeof useMixtape>
  rows: TransitionDirectoryRow[]
  order: ReturnType<typeof useStudioTrackOrder>
}>()
const emit = defineEmits<{
  pitch: [id: string, event: MouseEvent]
  transition: [row: TransitionDirectoryRow]
  locate: [id: string]
}>()
const { t } = useI18n()
const previewOrder = ref<false | 'order' | 'mix'>(false)
const table = useTemplateRef<HTMLTableElement>('list')
const search = ref('')
const onlyClashes = ref(false)
const { copied: copiedTracklist, copy: copyTracklistTimestamps } = useCopyTracklistTimestamps(
  () =>
    entries.value.map((row) => ({
      startSec: row.startSec,
      title: row.title,
      artist: row.track.artist
    })),
  () => mix.timelineDurationSec.value
)
const match = shallowRef<{ left: string; right: string; anchor: HTMLElement }>()
watch(mix.mixtapePlaylistId, () => {
  previewOrder.value = false
  search.value = ''
  onlyClashes.value = false
  match.value = undefined
})
const entrances = computed(() => indexTrackEntrances(rows))
const entries = computed(() => {
  const all = order.rows.value
  return all.map(({ item, group, linked, end, start }, i) => {
    const key = arrangementKey(item.track)
    const previous = all[i - 1]?.item.track
    const relation = previous
      ? keyRelation(arrangementKey(previous), key, order.harmony.value)
      : undefined
    const move = previous
      ? harmonyMove(arrangementKey(previous), key, order.harmony.value)
      : undefined
    const title = mix.resolveTrackTitle(item.track)
    const index = [
      title,
      item.track.artist,
      key,
      mix.formatArrangementKey(item.track),
      item.track.mixOrder
    ]
      .join(' ')
      .toLowerCase()
    const path = item.track.mashupSourcePath || item.track.filePath
    const prevBpm = Number(previous?.originalBpm ?? previous?.bpm)
    const currBpm = Number(item.track.originalBpm ?? item.track.bpm)
    const bpmJump =
      Number.isFinite(prevBpm) &&
      prevBpm > 0 &&
      Number.isFinite(currBpm) &&
      currBpm > 0 &&
      Math.abs(currBpm - prevBpm) / prevBpm > 0.08
    const hasAlert = move === 'distant' || bpmJump
    return {
      ...item,
      title,
      index,
      path,
      length: end - start,
      previous,
      entrance: entrances.value.get(item.track.id),
      group,
      linked,
      move,
      relation,
      hasAlert
    }
  })
})
type Row = (typeof entries.value)[number]
const alertCount = computed(() => entries.value.filter((item) => item.hasAlert).length)
watch(alertCount, (count) => {
  if (!count) onlyClashes.value = false
})
const filtered = computed(() => {
  const base = onlyClashes.value ? entries.value.filter((item) => item.hasAlert) : entries.value
  const q = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return q.length ? base.filter((item) => q.every((term) => item.index.includes(term))) : base
})
watch([search, onlyClashes], () => {
  match.value = undefined
  clearDrag()
  table.value?.closest('.studio-panel')?.scrollTo(0, 0)
})
const { covers, speeds } = useTracklistDetails(mix, table, filtered)
const matchRow = computed(() =>
  entries.value.find(
    (s) => s.track.id === match.value?.right && s.previous?.id === match.value.left
  )
)
function toggleMatch(e: MouseEvent, item: Row) {
  if (!(e.currentTarget instanceof HTMLElement) || !item.previous) return
  match.value =
    match.value?.anchor === e.currentTarget
      ? undefined
      : { left: item.previous.id, right: item.track.id, anchor: e.currentTarget }
}
function editMatch() {
  const row = matchRow.value?.entrance
  match.value = undefined
  if (row) emit('transition', row)
}
function matchHint(item: Row) {
  return t('mixtape.studio.pairCompare', {
    left: item.previous ? mix.resolveTrackTitle(item.previous) : '',
    right: item.title,
    match: t('mixtape.studio.move_' + item.move)
  })
}
async function remove(item: Row) {
  const id = item.track.id,
    project = mix.mixtapePlaylistId.value
  if (item.linked || mix.outputRunning.value) return
  const label = t('mixtape.removeFromPlaylistMenu')
  const ok = await confirmDialog({
    title: label,
    content: [t('mixtape.studio.pairRemoveConfirm', { name: item.title })],
    confirmText: label
  })
  if (
    ok === 'confirm' &&
    project === mix.mixtapePlaylistId.value &&
    !mix.outputRunning.value &&
    entries.value.some((s) => s.track.id === id && !s.linked)
  )
    await mix.removeMixtapeItem(id)
}
const selection = mix.arrangementSelection
const anchor = ref('')
watch(mix.mixtapePlaylistId, () => {
  anchor.value = ''
})
function selectRow(event: MouseEvent, id: string) {
  const selected = new Set(selection.value)
  const ids = filtered.value.map((row) => row.track.id)
  if (event.shiftKey && ids.includes(anchor.value)) {
    const a = ids.indexOf(anchor.value),
      b = ids.indexOf(id)
    selection.value = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1))
  } else if (event.ctrlKey || event.metaKey) {
    if (selected.has(id)) selected.delete(id)
    else selected.add(id)
    selection.value = selected
    anchor.value = id
  } else {
    anchor.value = id
    emit('locate', id)
  }
}
const visibleSelection = computed(
  () =>
    new Set(
      filtered.value.filter((row) => selection.value.has(row.track.id)).map((row) => row.track.id)
    )
)
const pairs = computed(() =>
  entries.value.flatMap((b, i) => {
    const a = entries.value[i - 1],
      selected = visibleSelection.value
    if (!a || !selected.has(a.track.id) || !selected.has(b.track.id)) return []
    const locked = !!a.track.positionLockIds?.some((id) => b.track.positionLockIds?.includes(id))
    if (
      !locked &&
      (a.laneIndex === b.laneIndex ||
        a.startSec + mix.resolveTrackDurationSeconds(a.track) <= b.startSec)
    )
      return []
    return [{ ids: [a.track.id, b.track.id] as [string, string], locked }]
  })
)
const allSelected = computed(
  () =>
    filtered.value.length > 0 && filtered.value.every((row) => selection.value.has(row.track.id))
)
function selectAll(on: boolean) {
  selection.value = new Set(on ? filtered.value.map((row) => row.track.id) : [])
  anchor.value = on ? (filtered.value[0]?.track.id ?? '') : ''
}
async function menu(e: MouseEvent) {
  const project = mix.mixtapePlaylistId.value
  const actions: IMenu[] = [{ menuName: 'mixtape.studio.trackAll' }]
  if (selection.value.size) actions.push({ menuName: 'mixtape.studio.trackClear' })
  const lockActions: IMenu[] = []
  if (order.available.value) {
    if (pairs.value.some((p) => !p.locked))
      lockActions.push({ menuName: 'mixtape.studio.lockSelected' })
    if (pairs.value.some((p) => p.locked))
      lockActions.push({ menuName: 'mixtape.studio.unlockSelected' })
  }
  const result = await rightClickMenu({
    menuArr: lockActions.length ? [actions, lockActions] : [actions],
    clickEvent: e,
    isValid: () => mix.mixtapePlaylistId.value === project && !!table.value?.isConnected
  })
  if (result === 'cancel') return
  const name = result.menuName
  if (name === 'mixtape.studio.trackAll' || name === 'mixtape.studio.trackClear')
    selectAll(name === 'mixtape.studio.trackAll')
  else if (order.available.value)
    void order.locks(
      pairs.value.map((p) => p.ids),
      name === 'mixtape.studio.lockSelected'
    )
}
const groups = computed(() => [...new Set(entries.value.map((row) => row.group))])
const dragging = ref(''),
  target = ref('')
const dropLine = computed(() => {
  if (!target.value || !dragging.value || target.value === dragging.value) return null
  const before = groups.value.indexOf(target.value) < groups.value.indexOf(dragging.value)
  const rows = entries.value.filter((row) => row.group === target.value)
  return { id: (before ? rows[0] : rows.at(-1))?.track.id, before }
})
function clearDrag() {
  dragging.value = target.value = ''
}
watch(mix.mixtapePlaylistId, clearDrag)
function startDrag(event: DragEvent, group: string) {
  if (search.value.trim() || onlyClashes.value || !order.available.value || !event.dataTransfer) {
    event.preventDefault()
    return
  }
  dragging.value = group
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('application/x-frkb-mixtape-order', group)
}
function overRow(event: DragEvent, group: string) {
  if (!dragging.value || !order.available.value) return
  event.preventDefault()
  target.value = group
  if (event.dataTransfer) event.dataTransfer.dropEffect = group === dragging.value ? 'none' : 'move'
}
function dropRow(event: DragEvent, group: string) {
  if (!dragging.value) return
  event.preventDefault()
  const from = dragging.value
  clearDrag()
  void order.move(from, group)
}
async function step(event: KeyboardEvent, group: string, direction: number) {
  const next = groups.value[groups.value.indexOf(group) + direction]
  if (search.value.trim() || onlyClashes.value || !next || !order.available.value) return
  const grip = event.currentTarget as HTMLElement
  await order.move(group, next)
  await nextTick()
  if (grip.isConnected) {
    grip.focus({ preventScroll: true })
    grip.scrollIntoView({ block: 'nearest' })
  }
}
</script>

<template>
  <MixtapeStudioOrderPreview
    v-if="previewOrder"
    :mix="mix"
    :order="order"
    :harmonize="previewOrder === 'mix'"
    @close="previewOrder = false"
  />
  <div v-else-if="entries.length" class="tracklist-actions" @contextmenu.prevent.stop="menu">
    <BubbleBoxTrigger
      tag="button"
      type="button"
      class="auto-order select-rows"
      data-track-all
      :aria-pressed="allSelected"
      :disabled="!filtered.length && !selection.size"
      :title="t(allSelected ? 'mixtape.studio.trackClear' : 'mixtape.studio.trackAll')"
      @click="selectAll(!allSelected)"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2" y="2" width="12" height="12" rx="2" />
        <path v-if="allSelected" d="m4 8 3 3 5-6" />
        <path v-else-if="selection.size" d="M4 8h8" /></svg
      >{{ visibleSelection.size || filtered.length }} / {{ entries.length }}
    </BubbleBoxTrigger>
    <template v-if="visibleSelection.size > 1">
      <button
        v-for="lock in [true, false]"
        :key="String(lock)"
        class="auto-order"
        type="button"
        :data-bulk-lock="String(lock)"
        :disabled="!order.available.value || !pairs.some((p) => p.locked !== lock)"
        @click="
          order.locks(
            pairs.map((p) => p.ids),
            lock
          )
        "
      >
        {{ t(lock ? 'mixtape.studio.lockSelected' : 'mixtape.studio.unlockSelected') }}
      </button>
    </template>
    <button
      type="button"
      class="auto-order"
      :disabled="!order.available.value"
      @click="previewOrder = 'order'"
    >
      {{ t('playlist.setAutoOrder') }}
    </button>
    <button
      type="button"
      class="auto-order"
      data-harmonize
      :disabled="!order.available.value"
      @click="previewOrder = 'mix'"
    >
      {{ t('mixtape.studio.harmonize') }}
    </button>
    <MixtapeHarmonyMode :model-value="order.harmony.value" @update:model-value="order.setHarmony" />
    <BubbleBoxTrigger
      v-if="alertCount > 0"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="auto-order clash-filter"
      data-tracklist-alerts
      :aria-pressed="onlyClashes"
      :title="t('mixtape.studio.clashFilterHint')"
      @click="onlyClashes = !onlyClashes"
    >
      {{ t('mixtape.studio.clashFilter') }} · {{ alertCount }}
    </BubbleBoxTrigger>
    <span class="multi-hint">{{ t('mixtape.studio.multiHint') }}</span>
    <span class="tracklist-summary" data-tracklist-summary>
      {{
        search.trim() || onlyClashes
          ? `${filtered.length}/${entries.length}`
          : `${entries.length} · ${formatPlayerTime(mix.timelineDurationSec.value)}`
      }}
    </span>
    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="auto-order"
      data-copy-tracklist
      :title="t('mixtape.studio.copyTracklistHint')"
      @click="copyTracklistTimestamps"
    >
      {{
        t(copiedTracklist ? 'mixtape.studio.copyTracklistCopied' : 'mixtape.studio.copyTracklist')
      }}
    </BubbleBoxTrigger>
    <input
      v-model="search"
      type="search"
      class="track-search"
      data-track-search
      :aria-label="t('mixtape.studio.trackSearch')"
      :placeholder="t('mixtape.studio.trackSearch')"
      @keydown.stop
      @keydown.esc.prevent="search = ''"
    />
  </div>
  <table
    v-if="entries.length && !previewOrder"
    ref="list"
    class="studio-tracklist"
    :class="{ 'is-full': full }"
    :aria-label="t('mixtape.studio.panels.tracks')"
    @contextmenu.prevent.stop="menu"
    @keydown.ctrl.a.stop.prevent="selectAll(true)"
    @keydown.meta.a.stop.prevent="selectAll(true)"
  >
    <colgroup>
      <col class="order" />
      <col class="name" />
      <col class="artist" />
      <col class="clock" />
      <col class="duration" />
      <col class="transition" />
      <col class="key" />
      <col class="bpm" />
      <col class="speed" />
      <col class="tools" />
      <col class="grip-col" />
    </colgroup>
    <thead>
      <tr>
        <th scope="col">#</th>
        <th scope="col">{{ t('columns.title') }}</th>
        <th scope="col">{{ t('columns.artist') }}</th>
        <th scope="col">{{ t('mixtape.studio.mixStart') }}</th>
        <th scope="col" class="duration">{{ t('columns.duration') }}</th>
        <th scope="col">{{ t('mixtape.studio.transitions') }}</th>
        <th scope="col">{{ t('columns.key') }}</th>
        <th scope="col">{{ t('columns.bpm') }}</th>
        <th scope="col" class="speed">{{ t('mixtape.studio.trackSpeed') }}</th>
        <th scope="col" :aria-label="t('mixtape.menuBeatAlign')" />
        <th scope="col" :aria-label="t('mixtape.harmonicOrder.edit')" />
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="item in filtered"
        :key="item.track.id"
        :data-track-row="item.track.id"
        :class="{
          selected: selection.has(item.track.id),
          linked: item.linked,
          moving: dragging === item.group,
          'drop-before': dropLine?.id === item.track.id && dropLine.before,
          'drop-after': dropLine?.id === item.track.id && !dropLine.before
        }"
        @click="selectRow($event, item.track.id)"
        @dragover="overRow($event, item.group)"
        @drop="dropRow($event, item.group)"
      >
        <td>
          <span class="track-order" :class="{ 'deck-b': item.laneIndex === 1 }">{{
            item.track.mixOrder
          }}</span>
        </td>
        <td>
          <div class="name-line">
            <span class="art" aria-hidden="true">
              <img
                v-if="covers.getCoverUrl(item.path)"
                :src="covers.getCoverUrl(item.path) || undefined"
                alt=""
                draggable="false"
                @error="covers.onImgError(item.path)"
              />
              <svg v-else viewBox="0 0 20 20">
                <circle cx="10" cy="10" r="8" />
                <circle cx="10" cy="10" r="3" />
              </svg>
            </span>
            <div class="track-copy">
              <BubbleBoxTrigger
                tag="button"
                type="button"
                class="track-name"
                :title="mix.resolveTrackTitle(item.track)"
                only-when-overflow
                @click.stop="selectRow($event, item.track.id)"
                >{{ item.title }}</BubbleBoxTrigger
              >
              <div v-if="full" class="narrow-meta">
                <BubbleBoxTrigger
                  v-if="item.track.artist"
                  class="narrow-artist"
                  :title="item.track.artist"
                  only-when-overflow
                  >{{ item.track.artist }}</BubbleBoxTrigger
                >
                <span>{{ formatPlayerTime(Math.round(item.length)) }}</span>
              </div>
            </div>
          </div>
        </td>
        <td>
          <BubbleBoxTrigger class="artist-name" :title="item.track.artist" only-when-overflow>{{
            item.track.artist || '—'
          }}</BubbleBoxTrigger>
        </td>
        <td>{{ formatPlayerTime(item.startSec) }}</td>
        <td class="duration">{{ formatPlayerTime(Math.round(item.length)) }}</td>
        <td>
          <BubbleBoxTrigger
            v-if="item.entrance"
            tag="button"
            type="button"
            class="track-transition"
            :title="t('mixtape.studio.editTransition')"
            @click.stop="item.entrance && emit('transition', item.entrance)"
          >
            {{ item.entrance.items.map(({ track }) => track.mixOrder).join(' → ') }}
          </BubbleBoxTrigger>
          <span v-else>—</span>
        </td>
        <td>
          <div class="key-relation">
            <MixtapeStudioKeyBadge
              editable
              :disabled="mix.outputRunning.value || item.track.fileMissing"
              :musical-key="mix.formatArrangementKey(item.track)"
              @edit="emit('pitch', item.track.id, $event)"
            />
            <BubbleBoxTrigger
              v-if="item.move"
              tag="button"
              type="button"
              aria-haspopup="dialog"
              :aria-expanded="match?.right === item.track.id"
              :class="['relation', item.relation]"
              :data-match="item.track.id"
              :title="matchHint(item)"
              :aria-label="matchHint(item)"
              @click.stop="toggleMatch($event, item)"
            >
              <MixtapeHarmonyIcon :move="item.move" />
              <span>{{ t('mixtape.studio.move_' + item.move) }}</span>
            </BubbleBoxTrigger>
          </div>
        </td>
        <td>{{ mix.formatTrackBpm(item.track.originalBpm ?? item.track.bpm) }}</td>
        <td class="speed">
          <BubbleBoxTrigger
            v-if="speeds.has(item.track.id)"
            tag="span"
            :class="{ warning: speeds.get(item.track.id)?.warn }"
            :title="speeds.get(item.track.id)?.hint"
            >{{ speeds.get(item.track.id)?.warn ? '! ' : ''
            }}{{ speeds.get(item.track.id)?.percent }}</BubbleBoxTrigger
          >
          <span v-else>—</span>
        </td>
        <td class="tool-cell">
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="grid-edit"
            :disabled="item.track.fileMissing || mix.outputRunning.value"
            :aria-label="t('mixtape.menuBeatAlign') + ' · ' + mix.resolveTrackTitle(item.track)"
            :title="t('mixtape.menuBeatAlign')"
            @click.stop="mix.openBeatAlignDialog(item.track.id)"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 3v10m4-8v6m4-8v10m4-8v6M1 8h14" />
            </svg>
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            class="grid-edit remove-track"
            type="button"
            :disabled="item.linked || mix.outputRunning.value"
            :title="
              t(item.linked ? 'mixtape.studio.pairRemoveLocked' : 'mixtape.removeFromPlaylistMenu')
            "
            :aria-label="t('mixtape.removeFromPlaylistMenu') + ' · ' + item.title"
            @click.stop="remove(item)"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 4h12M6 4V2h4v2M4 4l1 10h6l1-10M7 6v6m2-6v6" /></svg
          ></BubbleBoxTrigger>
        </td>
        <td class="grip-cell">
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="order-grip"
            :aria-disabled="!!search.trim() || !order.available.value || groups.length < 2"
            :aria-label="
              t('mixtape.harmonicOrder.edit') + ' · ' + mix.resolveTrackTitle(item.track)
            "
            :title="t('mixtape.harmonicOrder.dragHint')"
            :draggable="!search.trim() && order.available.value && groups.length > 1"
            @click.stop
            @dragstart.stop="startDrag($event, item.group)"
            @dragend.stop="clearDrag"
            @keydown.up.stop.prevent="step($event, item.group, -1)"
            @keydown.down.stop.prevent="step($event, item.group, 1)"
          >
            <svg v-if="item.linked" viewBox="0 0 16 16" aria-hidden="true">
              <rect x="3.5" y="7" width="9" height="7" rx="1.5" />
              <path d="M5 7V5a3 3 0 0 1 6 0v2" />
            </svg>
            <svg v-else viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3 5h10M3 8h10M3 11h10" />
            </svg>
          </BubbleBoxTrigger>
        </td>
      </tr>
      <tr v-if="!filtered.length">
        <td colspan="11" class="no-match">{{ t('mixtape.studio.trackSearchEmpty') }}</td>
      </tr>
    </tbody>
  </table>
  <div v-else-if="!previewOrder" class="studio-panel-empty">{{ t('mixtape.trackEmptyHint') }}</div>
  <MixtapeHarmonicMatch
    v-if="match && matchRow"
    :key="match.right"
    :order="order"
    :pitch="pitch"
    :mix="mix"
    :left="match.left"
    :right="match.right"
    :anchor="match.anchor"
    :can-edit="!!matchRow.entrance"
    @close="match = undefined"
    @edit="editMatch"
  />
</template>

<style scoped>
.tracklist-actions {
  position: sticky;
  top: 0;
  z-index: 3;
  box-sizing: border-box;
  min-height: 32px;
  align-items: center;
  gap: 5px;
  display: flex;
  padding: 3px 8px;
  background: var(--bg-elev);
  border-bottom: 1px solid var(--border);
}
.multi-hint {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  min-width: 0;
  align-self: center;
  color: var(--text-secondary);
  font-size: 11px;
}
.auto-order {
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 2px 8px;
  cursor: pointer;
}
.auto-order:disabled {
  opacity: 0.45;
  cursor: default;
}
.studio-tracklist {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.order {
  width: 5%;
}
/* Leave the title column flexible after reserving the interactive key controls. */
.artist {
  width: 16%;
}
.transition {
  width: 9%;
}
.track-transition {
  padding: 2px 6px;
  border-radius: 3px;
  border: 1px solid color-mix(in srgb, var(--studio-transition) 45%, var(--border));
  background: transparent;
  color: var(--studio-transition);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.track-transition:hover {
  background: var(--hover);
}
.clock {
  width: 10%;
}
.key {
  width: 147px;
}
.bpm {
  width: 70px;
}
.tools {
  width: 60px;
}
.grip-col {
  width: 30px;
}
.key-relation {
  display: flex;
  gap: 5px;
  align-items: center;
}
.relation {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10px;
  color: var(--text-secondary);
}
.relation.same,
.relation.compatible {
  color: var(--studio-sample);
}
.relation.distant {
  color: var(--studio-amber);
}
.grip-cell {
  padding: 0;
}
.order-grip {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-secondary);
  cursor: grab;
}
.order-grip[aria-disabled='true'] {
  opacity: 0.45;
  cursor: default;
}
.order-grip:hover,
.order-grip:focus-visible {
  color: var(--text);
  background: var(--hover);
}
.order-grip svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
}
tbody tr.moving {
  opacity: 0.55;
}
tbody tr.drop-before td {
  box-shadow: inset 0 2px var(--studio-transition);
}
tbody tr.drop-after td {
  box-shadow: inset 0 -2px var(--studio-transition);
}
@media (max-width: 840px) {
  .studio-tracklist th,
  .studio-tracklist td:not(.grip-cell) {
    padding-inline: 4px;
  }
  .order {
    width: 28px;
  }
  .grip-col {
    width: 26px;
  }
  .key {
    width: 94px;
  }
  .tools {
    width: 54px;
  }
  .key-relation {
    gap: 2px;
  }
}
th,
td {
  padding: 0 8px;
  height: 28px;
  border-bottom: 1px solid var(--border);
  text-align: start;
}
th {
  position: sticky;
  top: 32px;
  z-index: 1;
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-weight: 500;
  font-size: 11px;
}
td {
  color: var(--text-secondary);
}
tbody tr {
  cursor: pointer;
}
tbody tr:hover {
  background: var(--hover);
}
tbody tr.selected {
  background: color-mix(in srgb, var(--studio-amber) 14%, var(--bg));
}
.track-order {
  display: inline-block;
  min-width: 18px;
  padding-left: 5px;
  border-left: 2px solid var(--studio-deck-a);
}
.track-order.deck-b {
  border-color: var(--studio-deck-b);
}
.track-name,
.grid-edit {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
.track-name,
.artist-name {
  display: block;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: start;
}
.grid-edit {
  width: 26px;
  height: 22px;
  border-radius: 3px;
  color: var(--text-secondary);
}
.grid-edit:hover {
  background: var(--hover);
  color: var(--text);
}
.grid-edit:disabled {
  opacity: 0.45;
  pointer-events: none;
}
.grid-edit svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  vertical-align: middle;
}
.select-rows,
.relation,
.name-line {
  display: flex;
  gap: 4px;
  align-items: center;
}
.select-rows svg,
.relation svg,
.art svg {
  flex: none;
  stroke: currentColor;
  stroke-width: 1.5;
  fill: none;
  width: 15px;
  height: 15px;
}
.tracklist-summary {
  flex: none;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-weak);
  white-space: nowrap;
}
.track-search {
  height: 24px;
  flex: 0 1 205px;
  min-width: 70px;
  margin-inline-start: auto;
  background: var(--bg);
  color: var(--text);
  font-size: 11px;
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 0 6px;
}
.auto-order {
  white-space: nowrap;
  height: 23px;
}
.auto-order:hover:enabled,
.relation:hover,
.relation[aria-expanded='true'] {
  background: var(--bg-hover);
}
.track-search:focus,
button:focus-visible {
  outline: 1px solid var(--studio-transition);
  outline-offset: -1px;
}
.art {
  width: 22px;
  height: 22px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 2px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  overflow: hidden;
}
.art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.is-full .art {
  width: 32px;
  height: 32px;
}
.track-copy {
  min-width: 0;
}
.narrow-meta {
  display: none;
}
@media (max-width: 865px) {
  .narrow-meta {
    display: flex;
    gap: 5px;
    min-width: 0;
    color: var(--text-secondary);
    font-size: 10px;
    line-height: 14px;
  }
  .narrow-artist {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
}
@media (min-width: 711px) {
  .narrow-artist {
    display: none;
  }
}
.is-full td {
  height: 39px;
}
.name-line {
  gap: 7px;
}
.track-name {
  min-width: 0;
}
.relation {
  padding: 2px;
  min-width: 19px;
  border: 0;
  background: transparent;
  border-radius: 3px;
  cursor: pointer;
}
.relation span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.duration,
.speed {
  width: 74px;
  white-space: nowrap;
}
.speed {
  font-size: 11px;
}
.warning {
  color: var(--studio-amber);
}
tbody tr.linked:not(.selected):not(:hover) {
  background: color-mix(in srgb, var(--studio-sample) 10%, var(--bg));
}
.linked .order-grip {
  color: var(--studio-sample);
}
.tool-cell {
  padding: 0;
  white-space: nowrap;
}
.remove-track:hover:enabled {
  color: var(--danger-text);
}
.no-match {
  text-align: center;
  cursor: default;
}
@media (max-width: 1060px) {
  .relation span {
    display: none;
  }
  .key {
    width: 88px;
  }
  .clock,
  .transition {
    width: 74px;
  }
  .artist {
    width: 14%;
  }
}
@media (max-width: 865px) {
  col.duration,
  td.duration,
  th.duration {
    display: none;
  }
  .multi-hint {
    display: none;
  }
  .bpm,
  .speed {
    width: 59px;
  }
  .order {
    width: 32px;
  }
  .clock,
  .transition {
    width: 64px;
  }
  .track-search {
    flex-basis: 142px;
  }
  .auto-order {
    padding-inline: 5px;
  }
}
@media (max-width: 710px) {
  .artist,
  td:nth-child(3),
  th:nth-child(3) {
    display: none;
  }
  .is-full .art {
    width: 24px;
    height: 24px;
  }
  .key {
    width: 75px;
  }
  .tracklist-actions {
    gap: 3px;
  }
  .name-line {
    gap: 3px;
  }
}
@media (max-width: 550px) {
  .speed,
  .art,
  .clock,
  td:nth-child(4),
  th:nth-child(4) {
    display: none;
  }
  .tracklist-actions {
    flex-wrap: wrap;
  }
}
.clash-filter {
  color: var(--studio-amber);
  border-color: color-mix(in srgb, var(--studio-amber) 50%, var(--border));
}
.clash-filter[aria-pressed='true'] {
  background: color-mix(in srgb, var(--studio-amber) 18%, var(--bg));
  border-color: var(--studio-amber);
  font-weight: 600;
}
</style>
