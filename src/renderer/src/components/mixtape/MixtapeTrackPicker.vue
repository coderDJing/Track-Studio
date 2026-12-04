<script setup lang="ts">
import { arrangementKey } from '@shared/mixtapeTrackPitch'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ISongInfo } from 'src/types/globals'
import {
  isCurrentRendererWindowsPathPlatform,
  normalizeFilePathForComparison
} from '@shared/filePathComparison'
import {
  pickerFit,
  pickerSearchText,
  pickerOrderValue,
  type MixtapePickerTrack,
  type PickerSort
} from '@shared/mixtapePicker'
import { buildMixtapeDragSessionItem } from '@renderer/utils/mixtapeDragSession'
import type { useHarmonicTimelineOrder } from '@renderer/composables/mixtape/useHarmonicTimelineOrder'
import { useFixedVirtualList } from '../customFileSelector/useFixedVirtualList'
import MixtapePickerAudition from './MixtapePickerAudition.vue'
import MixtapePickerPlay from './MixtapePickerPlay.vue'
import MixtapePreviewRoute from './MixtapePreviewRoute.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const { tool } = defineProps<{ tool: ReturnType<typeof useHarmonicTimelineOrder> }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const ipc = window.electron.ipcRenderer
const project = tool.playlistId.value
const windows = isCurrentRendererWindowsPathPlatform()
const pathKey = (file: string) => normalizeFilePathForComparison(file, windows)
type Row = MixtapePickerTrack & { id: string; text: string }
const catalog = shallowRef<Row[]>([])
const auditionRow = computed(() =>
  catalog.value.find((row) => row.id === tool.preview.activeId.value)
)
const selected = shallowRef(new Map<string, Row>())
const present = computed(() => new Set(tool.tracks.value.map((track) => pathKey(track.filePath))))
const last = tool.lastTrack
const collator = new Intl.Collator(undefined, { numeric: true })
const search = ref(''),
  fitsOnly = ref(false),
  sort = ref<PickerSort>('fit'),
  ascending = ref(false)
const loading = ref(true),
  busy = ref(false),
  error = ref(''),
  searchInput = ref<HTMLInputElement>()
const viewport = ref<HTMLElement>()
let token = '',
  mounted = true
const seen = new Set<string>()
const columns = ['title', 'artist', 'bpm', 'key', 'energy', 'duration', 'fit'] as const
const columnLabel = (key: PickerSort) =>
  ({
    title: t('tracks.title'),
    artist: t('columns.artist'),
    bpm: 'BPM',
    key: t('columns.key'),
    energy: t('columns.energy'),
    duration: t('columns.duration'),
    fit: t('mixtape.picker.fit')
  })[key]
function fitDetail(fit: ReturnType<typeof pickerFit>) {
  if (!last.value) return ''
  const parts = []
  if (fit.harmonic !== null)
    parts.push(t('mixtape.picker.harmonicScore', { n: Math.round(fit.harmonic * 100) }))
  if (fit.delta !== null)
    parts.push(
      t('mixtape.picker.tempoDelta', { n: (fit.delta > 0 ? '+' : '') + fit.delta.toFixed(1) })
    )
  return parts.join(' · ') || t('mixtape.picker.fitUnknown')
}
const candidates = computed(() => {
  const tail = last.value
  const anchor = tail && {
    bpm: tail.originalBpm || tail.gridBaseBpm || tail.bpm,
    key: arrangementKey(tail)
  }
  return catalog.value
    .filter((row) => !present.value.has(pathKey(row.filePath)))
    .map((row) => ({ row, fit: pickerFit(row, anchor) }))
})
const rows = computed(() => {
  const words = pickerSearchText(search.value.trim()).split(/\s+/).filter(Boolean)
  const filtered = candidates.value.filter(
    ({ row, fit }) =>
      (!fitsOnly.value || fit.fits) && words.every((word) => row.text.includes(word))
  )
  const by = sort.value
  return filtered.sort((a, b) => {
    const av = by === 'fit' ? a.fit.score : pickerOrderValue(a.row, by)
    const bv = by === 'fit' ? b.fit.score : pickerOrderValue(b.row, by)
    const result =
      typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : collator.compare(String(av), String(bv))
    return (
      (ascending.value ? result : -result) ||
      a.row.title.localeCompare(b.row.title) ||
      a.row.filePath.localeCompare(b.row.filePath)
    )
  })
})
const { visibleEntries, totalHeight, offsetTop, attachViewport, resetScroll, scrollToIndex } =
  useFixedVirtualList(rows, { rowHeight: 30 })
