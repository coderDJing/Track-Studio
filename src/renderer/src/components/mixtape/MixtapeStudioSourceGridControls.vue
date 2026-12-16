<script setup lang="ts">
import { computed, ref, watch, onMounted, onScopeDispose } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  readStudioSourceGrid,
  studioSourceGridRevision as revision,
  type StudioSourceGrid
} from '@shared/mixtapeStudioSourceGrid'
import { projectSongBeatGridMapV2ToFixedGrid } from '@shared/songBeatGridMapV2'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import { listTransitionRanges } from '../../composables/mixtape/transitionDirectory'
import { withStudioGrid } from '../../composables/mixtape/useStudioSourceGrids'
import { useMixtapeShortcutLabels } from '../../composables/mixtape/useMixtapeShortcutLabels'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  ui: ReturnType<typeof useMixtapePageUi>
  focusedId: string
  blocked: boolean
}>()
const emit = defineEmits<{ error: [message: string] }>()
const { mix, ui } = props
const { t } = useI18n()
const { formatChord } = useMixtapeShortcutLabels()
const panel = ref<HTMLElement>()
const chosen = ref('')
const disabled = computed(
  () => props.blocked || ui.projectGainBusy.value || mix.outputRunning.value
)
const rows = computed(() => {
  const tracks = new Map(mix.tracks.value.map((t) => [t.id, t]))
  return mix.mixtapeRawItems.value.flatMap((raw) => {
    const track = raw.id && tracks.get(raw.id)
    if (!track || !raw.studioGridPinned) return []
    const current = readStudioSourceGrid(track)
    if (!current) return []
    const original =
      raw.originalSourceGrid && revision(raw.originalSourceGrid) !== revision(current)
        ? raw.originalSourceGrid
        : undefined
    return [{ track, current, original, library: raw.availableGrid, raw }]
  })
})
const pending = computed(() => rows.value.filter((row) => row.library))
const selected = computed(
  () => rows.value.find((r) => r.track.id === chosen.value) ?? rows.value[0]
)
const label = computed(() =>
  pending.value.length
    ? t('mixtape.studio.sourceGridAvailable', { count: pending.value.length })
    : t('mixtape.studio.gridProject')
)
const options = computed(() => {
  const row = selected.value
  if (!row) return []
  const { current, original, library } = row
  return [
    { key: 'current', grid: current, label: t('mixtape.studio.gridNow') },
    ...(library && (!original || revision(original) !== revision(library))
      ? [{ key: 'library', grid: library, label: t('mixtape.studio.gridLibrary') }]
      : []),
    ...(original ? [{ key: 'reset', grid: original, label: t('mixtape.studio.gridOriginal') }] : [])
  ] as const
})
function metrics(grid: StudioSourceGrid) {
  const p = projectSongBeatGridMapV2ToFixedGrid(grid.beatGridMap)!
  return p.bpm.toFixed(2) + ' BPM · ' + Number(p.firstBeatMs.toFixed(1)) + ' ms'
}
function focused() {
  const selection = mix.arrangementSelection.value
  if (selection.size)
    return selection.size === 1 ? rows.value.find((r) => selection.has(r.track.id)) : undefined
  const id = props.focusedId
  if (id) return rows.value.find((r) => r.track.id === id)
  const at = mix.playheadSec.value
  const active = mix.laneTracks.value
    .flat()
    .filter(
      (item) =>
        item.startSec <= at && item.startSec + mix.resolveTrackDurationSeconds(item.track) > at
    )
  return active.length === 1 ? rows.value.find((r) => r.track.id === active[0].track.id) : undefined
}
function open() {
  const row = focused()
  chosen.value = (row ?? pending.value[0] ?? rows.value[0])?.track.id ?? ''
  panel.value?.showPopover()
  requestAnimationFrame(() => panel.value?.focus({ preventScroll: true }))
}
function handlePanelKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return
  }
  if (disabled.value || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.target instanceof HTMLElement && event.target.closest('select,input,textarea')) return
  if (event.key === 'Home' || event.key === 'End') {
    const target = event.key === 'Home' ? rows.value[0] : rows.value.at(-1)
    if (target) {
      event.preventDefault()
      chosen.value = target.track.id
    }
    return
  }
  if (
    event.key === 'ArrowUp' ||
    event.key === 'ArrowDown' ||
    event.key === 'PageUp' ||
    event.key === 'PageDown' ||
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    const isPage = event.key === 'PageUp' || event.key === 'PageDown'
    const forward =
      event.key === 'ArrowDown' ||
      event.key === 'PageDown' ||
      event.code === 'BracketRight' ||
      event.key === ']'
    const index = rows.value.findIndex((row) => row.track.id === chosen.value)
    const step = (isPage ? 5 : 1) * (forward ? 1 : -1)
    const nextIdx = Math.max(0, Math.min(rows.value.length - 1, (index < 0 ? 0 : index) + step))
    const next = rows.value[nextIdx]
    if (next && next.track.id !== chosen.value) {
      event.preventDefault()
      chosen.value = next.track.id
    }
    return
  }
  if (event.repeat) return
  if (event.code === 'KeyN' && pending.value.length > 0) {
    event.preventDefault()
    const list = pending.value
    const curPos = list.findIndex((row) => row.track.id === chosen.value)
    const dir = event.shiftKey ? -1 : 1
    const nextRow =
      curPos >= 0
        ? list[(curPos + dir + list.length) % list.length]
        : dir > 0
          ? list[0]
          : list[list.length - 1]
    if (nextRow) chosen.value = nextRow.track.id
    return
  }
  if (event.shiftKey) return
  if (event.code === 'KeyE') {
    event.preventDefault()
    edit()
    return
  }
  if (event.code === 'KeyA' && selected.value?.library) {
    event.preventDefault()
    void apply('library')
    return
  }
  if (event.code === 'KeyR' && selected.value?.original) {
    event.preventDefault()
    void apply('reset')
    return
  }
  if (event.code === 'KeyL' && selected.value) {
    event.preventDefault()
    const targetId = selected.value.track.id
    close()
    mix.locateTrackOnTimeline(targetId)
    return
  }
  if (event.code === 'Space' || event.key === ' ') {
    event.preventDefault()
    if (auditioning.value) stopPreview()
    else if (selected.value) auditionGrid(selected.value.library ?? selected.value.current)
    return
  }
  if (event.key === '1' || event.key === '2' || event.key === '3') {
    const opt = options.value[Number(event.key) - 1]
    if (opt) {
      event.preventDefault()
      auditionGrid(opt.grid)
    }
  }
}
function wheelChosenTrack(event: WheelEvent) {
  if (disabled.value || !event.deltaY) return
  const index = rows.value.findIndex((row) => row.track.id === chosen.value)
  if (index < 0) return
  const next = rows.value[index + (event.deltaY > 0 ? 1 : -1)]
  if (next) chosen.value = next.track.id
}
function close() {
  panel.value?.hidePopover()
}
function edit() {
  if (!selected.value || disabled.value) return
  close()
  mix.openBeatAlignDialog(selected.value.track.id)
}
const auditioning = ref('')
watch(
  ui.audition.session,
  (session) => {
    if (!session) auditioning.value = ''
  },
  { flush: 'sync' }
)
function stopPreview() {
  if (auditioning.value) ui.audition.close()
  auditioning.value = ''
}
watch(
  () => [selected.value?.track.id, selected.value?.library, selected.value?.track.beatGridMap],
  (v, old) => {
    if (!v[0]) close()
    if (v.some((x, i) => x !== old[i])) stopPreview()
  }
)
function auditionGrid(grid: StudioSourceGrid) {
  if (!selected.value || disabled.value) return
  if (auditioning.value === revision(grid)) return stopPreview()
  const { track, raw, current } = selected.value
  const structure =
    raw.availableGrid && revision(raw.availableGrid) === revision(grid)
      ? raw.availableStructure
      : undefined
  const updated = revision(grid) !== revision(current)
  const layout = mix.laneTracks.value.flat()
  const item = layout.find((entry) => entry.track.id === track.id)
  const projection = projectSongBeatGridMapV2ToFixedGrid(grid.beatGridMap)
  if (!item || !projection) return
  const range = listTransitionRanges(layout, mix.resolveTrackDurationSeconds).find((row) =>
    row.items.some((entry) => entry.track.id === track.id)
  ) ?? {
    start: item.startSec,
    end:
      item.startSec +
      Math.min(mix.resolveTrackDurationSeconds(track), (8 * 4 * 60) / projection.bpm),
    items: [item]
  }
  const trackOverrides = updated
    ? new Map([[track.id, withStudioGrid(track, grid, structure)]])
    : undefined
  const previous = ui.audition.session.value
  ui.audition.open(range, (range.start + range.end) / 2, { fullLength: true, trackOverrides })
  if (ui.audition.session.value && ui.audition.session.value !== previous)
    auditioning.value = revision(grid)
}

