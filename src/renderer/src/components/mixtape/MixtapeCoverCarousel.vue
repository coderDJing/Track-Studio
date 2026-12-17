<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import rightClickMenu from '../rightClickMenu'
import confirmDialog from '../confirmDialog'
import type { IMenu } from 'src/types/globals'
import MixtapeCoverAutomation from './MixtapeCoverAutomation.vue'
import type { MixtapeGainEnvelopeEditor } from '../../composables/mixtape/useGainEnvelopeEditor'
import MixtapeHandoffStrip from './MixtapeHandoffStrip.vue'
import { studioHandoffStyle, type SwapTiming } from '../../composables/mixtape/studioHandoffStyle'
import { transitionAtTime } from '../../composables/mixtape/transitionDirectory'
import { useI18n } from 'vue-i18n'
import { formatTransitionTime } from '@shared/playerTime'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'
import MixtapeTransitionKey from './MixtapeTransitionKey.vue'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import {
  indexTrackEntrances,
  type TransitionDirectoryRow
} from '../../composables/mixtape/transitionDirectory'
import { useCoverThumbnails } from '../../pages/modules/songsArea/SongListRows/useCoverThumbnails'
import { openStudioTransitionContextMenu } from '../../composables/mixtape/useStudioTransitionContextMenu'
import {
  detectTransitionBassClash,
  detectTransitionClash
} from '../../composables/mixtape/studioTransitionClash'
import type { StudioTransitionPreset } from '../../composables/mixtape/clubCraftTransitionPresets'
import type { TransitionPrescription } from '../../composables/mixtape/studioTransitionAdvisor'
import {
  buildCoverAdvisorReport,
  computeCoverJoinGapState,
  computeCoverPairMetrics,
  computeCoverTransitionBars,
  computeTimelineSampleSpans,
  coverPairId as pairId,
  describeCoverPairKeys
} from '../../composables/mixtape/coverCarouselMetrics'
import {
  canCopyStudioTransition,
  canPasteStudioTransition,
  copyStudioTransition,
  planPasteStudioTransition
} from '../../composables/mixtape/studioTransitionClipboard'
import { useRuntimeStore } from '../../stores/runtime'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import MixtapeTransitionAdvisorBar from './MixtapeTransitionAdvisorBar.vue'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  studio: ReturnType<typeof useMixtapeStudioUi>
  selectedId: string
  pitchId?: string
  lockBusy: boolean
  editor: MixtapeGainEnvelopeEditor
}>()
const emit = defineEmits<{
  details: []
  track: [id: string]
  pitch: [id: string, event: MouseEvent, source: 'cover']
}>()
const { t } = useI18n()
const runtime = useRuntimeStore()
const viewport = ref<HTMLElement | null>(null)
const left = ref(0),
  width = ref(0)