watch([search, sort, ascending, fitsOnly], resetScroll)
watch(present, (paths) => {
  selected.value = new Map(
    [...selected.value].filter(([, row]) => !paths.has(pathKey(row.filePath)))
  )
})
async function focusRow(index: number) {
  if (index < 0 || index >= rows.value.length) return
  scrollToIndex(index)
  await nextTick()
  viewport.value
    ?.querySelector<HTMLElement>(`[data-index="${index}"]`)
    ?.focus({ preventScroll: true })
}
function setSort(key: PickerSort) {
  ascending.value = sort.value === key ? !ascending.value : ['title', 'artist', 'key'].includes(key)
  sort.value = key
}
function toggle(row: Row) {
  if (busy.value) return
  const next = new Map(selected.value)
  if (!next.delete(row.id)) next.set(row.id, row)
  selected.value = next
}
function page(_event: unknown, data: { token: string; items: MixtapePickerTrack[] }) {
  if (!mounted || data.token !== token) return
  const batch: Row[] = []
  for (const item of data.items) {
    const id = 'picker:' + pathKey(item.filePath)
    if (seen.has(id)) continue
    seen.add(id)
    batch.push({
      ...item,
      id,
      text: pickerSearchText(
        [item.title, item.fileName, item.artist, item.genre, item.key, item.bpm].join(' ')
      )
    })
  }
  if (batch.length) catalog.value = catalog.value.concat(batch)
}
async function load() {
  const request = crypto.randomUUID()
  token = request
  loading.value = true
  error.value = ''
  seen.clear()
  catalog.value = []
  try {
    const failed = await ipc.invoke('mixtape:picker-catalog', { token: request })
    if (mounted && token === request) {
      if (failed) error.value = 'loadFailed'
      else {
        const latest = new Map(catalog.value.map((row) => [row.id, row]))
        selected.value = new Map(
          [...selected.value.keys()].flatMap((id) => {
            const row = latest.get(id)
            return row && !present.value.has(pathKey(row.filePath)) ? [[id, row] as const] : []
          })
        )
      }
    }
  } catch (e) {
    if (mounted && token === request) {
      console.error('[mixtape] Could not load track picker', e)
      error.value = 'loadFailed'
    }
  } finally {
    if (mounted && token === request) loading.value = false
  }
}
function close() {
  if (!busy.value) emit('close')
}
async function add(list = [...selected.value.values()]) {
  if (busy.value || !list.length || !mounted || !tool.canOpen.value) return
  busy.value = true
  tool.preview.stop()
  try {
    const songs: ISongInfo[] = await ipc.invoke(
      'mixtape:picker-resolve',
      list.map(({ filePath, playlistId }) => ({ filePath, playlistId }))
    )
    if (!mounted || project !== tool.playlistId.value || !tool.canOpen.value) return
    const items = songs.flatMap((song, i) => {
      if (present.value.has(pathKey(song.filePath))) return []
      const result = buildMixtapeDragSessionItem({
        song,
        filePath: song.filePath,
        sourceSongListUUID: list[i].playlistId,
        originPathSnapshot: list[i].playlistPath
      })
      return result ? [result] : []
    })
    if (!items.length) {
      error.value = 'changed'
      return
    }
    if (await tool.appendPickedTracks(project, items)) {
      if (mounted) emit('close')
    } else error.value = 'notAdded'
  } catch (e) {
    if (mounted) {
      console.error('[mixtape] Could not add selected tracks', e)
      error.value = 'addFailed'
    }
  } finally {
    busy.value = false
  }
}
const unsubscribe = ipc.on('mixtape:picker-page', page)
onMounted(() => {
  attachViewport(viewport.value)
  searchInput.value?.focus()
  void load()
})
onBeforeUnmount(() => {
  mounted = false
  unsubscribe()
  tool.preview.stop()
  if (loading.value)
    void ipc
      .invoke('mixtape:picker-catalog', { token, cancel: true })
      .catch((e) => console.error('[mixtape] Could not cancel picker scan', e))
})
</script>
<template>
  <div
    class="picker"
    @keydown.stop
    @keydown.esc.stop.prevent="close"
    @keydown.meta.enter.prevent="add()"
    @keydown.ctrl.enter.prevent="add()"
  >
    <header>
      <h2>{{ t('mixtape.picker.title') }}</h2>
      <span v-if="last" class="after">{{ t('mixtape.picker.after', { title: last.title }) }}</span>
      <input
        ref="searchInput"
        type="search"
        @keydown.down.prevent="focusRow(0)"
        v-model="search"
        :placeholder="t('mixtape.picker.search')"
        :aria-label="t('mixtape.picker.search')"
      />
      <BubbleBoxTrigger
        v-if="last"
        tag="button"
        type="button"
        class="fit-filter"
        :aria-pressed="fitsOnly"
        :title="t('mixtape.picker.fitHint')"
        @click="fitsOnly = !fitsOnly"
        >{{ t('mixtape.picker.fitOnly') }}</BubbleBoxTrigger
      >
    </header>
    <div class="table-head grid">
      <span></span
      ><button v-for="key in columns" :key="key" type="button" @click="setSort(key)">
        {{ columnLabel(key)
        }}<span v-if="sort === key" aria-hidden="true">{{ ascending ? ' ↑' : ' ↓' }}</span>
      </button>
    </div>
    <div
      ref="viewport"
      class="results"
      role="grid"
      aria-multiselectable="true"
      :aria-rowcount="rows.length"
      :aria-label="t('mixtape.picker.title')"
    >
      <div :style="{ height: totalHeight + 'px' }">
        <div :style="{ transform: 'translateY(' + offsetTop + 'px)' }">
          <div
            v-for="{ item: { row, fit }, index } in visibleEntries"
            :key="row.id"
            class="grid result"
            :class="{ chosen: selected.has(row.id) }"
            role="row"
            :aria-selected="selected.has(row.id)"
            :aria-rowindex="index + 1"
            :data-index="index"
            :data-file="row.fileName"
            @keydown.down.prevent="focusRow(index + 1)"
            @keydown.up.prevent="focusRow(index - 1)"
            @keydown.home.prevent="focusRow(0)"
            @keydown.end.prevent="focusRow(rows.length - 1)"
            tabindex="0"
            @click="toggle(row)"
            @dblclick="add([row])"
            @keydown.enter.self.exact.prevent="toggle(row)"
            @keydown.space.self.prevent="toggle(row)"
          >
            <span role="gridcell" class="play-cell"
              ><MixtapePickerPlay
                :row="row"
                :preview="tool.preview"
                @dblclick.stop
                @toggle="tool.preview.toggleSource(row)"
            /></span>
            <span role="gridcell" class="name"
              ><span v-if="selected.has(row.id)" class="check">✓ </span>{{ row.title }}</span
            >
            <span role="gridcell">{{ row.artist || '—' }}</span
            ><span role="gridcell">{{ row.bpm ? Number(row.bpm.toFixed(1)) : '—' }}</span
            ><span role="gridcell">{{ row.key || '—' }}</span
            ><span role="gridcell">{{ row.energy ?? '—' }}</span
            ><span role="gridcell">{{ row.duration || '—' }}</span
            ><BubbleBoxTrigger
              tag="span"
              role="gridcell"
              :class="{ 'fit-ok': fit.fits, 'fit-close': fit.close }"
              :title="fitDetail(fit)"
              :aria-label="fitDetail(fit) || undefined"
              >{{
                fit.fits
                  ? t('mixtape.picker.compatible')
                  : fit.close
                    ? t('mixtape.picker.closeFit')
                    : '—'
              }}</BubbleBoxTrigger
            >
          </div>
        </div>
      </div>
      <p v-if="!rows.length && !error">
        {{ t(loading ? 'mixtape.picker.loading' : 'mixtape.picker.empty') }}
      </p>
    </div>
    <MixtapePickerAudition
      v-if="auditionRow"
      :key="auditionRow.id"
      :row="auditionRow"
      :preview="tool.preview"
    />
    <footer>
      <MixtapePreviewRoute :route="tool.preview.routing" />
      <span v-if="error" role="status"
        >{{ t('mixtape.picker.' + error) }}
        <button type="button" v-if="!loading && !busy" @click="load()">
          {{ t('mixtape.picker.refresh') }}
        </button></span
      >
      <span v-else class="count"
        >{{ t('mixtape.picker.count', { n: rows.length }) }}{{ loading ? '…' : '' }}</span
      >
      <button v-if="selected.size" type="button" @click="selected = new Map()" :disabled="busy">
        {{ t('mixtape.picker.clear') }}
      </button>
      <button type="button" @click="close" :disabled="busy">{{ t('common.cancel') }}</button>
      <button type="button" class="add" :disabled="!selected.size || busy" @click="add()">
        {{ t('mixtape.picker.add', { n: selected.size }) }}
      </button>
    </footer>
  </div>