async function apply(key: string) {
  const row = selected.value
  if (!row || disabled.value) return
  const target = key === 'reset' ? row.original : row.library
  if (
    target &&
    (await ui.sourceGrids.change(row.track, target, key === 'reset' ? 'reset' : 'library'))
  )
    close()
}
function onKey(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    !(event.ctrlKey || event.metaKey) ||
    !event.shiftKey ||
    event.altKey ||
    event.key !== 'Backspace' ||
    mix.beatAlignDialogVisible.value ||
    mix.outputDialogVisible.value ||
    mix.chapterDialogVisible.value ||
    mix.autoGainDialogVisible.value ||
    document.querySelector('[aria-modal="true"],.dialog-visible,:popover-open') ||
    (event.target instanceof Element &&
      event.target.closest(
        'input,select,textarea,[contenteditable=true],[role=dialog],[role=combobox]'
      ))
  )
    return
  event.preventDefault()
  event.stopImmediatePropagation()
  if (disabled.value || event.repeat) return
  const row = focused()
  if (!row?.original) {
    emit('error', t(row ? 'mixtape.studio.gridNotEdited' : 'mixtape.studio.gridPickOne'))
    return
  }
  void ui.sourceGrids.change(row.track, row.original, 'reset')
}
onMounted(() => window.addEventListener('keydown', onKey, true))
onScopeDispose(() => window.removeEventListener('keydown', onKey, true))
</script>