// The same dimensions drive card positions, virtualisation and keyboard paging.
const cardWidth = computed(() => Math.round(Math.min(132, Math.max(84, width.value * 0.1))))
const slotWidth = computed(
  () => cardWidth.value + Math.min(78, Math.max(52, Math.round(width.value * 0.05)))
)
const order = props.studio.trackOrder.rows
const canReorder = props.studio.trackOrder.available
const dragId = ref('')
const dropTargetId = ref('')
const active = props.studio.studioTransition
const custom = ref(false)
const disabled = computed(
  () =>
    props.studio.presetBusy.value ||
    props.lockBusy ||
    props.mix.outputRunning.value ||
    (!!active.value && props.studio.isStudioPairLocked(active.value))
)
watch(active, (row) => {
  if (!row || row.items.length !== 2) custom.value = false
})
watch(custom, (enabled) => {
  if (
    enabled &&
    (props.studio.studioCategory.value === 'stems' ||
      !['volume', 'low', 'mid', 'high'].includes(props.studio.selectedMixParam.value))
  )
    props.studio.selectStudioCurve('volume')
  if (!enabled && active.value && props.studio.studioCategory.value === 'effects')
    props.studio.selectStudioCategory('curves')
})
function switchVolume(timing?: SwapTiming) {
  props.studio.selectStudioCurve('volume')
  void props.studio.applySwap('volume', timing)
}
const entrances = computed(() => indexTrackEntrances(props.studio.studioRows.value))
const sampleSpans = computed(() =>
  computeTimelineSampleSpans(
    props.mix.tracks.value,
    props.mix.sampleClips.clips.value,
    props.mix.resolveTrackDurationSeconds
  )
)
const lastCarouselPreset = ref<StudioTransitionPreset | null>(null)
watch(active, () => {
  lastCarouselPreset.value = null
})
const activeAdvisorReport = computed(() =>
  buildCoverAdvisorReport({
    row: active.value,
    stemsBusy: Boolean(props.studio.stemPreparation.value),
    canOverlapBars: (bars) => !props.studio.previewOverlap(bars, 'keep').reason,
    resolveTrackSourceDurationSeconds: props.mix.resolveTrackSourceDurationSeconds,
    resolveTrackDurationSeconds: props.mix.resolveTrackDurationSeconds
  })
)
function applyCarouselAdvisor(rec: TransitionPrescription, presetOnly: boolean) {
  if (disabled.value) return
  lastCarouselPreset.value = rec.preset
  void props.studio.applyStudioAdvisorPrescription(rec, presetOnly)
}
function applyCarouselGenreBridge(spinback: boolean) {
  if (disabled.value) return
  lastCarouselPreset.value = spinback ? 'backspinEcho' : 'brakeStop'
  void props.studio.applyStudioGenreBridge(spinback)
}
const songs = computed(() =>
  order.value.map(({ item }) => ({ filePath: item.track.mashupSourcePath || item.track.filePath }))
)
const extent = computed(() =>
  Math.max(0, (order.value.length - 1) * slotWidth.value + cardWidth.value)
)
const first = computed(() =>
  Math.max(0, Math.min(order.value.length - 1, Math.floor(left.value / slotWidth.value)))
)
const count = computed(() => Math.max(1, Math.ceil(width.value / slotWidth.value)))
const last = computed(() => Math.min(order.value.length, first.value + count.value + 1))
const visibleSongs = computed(() =>
  songs.value.slice(first.value, last.value).map((song, i) => ({ song, idx: i + first.value }))
)
const covers = useCoverThumbnails({
  songs,
  visibleSongsWithIndex: visibleSongs,
  actualStartIndex: first,
  actualEndIndex: last,
  startIndex: first,
  endIndex: last,
  visibleCount: count,
  sessionIdentity: props.mix.mixtapePlaylistId,
  thumbnailSize: 160,
  platform: computed(() => runtime.setting.platform)
})
const keyTarget = shallowRef<{ id: string; anchor: HTMLElement }>()
const effects = props.studio.transitionEffects
watch(
  () => active.value && pairId(active.value),
  (id) => {
    if (id !== keyTarget.value?.id) keyTarget.value = undefined
  }
)
function editKeys(event: MouseEvent, row: TransitionDirectoryRow) {
  if (!(event.currentTarget instanceof HTMLElement)) return
  const anchor = event.currentTarget
  if (anchor === keyTarget.value?.anchor) {
    keyTarget.value = undefined
    return
  }
  props.studio.selectStudioTransition(row, row.items[1].track.id)
  keyTarget.value = { id: pairId(row), anchor }
}
const cards = computed(() => {
  const start = Math.max(0, first.value - 1)
  const energyPrefix = t('mixtape.studio.setJourneyEnergy')
  return order.value.slice(start, last.value + 1).map((song, offset) => {
    const i = start + offset,
      next = order.value[i + 1]
    const entry = next && entrances.value.get(next.id)
    const link = entry?.items.some(({ track }) => track.id === song.id) ? entry : undefined
    const title = props.mix.resolveTrackTitle(song.item.track)
    const handoff = link && studioHandoffStyle(link, props.mix.resolveTrackSourceDurationSeconds)
    const flat = handoff?.untouched()
    const bars = computeCoverTransitionBars(link, props.mix.resolveTrackSourceDurationSeconds)
    const { bpmDiff, bpmWarn, energyLabel, energyTransition } = computeCoverPairMetrics(
      song.item.track,
      next?.item.track,
      energyPrefix
    )
    const clash = link
      ? detectTransitionClash(
          link,
          props.mix.resolveTrackSourceDurationSeconds,
          props.mix.resolveTrackDurationSeconds
        )
      : null
    const bassClash = link
      ? detectTransitionBassClash(link, props.mix.resolveTrackDurationSeconds)
      : null
    const { uncoveredGapSec, sampleBridge } = computeCoverJoinGapState(
      song.end,
      next?.start,
      Boolean(link),
      sampleSpans.value
    )
    return {
      song,
      i,
      next,
      link,
      uncoveredGapSec,
      sampleBridge,
      method: flat ? null : handoff?.identify(),
      swap: handoff?.volumeSwap,
      flat,
      bars,
      bpmDiff,
      bpmWarn,
      energyLabel,
      energyTransition,
      clash,
      bassClash,
      title,
      path: songs.value[i].filePath,
      key: props.mix.formatArrangementKey(song.item.track),
      harmony:
        link?.items.length === 2
          ? describeCoverPairKeys(
              link,
              props.studio.trackOrder.harmony.value,
              props.mix.formatArrangementKey,
              t
            )
          : undefined,
      independent: link && props.studio.tempo.independent(link),
      locked: link && props.studio.isStudioPairLocked(link),
      names: link?.items.map(({ track }) => props.mix.resolveTrackTitle(track)).join(' → ')
    }
  })
})
const selectedHandoff = computed(() => {
  if (!active.value) return
  const visible = cards.value.find((card) => card.link === active.value)
  if (visible) return visible
  const handoff = studioHandoffStyle(active.value, props.mix.resolveTrackSourceDurationSeconds)
  return { flat: handoff?.untouched(), method: handoff?.identify() }
})
const playingRow = computed(() =>
  props.mix.transportPlaying.value || props.studio.auditionPlaying.value
    ? transitionAtTime(props.studio.studioRows.value, props.mix.playheadSec.value)
    : null
)
const playingTrackIds = computed(() => {
  if (!props.mix.transportPlaying.value) return new Set<string>()
  const at = props.mix.playheadSec.value
  return new Set(
    order.value
      .filter((row) => {
        const end = row.start + props.mix.resolveTrackDurationSeconds(row.item.track)
        return at >= row.start && at < end
      })
      .map((row) => row.id)
  )
})
function playFromCard(id: string, startSec: number) {
  openTrack(id)
  props.mix.transitionAudio.seek(startSec)
  if (!props.mix.transportPlaying.value) void props.mix.handleTransportToggle()
}
function resolveCarouselClash(
  row: TransitionDirectoryRow,
  nextId: string,
  mode?: 'vocal' | 'bassSwap'
) {
  props.studio.selectStudioTransition(row, nextId)
  props.studio.resolveStudioTransitionClash(mode === 'bassSwap' ? 'bassSwap' : undefined)
}
function syncScroll() {
  left.value = viewport.value?.scrollLeft ?? 0
}
function reveal(index: number, withTransition = false) {
  const el = viewport.value
  if (!el || index < 0 || !el.clientWidth) return
  const start = Math.max(0, index - (withTransition ? 1 : 0)) * slotWidth.value
  const end = index * slotWidth.value + cardWidth.value
  if (start < el.scrollLeft || end > el.scrollLeft + el.clientWidth) {
    el.scrollLeft = (start + end - el.clientWidth) / 2
    syncScroll()
  }
}
const target = computed(() => active.value?.items.at(-1)?.track.id ?? props.selectedId)
const targetIndex = computed(() => order.value.findIndex((s) => s.id === target.value))
watch([targetIndex, width, active], () => reveal(targetIndex.value, !!active.value), {
  flush: 'post'
})
async function cardMenu(event: MouseEvent | KeyboardEvent, id: string) {
  event.preventDefault()
  event.stopPropagation()
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const clickEvent =
    event instanceof MouseEvent && (event.clientX || event.clientY)
      ? event
      : new MouseEvent('contextmenu', { clientX: rect.left, clientY: rect.bottom })
  const rows = props.studio.trackOrder.rows.value
  const index = rows.findIndex((row) => row.id === id)
  const row = rows[index]
  if (!row) return
  const valid = () => props.studio.trackOrder.rows.value.some((entry) => entry.id === id)
  const primary: IMenu[] = [{ menuName: 'mixtape.studio.carousel.jumpTrack' }]
  if (!row.item.track.fileMissing && !props.mix.outputRunning.value) {
    primary.unshift({ menuName: 'mixtape.studio.carousel.playFromTrack' })
    primary.push({ menuName: 'mixtape.adjustGridMenu' })
  }
  primary.push({ menuName: 'mixtape.studio.replacement.menu' })
  const menuArr: IMenu[][] = [primary]
  if (canReorder.value) {
    const moveGroup: IMenu[] = []
    if (index > 0) moveGroup.push({ menuName: 'mixtape.studio.carousel.moveEarlier' })
    if (index < rows.length - 1) moveGroup.push({ menuName: 'mixtape.studio.carousel.moveLater' })
    if (moveGroup.length) menuArr.push(moveGroup)
  }
  if (!row.linked && !props.mix.outputRunning.value) {
    menuArr.push([{ menuName: 'mixtape.removeFromPlaylistMenu' }])
  }
  const result = await rightClickMenu({ menuArr, clickEvent, isValid: valid })
  if (result === 'cancel') return
  const action = result.menuName
  if (action === 'mixtape.studio.carousel.playFromTrack') {
    playFromCard(id, row.start)
  } else if (action === 'mixtape.studio.carousel.jumpTrack') {
    openTrack(id)
    props.mix.transitionAudio.seek(row.start)
  } else if (action === 'mixtape.adjustGridMenu') {
    props.mix.openBeatAlignDialog(id)
  } else if (action === 'mixtape.studio.replacement.menu') {
    void props.studio.replacement.start(id)
  } else if (action === 'mixtape.studio.carousel.moveEarlier' && index > 0) {
    void props.studio.trackOrder.move(id, rows[index - 1].id)
  } else if (action === 'mixtape.studio.carousel.moveLater' && index < rows.length - 1) {
    void props.studio.trackOrder.move(id, rows[index + 1].id)
  } else if (action === 'mixtape.removeFromPlaylistMenu') {
    const title = props.mix.resolveTrackTitle(row.item.track)
    const label = t('mixtape.removeFromPlaylistMenu')
    const ok = await confirmDialog({
      title: label,
      content: [t('mixtape.studio.pairRemoveConfirm', { name: title })],
      confirmText: label
    })
    if (ok === 'confirm' && valid() && !props.mix.outputRunning.value) {
      await props.mix.removeMixtapeItem(id)
    }
  }
}
function openTrack(id: string) {
  emit('track', id)
  props.studio.selectStudioPanel('track')
}
function openTransition(row: TransitionDirectoryRow, incoming: string) {
  props.studio.selectStudioTransition(row, incoming)
  if (!custom.value && props.studio.studioCategory.value === 'effects')
    props.studio.selectStudioCategory('curves')
}
function openTransitionMenu(row: TransitionDirectoryRow, incoming: string, event: MouseEvent) {
  void openStudioTransitionContextMenu({
    row,
    event,
    locked: props.studio.isStudioPairLocked(row),
    busy: props.lockBusy || props.studio.presetBusy.value || props.mix.outputRunning.value,
    isValid: () => props.studio.studioRows.value.includes(row),
    onEdit: (target) => openTransition(target, incoming),
    onAudition: (target) => props.studio.auditionStudioTransition(target),
    onCurves: (target) => {
      props.studio.selectStudioTransition(target, incoming)
      props.studio.selectStudioCategory('curves')
    },
    onStems: (target) => {
      props.studio.selectStudioTransition(target, incoming)
      props.studio.selectStudioCategory('stems')
    },
    onEffects: (target) => {
      props.studio.selectStudioTransition(target, incoming)
      props.studio.selectStudioCategory('effects')
    },
    onPreset: (target, preset) => {
      props.studio.selectStudioTransition(target, incoming)
      void props.studio.applyStudioPreset(preset)
    },
    onGenreBridge: (target, spinback) => {
      props.studio.selectStudioTransition(target, incoming)
      lastCarouselPreset.value = spinback ? 'backspinEcho' : 'brakeStop'
      void props.studio.applyStudioGenreBridge(spinback)
    },
    onCopy: canCopyStudioTransition(row, props.mix.resolveTrackSourceDurationSeconds)
      ? (target) => {
          const names = target.items
            .map(({ track }) => props.mix.resolveTrackTitle(track))
            .join(' → ')
          copyStudioTransition(target, props.mix.resolveTrackSourceDurationSeconds, names)
        }
      : undefined,
    canPaste: canPasteStudioTransition(row, props.mix.resolveTrackSourceDurationSeconds),
    onPaste: (target) => {
      const plan = planPasteStudioTransition(target, props.mix.resolveTrackSourceDurationSeconds)
      if (!plan || (!plan.changes.length && !plan.fx)) return
      props.studio.selectStudioTransition(target, incoming)
      props.studio.applySavedCurves(plan.changes, plan.fx)
    },
    onToggleLock: (target) => void props.studio.toggleStudioPairLock(target)
  })
}
let observer: ResizeObserver | undefined
onMounted(() => {
  const el = viewport.value
  if (!el) return
  const resize = () => {
    width.value = el.clientWidth
    syncScroll()
  }
  resize()
  observer = new ResizeObserver(resize)
  observer.observe(el)
})
onUnmounted(() => observer?.disconnect())
function page(direction: number) {
  viewport.value?.scrollBy({
    left: direction * Math.max(slotWidth.value, (count.value - 1) * slotWidth.value)
  })
}
function wheel(event: WheelEvent) {
  const el = viewport.value
  if (!el || event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY))
    return
  const before = el.scrollLeft
  const delta =
    event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1)
  el.scrollLeft += delta
  if (el.scrollLeft !== before) event.preventDefault()
}
function onCardDragStart(id: string, event: DragEvent) {
  if (!canReorder.value) {
    event.preventDefault()
    return
  }
  dragId.value = id
  dropTargetId.value = ''
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', id)
  }
}
function onCardDragOver(id: string, event: DragEvent) {
  if (!dragId.value || !canReorder.value) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dropTargetId.value = id === dragId.value ? '' : id
}
function onCardDrop(id: string, event: DragEvent) {
  const from = dragId.value
  dragId.value = ''
  dropTargetId.value = ''
  if (!from || from === id || !canReorder.value) return
  event.preventDefault()
  void props.studio.trackOrder.move(from, id)
}
function onCardDragEnd() {
  dragId.value = ''
  dropTargetId.value = ''
}
function dropSide(targetId: string): 'before' | 'after' | '' {
  if (!dragId.value || dropTargetId.value !== targetId) return ''
  const fromIndex = order.value.findIndex((row) => row.id === dragId.value)
  const toIndex = order.value.findIndex((row) => row.id === targetId)
  if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return ''
  return fromIndex > toIndex ? 'before' : 'after'
}
function handleJoinKeydown(card: (typeof cards.value)[number], event: KeyboardEvent) {
  if (!card.link) return
  const mod = event.ctrlKey || event.metaKey
  if (mod && !event.altKey && !event.shiftKey && !event.repeat) {
    if (
      event.code === 'KeyC' &&
      canCopyStudioTransition(card.link, props.mix.resolveTrackSourceDurationSeconds)
    ) {
      event.preventDefault()
      event.stopPropagation()
      const names = card.link.items
        .map(({ track }) => props.mix.resolveTrackTitle(track))
        .join(' → ')
      copyStudioTransition(card.link, props.mix.resolveTrackSourceDurationSeconds, names)
    } else if (
      event.code === 'KeyV' &&
      !disabled.value &&
      !card.locked &&
      card.next &&
      canPasteStudioTransition(card.link, props.mix.resolveTrackSourceDurationSeconds)
    ) {
      event.preventDefault()
      event.stopPropagation()
      const plan = planPasteStudioTransition(card.link, props.mix.resolveTrackSourceDurationSeconds)
      if (plan && (plan.changes.length || plan.fx)) {
        props.studio.selectStudioTransition(card.link, card.next.id)
        props.studio.applySavedCurves(plan.changes, plan.fx)
      }
    }
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    props.studio.auditionStudioTransition(card.link)
    return
  }
  if (event.key === 'l' || event.key === 'L') {
    if (props.lockBusy || props.studio.presetBusy.value || props.mix.outputRunning.value) return
    event.preventDefault()
    event.stopPropagation()
    void props.studio.toggleStudioPairLock(card.link)
    return
  }
  if ((event.key === 's' || event.key === 'S') && card.next) {
    event.preventDefault()
    event.stopPropagation()
    props.studio.selectStudioTransition(card.link, card.next.id)
    props.studio.selectStudioCategory('stems')
    return
  }
  if ((event.key === 'e' || event.key === 'E') && card.next) {
    event.preventDefault()
    event.stopPropagation()
    props.studio.selectStudioTransition(card.link, card.next.id)
    props.studio.selectStudioCategory('effects')
    return
  }
  if (
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight' ||
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']' ||
    event.key === 'Home' ||
    event.key === 'End'
  ) {
    const el = viewport.value
    if (!el) return
    const joins = [...el.querySelectorAll<HTMLButtonElement>('button.join-button')]
    const idx = joins.indexOf(event.currentTarget as HTMLButtonElement)
    const nextIdx =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? joins.length - 1
          : idx +
            (event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
              ? 1
              : -1)
    const nextBtn = joins[nextIdx]
    if (!nextBtn || nextIdx === idx) return
    event.preventDefault()
    event.stopPropagation()
    nextBtn.focus({ preventScroll: true })
  }
}
async function navigate(event: KeyboardEvent) {
  const button = (event.target as HTMLElement).closest<HTMLElement>('[data-cover-index]')
  if (!button) return
  const i = Number(button.dataset.coverIndex)
  if (event.shiftKey && event.key === 'Enter') {
    const song = order.value[i]
    if (song) {
      event.preventDefault()
      event.stopPropagation()
      playFromCard(song.id, song.start)
    }
    return
  }
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    const song = order.value[i]
    if (song) void cardMenu(event, song.id)
    return
  }
  if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault()
    event.stopPropagation()
    const target = i + (event.key === 'ArrowLeft' ? -1 : 1)
    if (canReorder.value && target >= 0 && target < order.value.length) {
      void props.studio.trackOrder.move(order.value[i].id, order.value[target].id)
    }
    return
  }
  if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    const song = order.value[i]
    if (song && event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      if (playingTrackIds.value.has(song.id)) props.mix.handleTransportStop()
      else playFromCard(song.id, song.start)
      return
    }
    if (song && (event.key === 't' || event.key === 'T')) {
      const card = cards.value.find((entry) => entry.song.id === song.id)
      if (card?.link && card.next) {
        event.preventDefault()
        event.stopPropagation()
        openTransition(card.link, card.next.id)
      }
      return
    }
    if (song && (event.key === 'g' || event.key === 'G')) {
      if (!song.item.track.fileMissing && !props.mix.outputRunning.value) {
        event.preventDefault()
        event.stopPropagation()
        props.mix.openBeatAlignDialog(song.id)
      }
      return
    }
    if (song && (event.key === 'r' || event.key === 'R')) {
      event.preventDefault()
      event.stopPropagation()
      void props.studio.replacement.start(song.id)
      return
    }
  }
  const next =
    event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '['
      ? i - 1
      : event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
        ? i + 1
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? order.value.length - 1
            : undefined
  if (next === undefined) return
  event.preventDefault()
  event.stopPropagation()
  if (next < 0 || next >= order.value.length) return
  reveal(next)
  await nextTick()
  viewport.value
    ?.querySelector<HTMLElement>('[data-cover-index="' + next + '"]')
    ?.focus({ preventScroll: true })
}
</script>
<template>
  <nav
    id="studio-cover-carousel"
    class="cover-carousel"
    :aria-label="t('mixtape.studio.carousel.name')"
    :style="{ '--slot': slotWidth + 'px', '--card': cardWidth + 'px' }"
  >
    <BubbleBoxTrigger
      :class="{ 'is-unneeded': extent <= width }"
      tag="button"
      wrapper-tag="span"
      class="page-arrow"
      type="button"
      :disabled="left < 1"
      :title="t('mixtape.studio.carousel.previous')"
      :aria-label="t('mixtape.studio.carousel.previous')"
      @click="page(-1)"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3-5 5 5 5" /></svg>
    </BubbleBoxTrigger>
    <div
      ref="viewport"
      class="cover-viewport"
      @scroll.passive="syncScroll"
      @wheel="wheel"
      @keydown="navigate"
    >
      <div class="cover-sequence" :style="{ width: extent + 'px' }">
        <div
          v-for="card in cards"
          :key="card.song.id"
          class="cover-slot"
          :class="{ 'deck-b': card.song.item.laneIndex === 1 }"
          :style="{ left: card.i * slotWidth + 'px' }"
        >
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="cover-card"
            :draggable="canReorder"
            :data-cover-index="card.i"
            :data-cover-item="card.song.id"
            :class="{
              'in-transition': active?.items.some(({ track }) => track.id === card.song.id),
              'is-playing': playingTrackIds.has(card.song.id),
              'is-dragging': dragId === card.song.id,
              'is-drop-before': dropSide(card.song.id) === 'before',
              'is-drop-after': dropSide(card.song.id) === 'after'
            }"
            :aria-pressed="!active && selectedId === card.song.id"
            :title="
              t('mixtape.studio.carousel.trackHint', {
                name: [
                  card.title,
                  card.song.item.track.artist,
                  mix.formatTrackBpm(card.song.item.track.originalBpm ?? card.song.item.track.bpm)
                    ? `${mix.formatTrackBpm(card.song.item.track.originalBpm ?? card.song.item.track.bpm)} BPM`
                    : '',
                  card.key,
                  card.energyLabel
                ]
                  .filter(Boolean)
                  .join(' · ')
              })
            "
            :aria-label="t('mixtape.studio.carousel.locate', { name: card.title })"
            @dragstart="onCardDragStart(card.song.id, $event)"
            @dragover="onCardDragOver(card.song.id, $event)"
            @dragleave="dropTargetId === card.song.id && (dropTargetId = '')"
            @drop="onCardDrop(card.song.id, $event)"
            @dragend="onCardDragEnd"
            @contextmenu="cardMenu($event, card.song.id)"
            @keydown.shift.f10="cardMenu($event, card.song.id)"
            @click="openTrack(card.song.id)"
            @dblclick="emit('details')"
          >
            <span class="cover-art">
              <img
                v-if="covers.getCoverUrl(card.path)"
                :src="covers.getCoverUrl(card.path) || undefined"
                alt=""
                decoding="async"
                draggable="false"
                @error="covers.onImgError(card.path)"
              />
              <span v-else class="record" aria-hidden="true"><i /></span>
              <span
                v-if="playingTrackIds.has(card.song.id)"
                class="cover-playing-dot"
                aria-hidden="true"
              />
              <span class="ordinal" aria-hidden="true">{{
                String(card.i + 1).padStart(2, '0')
              }}</span>
            </span>
            <strong>{{ card.title }}</strong>
            <span class="cover-byline">{{
              card.song.item.track.artist || mix.formatTrackBpm(card.song.item.track.bpm)
            }}</span>
          </BubbleBoxTrigger>
          <span
            v-if="!card.song.item.track.fileMissing"
            class="cover-pitch"
            :data-cover-pitch="card.song.id"
          >
            <MixtapeStudioKeyBadge
              editable
              :musical-key="card.key"
              :expanded="pitchId === card.song.id"
              :disabled="mix.outputRunning.value"
              @edit="emit('pitch', card.song.id, $event, 'cover')"
            />
          </span>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="cover-play-btn"
            data-cover-play
            :title="t('mixtape.studio.playFromTrackHint')"
            :aria-label="t('mixtape.studio.playFromTrackHint')"
            @click.stop="playFromCard(card.song.id, card.song.start)"
          >
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 2.2v7.6L9.8 6 3 2.2Z" /></svg>
          </BubbleBoxTrigger>
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            class="cover-actions"
            type="button"
            aria-haspopup="menu"
            :title="t('mixtape.studio.replacement.actions')"
            :aria-label="t('mixtape.studio.replacement.actions')"
            @click="cardMenu($event, card.song.id)"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="3" cy="8" r="1.4" />
              <circle cx="8" cy="8" r="1.4" />
              <circle cx="13" cy="8" r="1.4" />
            </svg>
          </BubbleBoxTrigger>
          <div
            v-if="card.next"
            class="connection"
            :class="{
              independent: card.independent,
              locked: card.locked,
              broken: !card.link && !card.sampleBridge,
              sounding: card.link && playingRow === card.link,
              current: card.link && (active === card.link || playingRow === card.link)
            }"
          >
            <template v-if="card.link">
              <BubbleBoxTrigger
                tag="button"
                wrapper-tag="span"
                type="button"
                class="join-button"
                :aria-pressed="active === card.link"
                :data-cover-link="card.next.id"
                :title="
                  [
                    card.independent ? t('mixtape.studio.syncOff') : '',
                    card.energyTransition,
                    t('mixtape.studio.carousel.editHint', { names: card.names })
                  ]
                    .filter(Boolean)
                    .join(' · ')
                "
                :aria-label="t('mixtape.studio.carousel.edit', { names: card.names })"
                @click="openTransition(card.link, card.next.id)"
                @dblclick="studio.auditionStudioTransition(card.link)"
                @keydown="handleJoinKeydown(card, $event)"
                @contextmenu.prevent.stop="openTransitionMenu(card.link, card.next.id, $event)"
              >
                <svg v-if="card.locked" viewBox="0 0 18 18" aria-hidden="true">
                  <rect x="4.5" y="8" width="9" height="7" rx="1.5" />
                  <path d="M6 8V6a3 3 0 0 1 6 0v2" />
                </svg>
                <svg v-else-if="card.independent" viewBox="0 0 18 18" aria-hidden="true">
                  <path d="M2 6h13l-3-3M16 12H3l3 3M4 17 14 1" />
                </svg>
                <svg v-else-if="card.swap" viewBox="0 0 18 18" aria-hidden="true">
                  <path d="M2 5h5v8h9M2 13h9V5h5" />
                </svg>
                <svg v-else viewBox="0 0 18 18" aria-hidden="true">
                  <path d="M2 5h2c4 0 6 8 10 8h2M2 13h2c4 0 6-8 10-8h2" />
                </svg>
              </BubbleBoxTrigger>
              <BubbleBoxTrigger
                v-if="card.harmony"
                tag="button"
                type="button"
                class="join-key"
                aria-haspopup="dialog"
                :aria-expanded="keyTarget?.id === card.harmony.id"
                :aria-pressed="!!card.harmony.mode"
                :aria-label="card.harmony.label"
                :title="card.harmony.label"
                :data-cover-key="card.next.id"
                :data-harmony="card.harmony.state"
                @click="editKeys($event, card.link)"
              >
                <svg viewBox="0 0 26 14" aria-hidden="true">
                  <path d="M8 10V2l4 1.5V5L8 3.5" />
                  <ellipse cx="5.5" cy="10.5" rx="2.5" ry="1.8" fill="currentColor" />
                  <path v-if="card.harmony.mode === 'swap'" d="M15 5h9l-3-3m3 7h-9l3 3" />
                  <path v-else-if="card.harmony.mode === 'manual'" d="M16 10V4m4 8V2m4 8V4" />
                  <path v-else-if="card.harmony.state === 'distant'" d="M20 3v5m0 3v.1" />
                  <path v-else-if="card.harmony.state === 'same'" d="M16 5h8m-8 4h8" />
                  <path v-else-if="card.harmony.state === 'compatible'" d="m15 7 3 3 6-6" />
                  <path v-else d="M16 7h7" />
                </svg>
              </BubbleBoxTrigger>
              <span class="join-caption"
                ><b>{{
                  card.swap
                    ? t('mixtape.studio.swapGrip', { lane: t('mixtape.mixParamVolume') })
                    : t(
                        'mixtape.studio.handoff.' +
                          (card.method?.style ?? (card.flat ? 'direct' : 'custom'))
                      )
                }}</b
                >{{ t('mixtape.transitionSize.bars', { n: card.bars })
                }}<em
                  v-if="card.bpmDiff !== null"
                  class="join-bpm"
                  :class="{ 'is-warn': card.bpmWarn }"
                  >{{
                    Math.abs(card.bpmDiff) < 0.05
                      ? '· ='
                      : `· ${card.bpmDiff > 0 ? '+' : ''}${card.bpmDiff}`
                  }}</em
                ></span
              >
              <BubbleBoxTrigger
                v-if="
                  (card.clash && !card.clash.resolved) ||
                  (card.bassClash && !card.bassClash.resolved)
                "
                tag="button"
                wrapper-tag="span"
                type="button"
                class="join-clash"
                :data-cover-clash="card.next.id"
                :disabled="studio.presetBusy.value || mix.outputRunning.value"
                :title="
                  card.clash && !card.clash.resolved
                    ? t('mixtape.studio.coverClashResolveHint', {
                        out: card.clash.outgoingLabel,
                        in: card.clash.incomingLabel,
                        sec: card.clash.totalSec.toFixed(1)
                      })
                    : t('mixtape.studio.coverBassClashResolveHint', {
                        sec: card.bassClash!.spanSec.toFixed(1)
                      })
                "
                @click.stop="
                  resolveCarouselClash(
                    card.link,
                    card.next.id,
                    card.clash && !card.clash.resolved ? 'vocal' : 'bassSwap'
                  )
                "
              >
                !
                {{
                  card.clash && !card.clash.resolved
                    ? card.clash.totalSec.toFixed(0)
                    : card.bassClash!.spanSec.toFixed(0)
                }}s
              </BubbleBoxTrigger>
            </template>
            <BubbleBoxTrigger
              v-else-if="card.uncoveredGapSec >= 0.15"
              tag="button"
              wrapper-tag="span"
              type="button"
              class="join-clash"
              :data-cover-close-gap="card.next.id"
              :disabled="studio.presetBusy.value || mix.outputRunning.value"
              :title="
                t('mixtape.studio.coverCloseGapHint', {
                  time: formatTransitionTime(card.uncoveredGapSec)
                })
              "
              @click.stop="studio.closeArrangementGaps()"
            >
              {{
                t('mixtape.studio.carousel.gap', {
                  time: formatTransitionTime(card.uncoveredGapSec)
                })
              }}
            </BubbleBoxTrigger>
            <BubbleBoxTrigger
              v-else-if="card.sampleBridge"
              tag="button"
              wrapper-tag="span"
              type="button"
              class="join-bridge"
              :data-cover-sample-bridge="card.next.id"
              :title="t('mixtape.studio.sampleBridgeHint')"
              @click.stop="playFromCard(card.song.id, card.song.end)"
            >
              {{ t('mixtape.studio.sampleBridgeBadge') }}
            </BubbleBoxTrigger>
            <span v-else class="join-caption">{{ t('mixtape.studio.carousel.noOverlap') }}</span>
          </div>
        </div>
      </div>
    </div>
    <BubbleBoxTrigger
      :class="{ 'is-unneeded': extent <= width }"
      tag="button"
      wrapper-tag="span"
      class="page-arrow"
      type="button"
      :disabled="left + width >= extent - 1"
      :title="t('mixtape.studio.carousel.next')"
      :aria-label="t('mixtape.studio.carousel.next')"
      @click="page(1)"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
    </BubbleBoxTrigger>
  </nav>
  <MixtapeTransitionKey
    v-if="keyTarget && active && keyTarget.id === pairId(active) && effects?.keyControl"
    :key="keyTarget.id"
    :external-anchor="keyTarget.anchor"
    :row="active"
    :control="effects.keyControl"
    :source-duration-of="mix.resolveTrackSourceDurationSeconds"
    :locked="effects.locked"
    :busy="effects.busy || lockBusy || studio.presetBusy.value || mix.outputRunning.value"
    @close="keyTarget = undefined"
  />
  <MixtapeHandoffStrip
    v-if="active?.items.length === 2"
    v-model:custom="custom"
    :method="selectedHandoff?.method"
    :swap="studio.handoff.value?.volumeSwap"
    :beats="studio.handoff.value?.beats ?? 0"
    :direct="!!selectedHandoff?.flat"
    :names="studio.studioTransitionNames.value"
    :disabled="disabled"
    :playing="studio.auditionPlaying.value && !studio.reviewing.value"
    :can-previous="!!studio.previousStudioTransition.value"
    :can-next="!!studio.nextStudioTransition.value"
    @navigate="studio.navigateTransition($event < 0 ? 'previous' : 'next')"
    @switch-volume="switchVolume"
    @details="emit('details')"
    @apply="studio.applyQuickStyle"
    @listen="studio.auditionStudioTransition(active)"
  >
    <MixtapeTransitionAdvisorBar
      v-if="activeAdvisorReport"
      class="cover-advisor-bar"
      :prescriptions="activeAdvisorReport.prescriptions"
      :primary-reason="activeAdvisorReport.primaryReason"
      :bpm-gap-pct="activeAdvisorReport.bpmGapPct"
      :tone="activeAdvisorReport.tone"
      :active-preset="lastCarouselPreset"
      :unsynced="!!active && studio.tempo.independent(active)"
      :can-unsync="!!studio.tempo.model.value?.pair"
      :disabled="disabled"
      @apply="applyCarouselAdvisor"
      @genre-bridge="applyCarouselGenreBridge"
    />
    <MixtapeCoverAutomation
      :key="pairId(active)"
      :editor="editor"
      :studio="studio"
      :disabled="disabled"
      :stem="mix.mixtapeMixMode.value === 'stem'"
    />
  </MixtapeHandoffStrip>
</template>
<style scoped lang="scss" src="./MixtapeCoverCarousel.scss"></style>
