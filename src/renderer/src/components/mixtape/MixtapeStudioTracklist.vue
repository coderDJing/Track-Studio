<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatPlayerTime } from '@shared/playerTime'
import { useCopyTracklistTimestamps } from '../../composables/mixtape/tracklistTimestamps'
import {
  planTracklistQuickSort,
  type TracklistQuickSortMode
} from '../../composables/mixtape/tracklistQuickSort'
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
import {
  detectTransitionBassClash,
  detectTransitionClash
} from '../../composables/mixtape/studioTransitionClash'
import { findUncoveredSilenceGaps } from '../../composables/mixtape/mixtapeExportFlightCheck'
import { computeTimelineSampleSpans } from '../../composables/mixtape/coverCarouselMetrics'
import {
  collectUnmutedTransitionTrimTargets,
  type TransitionTailState
} from '../../composables/mixtape/studioTransitionTrim'
import { summarizeTrackGainBadge } from '../../composables/mixtape/trackGainSummary'
import {
  computeTracklistMixHealthSummary,
  computeTracklistStemProgressSummary,
  findAdjacentAlertTrackId,
  resolveTracklistRowStepIndex
} from '../../composables/mixtape/tracklistSummaryMetrics'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { harmonyMove } from '@shared/mixtapeHarmony'
import MixtapeHarmonyIcon from './MixtapeHarmonyIcon.vue'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'
import MixtapeStudioOrderPreview from './MixtapeStudioOrderPreview.vue'
import MixtapeSetJourneyGraph from './MixtapeSetJourneyGraph.vue'
import MixtapeNextTrackSuggestDialog from './MixtapeNextTrackSuggestDialog.vue'
import MixtapeTracklistToolbar from './MixtapeTracklistToolbar.vue'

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
  resolveAllClashes: []
  muteAllUnusedAudio: [targets: TransitionTailState[]]
  closeGaps: []
  openAutoGain: []
  batchMasterTempo: [ids: string[], enabled: boolean]
  batchClearLoops: [ids: string[]]
  batchClearMutes: [ids: string[]]
}>()
const { t } = useI18n()
const previewOrder = ref<false | 'order' | 'mix'>(false)
const suggestNextOpen = ref(false)
const table = useTemplateRef<HTMLTableElement>('list')
const toolbarRef = useTemplateRef<InstanceType<typeof MixtapeTracklistToolbar>>('toolbar')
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
const sampleSpans = computed(() =>
  computeTimelineSampleSpans(
    mix.tracks.value,
    mix.sampleClips.clips.value,
    mix.resolveTrackDurationSeconds
  )
)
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
      mix.formatTrackBpm(item.track.originalBpm ?? item.track.bpm),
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
    const entrance = entrances.value.get(item.track.id)
    const clash = entrance
      ? detectTransitionClash(
          entrance,
          mix.resolveTrackSourceDurationSeconds,
          mix.resolveTrackDurationSeconds
        )
      : null
    const bassClash = entrance
      ? detectTransitionBassClash(entrance, mix.resolveTrackDurationSeconds)
      : null
    const hasUnresolvedClash = Boolean(
      (clash && !clash.resolved) || (bassClash && !bassClash.resolved)
    )
    const prevRow = all[i - 1]
    const rawGapSec = prevRow ? Math.max(0, start - prevRow.end) : 0
    const uncovered =
      prevRow && rawGapSec >= 0.2
        ? findUncoveredSilenceGaps(prevRow.end, start, sampleSpans.value, 0.2)
        : []
    const gapSec = Number(uncovered.reduce((sum, g) => sum + (g.end - g.start), 0).toFixed(1))
    const hasGap = i > 0 && !entrance && gapSec >= 0.2
    const sampleBridge = i > 0 && !entrance && rawGapSec >= 0.2 && !hasGap
    const hasAlert = move === 'distant' || bpmJump || hasGap || hasUnresolvedClash
    const gainBadge = summarizeTrackGainBadge(item.track)
    return {
      ...item,
      title,
      index,
      path,
      length: end - start,
      previous,
      entrance,
      clash,
      bassClash,
      hasUnresolvedClash,
      gapSec,
      hasGap,
      sampleBridge,
      gainBadge,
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
const unresolvedClashCount = computed(
  () => entries.value.filter((item) => item.hasUnresolvedClash).length
)
const gapCount = computed(() => entries.value.filter((item) => item.hasGap).length)
const unmutedTrimTargets = computed(() =>
  collectUnmutedTransitionTrimTargets(rows, mix.resolveTrackDurationSeconds)
)
const preparingAllStems = ref(false)
const stemProgressSummary = computed(() =>
  computeTracklistStemProgressSummary(
    entries.value.map((e) => e.track),
    mix.stemRuntimeProgressByTrackId.value
  )
)
async function prepareAllMissingStems() {
  const summary = stemProgressSummary.value
  if (!summary || !summary.idlePaths.length || preparingAllStems.value || mix.outputRunning.value)
    return
  preparingAllStems.value = true
  try {
    await window.electron.ipcRenderer.invoke('mixtape:stem:enqueue', {
      playlistId: mix.mixtapePlaylistId.value,
      filePaths: summary.idlePaths,
      profile: mix.mixtapeStemProfile.value
    })
  } finally {
    preparingAllStems.value = false
  }
}
const journeyItems = computed(() =>
  entries.value.map((item) => ({
    id: item.track.id,
    order: item.track.mixOrder,
    title: item.title,
    bpm: Number(item.track.originalBpm ?? item.track.bpm) || 120,
    key: mix.formatArrangementKey(item.track) || item.track.key || '',
    energy: item.track.energyScore,
    hasAlert: item.hasAlert,
    selected: selection.value.has(item.track.id),
    playing: isRowPlaying(item)
  }))
)
const mixHealthSummary = computed(() => computeTracklistMixHealthSummary(entries.value))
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
const focusId = ref('')
watch(mix.mixtapePlaylistId, () => {
  anchor.value = ''
  focusId.value = ''
})
function scrollRowIntoView(id: string) {
  void nextTick(() => {
    table.value
      ?.querySelector<HTMLElement>(`tr[data-track-row="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  })
}
function selectRow(event: MouseEvent, id: string) {
  const selected = new Set(selection.value)
  const ids = filtered.value.map((row) => row.track.id)
  if (event.shiftKey && ids.includes(anchor.value)) {
    const a = ids.indexOf(anchor.value),
      b = ids.indexOf(id)
    selection.value = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1))
    focusId.value = id
  } else if (event.ctrlKey || event.metaKey) {
    if (selected.has(id)) selected.delete(id)
    else selected.add(id)
    selection.value = selected
    anchor.value = id
    focusId.value = id
  } else {
    anchor.value = id
    focusId.value = id
    emit('locate', id)
  }
  table.value?.focus({ preventScroll: true })
}
function playFromRow(item: Row) {
  if (item.track.fileMissing || mix.outputRunning.value) return
  anchor.value = item.track.id
  focusId.value = item.track.id
  emit('locate', item.track.id)
  mix.transitionAudio.seek(item.startSec)
  if (!mix.transportPlaying.value && !mix.transportDecoding.value) {
    mix.handleTransportPlayFromStart()
  }
}
function onTableKeydown(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    (event.target instanceof Element &&
      event.target.closest('input,select,textarea,button,[contenteditable=true]'))
  )
    return
  if (event.altKey && !event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
    if (
      visibleSelection.value.size !== 1 ||
      search.value.trim() ||
      onlyClashes.value ||
      !order.available.value
    )
      return
    const [selectedId] = visibleSelection.value
    const row = filtered.value.find((item) => item.track.id === selectedId)
    if (!row) return
    const nextGroup =
      groups.value[groups.value.indexOf(row.group) + (event.key === 'ArrowUp' ? -1 : 1)]
    if (!nextGroup) return
    event.preventDefault()
    event.stopPropagation()
    void order.move(row.group, nextGroup).then(() => scrollRowIntoView(selectedId))
    return
  }
  if (event.altKey) return
  if (!event.ctrlKey && !event.metaKey && !event.repeat && event.code === 'KeyJ') {
    const curId =
      focusId.value || (visibleSelection.value.size === 1 ? [...visibleSelection.value][0] : '')
    const nextAlertId = findAdjacentAlertTrackId(filtered.value, curId, event.shiftKey ? -1 : 1)
    if (!nextAlertId) return
    event.preventDefault()
    event.stopPropagation()
    selection.value = new Set([nextAlertId])
    anchor.value = nextAlertId
    focusId.value = nextAlertId
    emit('locate', nextAlertId)
    scrollRowIntoView(nextAlertId)
    return
  }
  if (event.shiftKey && !event.ctrlKey && !event.metaKey) {
    if (!filtered.value.length) return
    const ids = filtered.value.map((item) => item.track.id)
    if (
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown' ||
      event.key === 'Home' ||
      event.key === 'End'
    ) {
      const currentHead =
        focusId.value && ids.includes(focusId.value)
          ? focusId.value
          : anchor.value && ids.includes(anchor.value)
            ? anchor.value
            : [...visibleSelection.value].at(-1) || ''
      const currentIdx = ids.indexOf(currentHead)
      const nextIdx =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? ids.length - 1
            : currentIdx < 0
              ? event.key === 'ArrowDown'
                ? 0
                : ids.length - 1
              : Math.max(
                  0,
                  Math.min(ids.length - 1, currentIdx + (event.key === 'ArrowDown' ? 1 : -1))
                )
      const nextId = ids[nextIdx]
      if (!nextId) return
      event.preventDefault()
      event.stopPropagation()
      const baseAnchor = anchor.value && ids.includes(anchor.value) ? anchor.value : nextId
      anchor.value = baseAnchor
      focusId.value = nextId
      const a = ids.indexOf(baseAnchor)
      selection.value = new Set(ids.slice(Math.min(a, nextIdx), Math.max(a, nextIdx) + 1))
      scrollRowIntoView(nextId)
    }
    return
  }
  if (event.shiftKey) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
    event.preventDefault()
    event.stopPropagation()
    selectAll(true)
    return
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    event.stopPropagation()
    toolbarRef.value?.focusSearch()
    return
  }
  if (event.ctrlKey || event.metaKey) return
  if (event.key === '/') {
    event.preventDefault()
    event.stopPropagation()
    toolbarRef.value?.focusSearch()
    return
  }
  if (event.key === 'Escape' && selection.value.size > 0) {
    event.preventDefault()
    event.stopPropagation()
    selection.value = new Set()
    return
  }
  const currentId =
    focusId.value && filtered.value.some((item) => item.track.id === focusId.value)
      ? focusId.value
      : visibleSelection.value.size === 1
        ? [...visibleSelection.value][0]
        : ''
  const nextStepIdx = resolveTracklistRowStepIndex({
    total: filtered.value.length,
    currentIdx: filtered.value.findIndex((item) => item.track.id === currentId),
    key: event.key,
    code: event.code
  })
  if (nextStepIdx !== null) {
    const nextRow = filtered.value[nextStepIdx]
    if (!nextRow) return
    event.preventDefault()
    event.stopPropagation()
    selection.value = new Set([nextRow.track.id])
    anchor.value = nextRow.track.id
    focusId.value = nextRow.track.id
    emit('locate', nextRow.track.id)
    scrollRowIntoView(nextRow.track.id)
    return
  }
  if (!event.repeat && event.key === ' ') {
    if (visibleSelection.value.size !== 1) return
    const [selectedId] = visibleSelection.value
    const row = filtered.value.find((item) => item.track.id === selectedId)
    if (!row) return
    event.preventDefault()
    event.stopPropagation()
    if (mix.transportPlaying.value) void mix.handleTransportToggle()
    else playFromRow(row)
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (visibleSelection.value.size !== 1) return
    const [selectedId] = visibleSelection.value
    const row = filtered.value.find((item) => item.track.id === selectedId)
    if (!row || row.linked || mix.outputRunning.value) return
    event.preventDefault()
    event.stopPropagation()
    void remove(row)
  } else if (event.key === 'Enter') {
    if (visibleSelection.value.size !== 1) return
    const [selectedId] = visibleSelection.value
    const row = filtered.value.find((item) => item.track.id === selectedId)
    if (!row) return
    event.preventDefault()
    event.stopPropagation()
    playFromRow(row)
  } else if (!event.repeat && (event.code === 'KeyT' || event.code === 'KeyG')) {
    if (visibleSelection.value.size !== 1) return
    const [selectedId] = visibleSelection.value
    const row = filtered.value.find((item) => item.track.id === selectedId)
    if (!row) return
    if (event.code === 'KeyT' && row.entrance) {
      event.preventDefault()
      event.stopPropagation()
      emit('transition', row.entrance)
    } else if (event.code === 'KeyG' && !row.track.fileMissing && !mix.outputRunning.value) {
      event.preventDefault()
      event.stopPropagation()
      mix.openBeatAlignDialog(row.track.id)
    }
  }
}
function playFromJourneyNode(id: string) {
  const row = entries.value.find((item) => item.track.id === id)
  if (row) playFromRow(row)
}
function isRowPlaying(item: Row): boolean {
  if (!mix.transportPlaying.value) return false
  const at = mix.playheadSec.value
  return at >= item.startSec && at < item.startSec + item.length
}
function applyQuickSort(event: Event) {
  const select = event.target as HTMLSelectElement
  const mode = select.value as TracklistQuickSortMode | ''
  select.value = ''
  if (!mode || !order.available.value) return
  const nextIds = planTracklistQuickSort(
    entries.value.map((row) => ({
      id: row.track.id,
      group: row.group,
      bpm: row.track.originalBpm ?? row.track.bpm,
      key: arrangementKey(row.track),
      energy: row.track.energyScore
    })),
    mode
  )
  if (nextIds) void order.reorder(nextIds)
}
const visibleSelection = computed(
  () =>
    new Set(
      filtered.value.filter((row) => selection.value.has(row.track.id)).map((row) => row.track.id)
    )
)
const allPairs = computed(() =>
  entries.value.flatMap((b, i) => {
    const a = entries.value[i - 1]
    if (!a) return []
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
const pairs = computed(() => {
  const selected = visibleSelection.value
  return allPairs.value.filter(({ ids }) => selected.has(ids[0]) && selected.has(ids[1]))
})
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
    if (allPairs.value.some((p) => !p.locked))
      lockActions.push({ menuName: 'mixtape.studio.lockAll' })
    if (allPairs.value.some((p) => p.locked))
      lockActions.push({ menuName: 'mixtape.studio.unlockAll' })
  }
  const batchActions: IMenu[] = []
  const selectedIds = [...selection.value]
  if (selectedIds.length && !mix.outputRunning.value) {
    const selectedTracks = entries.value
      .filter((row) => selection.value.has(row.track.id))
      .map((row) => row.track)
    if (selectedTracks.some((t) => !t.fileMissing && t.masterTempo === false))
      batchActions.push({ menuName: 'mixtape.studio.batchKeyLockOn' })
    if (selectedTracks.some((t) => !t.fileMissing && t.masterTempo !== false))
      batchActions.push({ menuName: 'mixtape.studio.batchKeyLockOff' })
    if (selectedTracks.some((t) => (t.loopSegments?.length ?? 0) > 0))
      batchActions.push({ menuName: 'mixtape.studio.batchClearLoops' })
    if (selectedTracks.some((t) => (t.volumeMuteSegments?.length ?? 0) > 0))
      batchActions.push({ menuName: 'mixtape.studio.batchClearMutes' })
  }
  const menuGroups = [
    actions,
    ...(lockActions.length ? [lockActions] : []),
    ...(batchActions.length ? [batchActions] : [])
  ]
  const result = await rightClickMenu({
    menuArr: menuGroups,
    clickEvent: e,
    isValid: () => mix.mixtapePlaylistId.value === project && !!table.value?.isConnected
  })
  if (result === 'cancel') return
  const name = result.menuName
  if (name === 'mixtape.studio.trackAll' || name === 'mixtape.studio.trackClear')
    selectAll(name === 'mixtape.studio.trackAll')
  else if (name === 'mixtape.studio.batchKeyLockOn') emit('batchMasterTempo', selectedIds, true)
  else if (name === 'mixtape.studio.batchKeyLockOff') emit('batchMasterTempo', selectedIds, false)
  else if (name === 'mixtape.studio.batchClearLoops') emit('batchClearLoops', selectedIds)
  else if (name === 'mixtape.studio.batchClearMutes') emit('batchClearMutes', selectedIds)
  else if (order.available.value) {
    const useAll = name === 'mixtape.studio.lockAll' || name === 'mixtape.studio.unlockAll'
    const targets = useAll ? allPairs.value : pairs.value
    void order.locks(
      targets.map((p) => p.ids),
      name === 'mixtape.studio.lockSelected' || name === 'mixtape.studio.lockAll'
    )
  }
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
function onGripKeydown(event: KeyboardEvent, group: string) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    void step(event, group, event.key === 'ArrowUp' ? -1 : 1)
  } else if (event.key === 'Home' || event.key === 'End') {
    const dest = event.key === 'Home' ? groups.value[0] : groups.value.at(-1)
    if (
      !dest ||
      dest === group ||
      search.value.trim() ||
      onlyClashes.value ||
      !order.available.value
    )
      return
    event.preventDefault()
    const grip = event.currentTarget as HTMLElement
    void order.move(group, dest).then(async () => {
      await nextTick()
      if (grip.isConnected) {
        grip.focus({ preventScroll: true })
        grip.scrollIntoView({ block: 'nearest' })
      }
    })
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
  <MixtapeTracklistToolbar
    v-else-if="entries.length"
    ref="toolbar"
    v-model:search="search"
    v-model:only-clashes="onlyClashes"
    :entry-count="entries.length"
    :filtered-count="filtered.length"
    :selection-size="selection.size"
    :visible-selection-size="visibleSelection.size"
    :all-selected="allSelected"
    :order-available="order.available.value"
    :group-count="groups.length"
    :has-energy="
      entries.some(
        (row) => typeof row.track.energyScore === 'number' && Number.isFinite(row.track.energyScore)
      )
    "
    :can-bulk-lock="pairs.some((p) => !p.locked)"
    :can-bulk-unlock="pairs.some((p) => p.locked)"
    :harmony="order.harmony.value"
    :alert-count="alertCount"
    :unresolved-clash-count="unresolvedClashCount"
    :gap-count="gapCount"
    :unmuted-trim-count="unmutedTrimTargets.length"
    :output-running="mix.outputRunning.value"
    :stem-progress-summary="stemProgressSummary"
    :preparing-all-stems="preparingAllStems"
    :mix-health-summary="mixHealthSummary"
    :timeline-duration-sec="mix.timelineDurationSec.value"
    :copied-tracklist="copiedTracklist"
    @menu="menu"
    @select-all="selectAll"
    @bulk-lock="
      (lock) =>
        order.locks(
          pairs.map((p) => p.ids),
          lock
        )
    "
    @preview-order="previewOrder = $event"
    @quick-sort="applyQuickSort"
    @set-harmony="order.setHarmony"
    @resolve-all-clashes="emit('resolveAllClashes')"
    @close-gaps="emit('closeGaps')"
    @mute-all-unused-audio="emit('muteAllUnusedAudio', unmutedTrimTargets)"
    @open-suggest-next="suggestNextOpen = true"
    @open-auto-gain="emit('openAutoGain')"
    @prepare-all-missing-stems="prepareAllMissingStems"
    @copy-tracklist-timestamps="copyTracklistTimestamps"
  />
  <MixtapeSetJourneyGraph
    v-if="entries.length >= 2 && !previewOrder"
    :items="journeyItems"
    @locate="emit('locate', $event)"
    @play="playFromJourneyNode"
  />
  <table
    v-if="entries.length && !previewOrder"
    ref="list"
    tabindex="0"
    class="studio-tracklist"
    :class="{ 'is-full': full }"
    :aria-label="t('mixtape.studio.panels.tracks')"
    @contextmenu.prevent.stop="menu"
    @keydown="onTableKeydown"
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
          'is-playing': isRowPlaying(item),
          linked: item.linked,
          moving: dragging === item.group,
          'drop-before': dropLine?.id === item.track.id && dropLine.before,
          'drop-after': dropLine?.id === item.track.id && !dropLine.before
        }"
        @click="selectRow($event, item.track.id)"
        @dblclick="playFromRow(item)"
        @dragover="overRow($event, item.group)"
        @drop="dropRow($event, item.group)"
      >
        <td class="order-cell">
          <span class="track-order" :class="{ 'deck-b': item.laneIndex === 1 }">{{
            item.track.mixOrder
          }}</span>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="row-play-btn"
            data-tracklist-row-play
            :disabled="item.track.fileMissing"
            :title="t('mixtape.studio.playFromTrackHint')"
            :aria-label="t('mixtape.studio.playFromTrackHint') + ' · ' + item.title"
            @click.stop="playFromRow(item)"
          >
            ▶
          </BubbleBoxTrigger>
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
              <BubbleBoxTrigger
                v-if="item.gainBadge"
                tag="span"
                class="track-gain-badge"
                :class="item.gainBadge.positive ? 'is-boost' : 'is-cut'"
                data-track-gain-badge
                :title="t('mixtape.studio.trackGainBadgeHint', { gain: item.gainBadge.label })"
                >{{ item.gainBadge.label }}</BubbleBoxTrigger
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
            :class="{ 'is-clash': item.hasUnresolvedClash }"
            :title="
              item.clash && !item.clash.resolved
                ? `${t('mixtape.studio.editTransition')} · ${t('mixtape.studio.transitionClashHint', { out: item.clash.outgoingLabel, in: item.clash.incomingLabel, sec: item.clash.totalSec.toFixed(1) })}`
                : item.bassClash && !item.bassClash.resolved
                  ? `${t('mixtape.studio.editTransition')} · ${t('mixtape.studio.bassClashHint', { sec: item.bassClash.spanSec.toFixed(1) })}`
                  : t('mixtape.studio.editTransition')
            "
            @click.stop="item.entrance && emit('transition', item.entrance)"
          >
            {{ item.entrance.items.map(({ track }) => track.mixOrder).join(' → ')
            }}<em v-if="item.hasUnresolvedClash" class="clash-dot">!</em>
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            v-else-if="item.hasGap"
            tag="button"
            type="button"
            class="track-transition is-clash"
            data-track-gap
            :title="t('mixtape.studio.trackGapAlertHint', { sec: item.gapSec.toFixed(1) })"
            @click.stop="emit('locate', item.track.id)"
          >
            {{ t('mixtape.studio.trackGapBadge', { sec: item.gapSec.toFixed(1) }) }}
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            v-else-if="item.sampleBridge"
            tag="button"
            type="button"
            class="track-transition is-bridge"
            data-track-sample-bridge
            :title="t('mixtape.studio.sampleBridgeHint')"
            @click.stop="emit('locate', item.track.id)"
          >
            {{ t('mixtape.studio.sampleBridgeBadge') }}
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
            @keydown.stop="onGripKeydown($event, item.group)"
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
    :entrance-start="matchRow.entrance?.start"
    :entrance-end="matchRow.entrance?.end"
    @close="match = undefined"
    @edit="editMatch"
  />
  <MixtapeNextTrackSuggestDialog
    v-if="suggestNextOpen"
    :mix="mix"
    :harmony="order.harmony.value"
    :initial-track-id="selection.size === 1 ? [...selection][0] : entries.at(-1)?.track.id"
    @close="suggestNextOpen = false"
  />
</template>

<style scoped lang="scss" src="./MixtapeStudioTracklist.scss"></style>