<template>
  <BubbleBoxTrigger
    v-if="rows.length"
    tag="button"
    wrapper-tag="span"
    class="grid-button"
    type="button"
    data-grid-open
    :title="label"
    :aria-label="label"
    aria-haspopup="dialog"
    aria-controls="studio-grids"
    @click="open"
  >
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.35"
      aria-hidden="true"
    >
      <path d="M2 1v14M6 4v8m4-8v8m4-11v14M1 8h14" />
    </svg>
    <b v-if="pending.length">{{ pending.length }}</b>
  </BubbleBoxTrigger>
  <section
    id="studio-grids"
    ref="panel"
    tabindex="-1"
    popover="auto"
    role="dialog"
    class="grid-panel"
    :aria-label="t('mixtape.studio.gridProject')"
    @keydown="handlePanelKeydown"
    @toggle="!panel?.matches(':popover-open') && stopPreview()"
  >
    <template v-if="selected">
      <header>
        <strong>{{ t('mixtape.studio.gridProject') }}</strong>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          data-grid-edit
          :title="t('mixtape.studio.gridAdjust')"
          shortcut="E"
          :disabled="disabled"
          @click="edit"
        >
          {{ t('mixtape.studio.gridAdjust') }}
        </BubbleBoxTrigger>
      </header>
      <select
        v-model="chosen"
        :disabled="disabled"
        :aria-label="t('mixtape.studio.gridProject')"
        @wheel.prevent="wheelChosenTrack"
      >
        <option v-for="{ track, library } in rows" :key="track.id" :value="track.id">
          {{ library ? '● ' : '' }}{{ mix.resolveTrackTitle(track) }}
        </option>
      </select>
      <div v-for="opt in options" :key="opt.key" class="grid-option" :data-grid-row="opt.key">
        <span
          ><strong>{{ opt.label }}</strong
          ><small>{{ metrics(opt.grid) }}</small></span
        >
        <button
          type="button"
          :disabled="disabled"
          :aria-pressed="auditioning === revision(opt.grid)"
          :aria-label="
            auditioning === revision(opt.grid)
              ? t('mixtape.studio.gridStop')
              : t('mixtape.studio.gridCompareLabel', { grid: opt.label })
          "
          @click="auditionGrid(opt.grid)"
        >
          {{
            t(
              auditioning === revision(opt.grid)
                ? 'mixtape.studio.gridStop'
                : 'mixtape.studio.gridCompare'
            )
          }}
        </button>
        <BubbleBoxTrigger
          v-if="opt.key === 'reset'"
          tag="button"
          wrapper-tag="span"
          type="button"
          :title="t('mixtape.studio.gridReset')"
          :shortcut="formatChord('Mod+Shift+Backspace')"
          :disabled="disabled"
          @click="apply(opt.key)"
          >{{ t('mixtape.studio.gridReset') }}</BubbleBoxTrigger
        >
        <button
          v-if="opt.key === 'library'"
          type="button"
          :disabled="disabled"
          @click="apply(opt.key)"
        >
          {{ t('mixtape.studio.gridApply') }}
        </button>
      </div>
      <p>{{ t('mixtape.studio.gridHint') }}</p>
    </template>
  </section>