</template>
<style scoped>
.picker {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  color: var(--text);
}
header,
footer {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 16px;
}
h2 {
  font-weight: 600;
  font-size: 14px;
  margin: 0;
}
.after,
.count,
footer [role='status'] {
  color: var(--text-weak);
}
.after {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  max-width: 25%;
}
input[type='search'] {
  margin-inline-start: auto;
  width: clamp(145px, 24vw, 300px);
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 4px 8px;
  font: inherit;
}
button {
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  border: 0;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button:enabled:hover,
.result:hover {
  background: var(--hover);
}
.fit-filter,
footer > button {
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 4px 9px;
}
.fit-filter[aria-pressed='true'],
.add:enabled {
  border-color: var(--accent);
}
.grid {
  display: grid;
  grid-template-columns: 24px minmax(90px, 2.5fr) minmax(60px, 1.5fr) repeat(
      5,
      minmax(43px, 0.65fr)
    );
  align-items: center;
  column-gap: 5px;
  padding: 0 16px;
}
.table-head {
  border-block: 1px solid var(--border);
  color: var(--text-weak);
  min-height: 27px;
}
.table-head button {
  text-align: start;
  padding: 0;
  white-space: nowrap;
}
.results {
  overflow: auto;
  flex: 1;
  min-height: 0;
}
.result {
  height: 30px;
  box-sizing: border-box;
  cursor: pointer;
  border-bottom: 1px solid var(--border);
  font-variant-numeric: tabular-nums;
}
.result > span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.chosen {
  background: color-mix(in srgb, var(--accent) 12%, var(--bg-elev));
}
.fit-ok {
  color: var(--success-text);
}
.fit-close {
  color: var(--warning-text);
}
.check {
  color: var(--accent);
}
p {
  text-align: center;
  color: var(--text-weak);
}
footer {
  border-top: 1px solid var(--border);
}
.play-cell {
  display: flex;
  align-items: center;
}
</style>