</template>
<style scoped lang="scss">
.grid-button {
  anchor-name: --source-grid;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 23px;
  padding: 0 4px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  b {
    color: var(--studio-amber);
  }
}
.grid-button:hover,
.grid-panel button:enabled:hover {
  cursor: pointer;
  background: var(--hover);
}
.grid-panel {
  position: fixed;
  outline: none;
  position-anchor: --source-grid;
  inset: auto;
  margin: 0;
  left: clamp(6px, calc(anchor(center) - 178px), calc(100vw - 362px));
  bottom: calc(anchor(top) + 5px);
  box-sizing: border-box;
  width: min(356px, calc(100vw - 12px));
  max-height: calc(100vh - 16px);
  overflow: auto;
  padding: 10px;
  color: var(--text);
  background: var(--bg-elev);
  border: 1px solid var(--border);
  box-shadow: 0 4px 14px var(--mixtape-menu-shadow);
  border-radius: 5px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  header,
  .grid-option {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  header {
    justify-content: space-between;
  }
  .grid-option {
    padding: 5px 0;
    border-bottom: 1px solid var(--border);
  }
  .grid-option > span:first-child {
    margin-right: auto;
  }
  small {
    display: block;
    font-size: 11px;
    line-height: 1.6;
  }
  button,
  select {
    font: inherit;
    color: inherit;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg);
    height: 24px;
    padding: 0 6px;
  }
  button[aria-pressed='true'] {
    border-color: var(--studio-amber);
    background: color-mix(in srgb, var(--studio-amber) 18%, var(--bg));
  }
  button:disabled {
    opacity: 0.5;
  }
  select {
    width: 100%;
    margin: 7px 0 3px;
  }
  p,
  small {
    color: var(--text-weak);
  }
  p {
    white-space: normal;
    line-height: 1.5;
    font-size: 11px;
    margin: 7px 0 0;
  }
}
</style>
