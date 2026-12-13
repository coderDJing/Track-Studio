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
import { harmonyMove, keyRelation } from '@shared/mixtapeHarmony'
import { pairKeys } from '@shared/mixtapeKeyChange'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'
import MixtapeTransitionKey from './MixtapeTransitionKey.vue'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import {
  indexTrackEntrances,
  type TransitionDirectoryRow
} from '../../composables/mixtape/transitionDirectory'
import { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import { useCoverThumbnails } from '../../pages/modules/songsArea/SongListRows/useCoverThumbnails'
import { openStudioTransitionContextMenu } from '../../composables/mixtape/useStudioTransitionContextMenu'
import { useRuntimeStore } from '../../stores/runtime'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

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
function pairId(row: TransitionDirectoryRow) {
  return JSON.stringify(row.items.map(({ track }) => track.id))
}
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
function describeKeys(row: TransitionDirectoryRow) {
  const [a, b] = row.items.map((item) => item.track)
  const { first, second } = pairKeys(a, b)
  const mode = a.studioKeyChanges?.[b.id]?.mode
  const rules = props.studio.trackOrder.harmony.value
  const match = keyRelation(first, second, rules)
  const state = mode ?? match ?? 'unknown'
  const description = mode
    ? t(mode === 'swap' ? 'mixtape.studio.keySwap' : 'mixtape.studio.keyManual')
    : match
      ? t('mixtape.studio.move_' + harmonyMove(first, second, rules))
      : t('mixtape.studio.keyMissing')
  const label = [
    t('mixtape.studio.keyControl'),
    [a, b].map((track) => props.mix.formatArrangementKey(track) || '—').join(' → '),
    description
  ].join(' · ')
  return { id: pairId(row), state, label, mode }
}
const cards = computed(() => {
  const start = Math.max(0, first.value - 1)
  return order.value.slice(start, last.value + 1).map((song, offset) => {
    const i = start + offset,
      next = order.value[i + 1]
    const entry = next && entrances.value.get(next.id)
    const link = entry?.items.some(({ track }) => track.id === song.id) ? entry : undefined
    const title = props.mix.resolveTrackTitle(song.item.track)
    const handoff = link && studioHandoffStyle(link, props.mix.resolveTrackSourceDurationSeconds)
    const flat = handoff?.untouched()
    let bars = 0
    if (link) {
      const clock = transitionMusicalClock(
        link.items[0],
        props.mix.resolveTrackSourceDurationSeconds
      )
      bars = Number(((clock.beatAt(link.end) - clock.beatAt(link.start)) / 4).toFixed(2))
    }
    const firstBpm = Number(song.item.track.originalBpm ?? song.item.track.bpm)
    const nextBpm = next ? Number(next.item.track.originalBpm ?? next.item.track.bpm) : NaN
    const bpmDiff =
      Number.isFinite(firstBpm) && firstBpm > 0 && Number.isFinite(nextBpm) && nextBpm > 0
        ? Number((nextBpm - firstBpm).toFixed(1))
        : null
    const bpmWarn = bpmDiff !== null && Math.abs(bpmDiff) / firstBpm > 0.08
    return {
      song,
      i,
      next,
      link,
      method: flat ? null : handoff?.identify(),
      swap: handoff?.volumeSwap,
      flat,
      bars,
      bpmDiff,
      bpmWarn,
      title,
      path: songs.value[i].filePath,
      key: props.mix.formatArrangementKey(song.item.track),
      harmony: link?.items.length === 2 ? describeKeys(link) : undefined,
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
  if (action === 'mixtape.studio.carousel.jumpTrack') {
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
async function navigate(event: KeyboardEvent) {
  const button = (event.target as HTMLElement).closest<HTMLElement>('[data-cover-index]')
  if (!button) return
  const i = Number(button.dataset.coverIndex)
  if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault()
    event.stopPropagation()
    const target = i + (event.key === 'ArrowLeft' ? -1 : 1)
    if (canReorder.value && target >= 0 && target < order.value.length) {
      void props.studio.trackOrder.move(order.value[i].id, order.value[target].id)
    }
    return
  }
  const next =
    event.key === 'ArrowLeft'
      ? i - 1
      : event.key === 'ArrowRight'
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
                name: [card.title, card.song.item.track.artist].filter(Boolean).join(' · ')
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
              <span
                v-if="playingTrackIds.has(card.song.id)"
                class="cover-playing-dot"
                aria-hidden="true"
              />
              <span v-else class="record" aria-hidden="true"><i /></span>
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
              broken: !card.link,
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
                  (card.independent ? t('mixtape.studio.syncOff') + ' · ' : '') +
                  t('mixtape.studio.carousel.editHint', { names: card.names })
                "
                :aria-label="t('mixtape.studio.carousel.edit', { names: card.names })"
                @click="openTransition(card.link, card.next.id)"
                @dblclick="studio.auditionStudioTransition(card.link)"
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
            </template>
            <span v-else class="join-caption">{{
              card.next.start > card.song.end + 0.001
                ? t('mixtape.studio.carousel.gap', {
                    time: formatTransitionTime(card.next.start - card.song.end)
                  })
                : t('mixtape.studio.carousel.noOverlap')
            }}</span>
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
    @switch-volume="switchVolume"
    @details="emit('details')"
    @apply="studio.applyQuickStyle"
    @listen="studio.auditionStudioTransition(active)"
  >
    <MixtapeCoverAutomation
      :key="pairId(active)"
      :editor="editor"
      :studio="studio"
      :disabled="disabled"
      :stem="mix.mixtapeMixMode.value === 'stem'"
    />
  </MixtapeHandoffStrip>
</template>
<style scoped lang="scss">
.cover-carousel {
  --art: min(calc(var(--card) - 4px), clamp(48px, 11vh, 128px));
  flex: none;
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr) 22px;
  align-items: center;
  gap: 5px;
  margin: 4px 8px 0;
  padding: 0 6px;
  min-width: 0;
  border-block-end: 1px solid var(--border);
  background: var(--bg-elev);
}
.cover-viewport {
  min-width: 0;
  flex: 1;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--border) transparent;
}
.cover-sequence {
  position: relative;
  margin-inline: auto;
  height: calc(var(--art) + 46px);
}
.cover-slot {
  --deck: var(--studio-deck-a);
  position: absolute;
  top: 6px;
  width: var(--card);
}
.cover-pitch {
  position: absolute;
  top: calc(var(--art) - 17px);
  right: max(0px, calc((var(--card) - var(--art)) / 2 - 4px));
  display: flex;
  border-radius: 3px;
  box-shadow: 0 0 0 1px var(--bg-elev);
}
.cover-actions {
  position: absolute;
  top: 3px;
  right: calc((var(--card) - var(--art)) / 2 + 3px);
  width: 22px;
  height: 18px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text);
  opacity: 0;
  cursor: pointer;
}
.cover-play-btn {
  position: absolute;
  top: 3px;
  left: calc((var(--card) - var(--art)) / 2 + 3px);
  width: 22px;
  height: 18px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--accent);
  opacity: 0;
  cursor: pointer;
}
.cover-play-btn svg {
  width: 10px;
  height: 10px;
  fill: currentColor;
}
.cover-slot:hover .cover-play-btn,
.cover-slot:focus-within .cover-play-btn,
.cover-card.is-playing ~ .cover-play-btn {
  opacity: 0.94;
}
.cover-card.is-playing .cover-art {
  box-shadow: 0 0 0 2px var(--accent);
}
.cover-playing-dot {
  position: absolute;
  bottom: 4px;
  left: 4px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 2px var(--bg-elev);
}
.cover-actions svg {
  width: 14px;
  fill: currentColor;
}
.cover-slot:hover .cover-actions,
.cover-slot:focus-within .cover-actions {
  opacity: 1;
}
.cover-slot.deck-b {
  --deck: var(--studio-deck-b);
}
.cover-card {
  display: flex;
  width: var(--card);
  padding: 0 2px;
  align-items: center;
  flex-direction: column;
  border: 0;
  font: inherit;
  color: var(--text);
  background: transparent;
  cursor: pointer;
}
.cover-art {
  display: grid;
  place-items: center;
  position: relative;
  width: var(--art);
  aspect-ratio: 1;
  overflow: hidden;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: color-mix(in srgb, var(--deck) 14%, var(--bg));
}
.cover-art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.record {
  width: 78%;
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: repeating-radial-gradient(
    circle,
    var(--bg-elev) 0 3px,
    color-mix(in srgb, var(--deck) 35%, var(--bg)) 3.5px 4px
  );
  border: 1px solid var(--border);
}
.record i {
  width: 30%;
  aspect-ratio: 1;
  border-radius: 50%;
  background: radial-gradient(circle, var(--bg) 0 10%, var(--deck) 13%);
}
.ordinal {
  position: absolute;
  bottom: 0;
  left: 0;
  padding: 1px 4px;
  background: var(--bg-elev);
  border-top-right-radius: 2px;
  color: var(--text-secondary);
  font: 600 9px/13px var(--font-mono, monospace);
}
.cover-card:is(:hover, [aria-pressed='true'], .in-transition) .cover-art {
  border-color: var(--deck);
  box-shadow: 0 0 0 1px var(--deck);
}
.cover-card[aria-pressed='true'] .ordinal,
.cover-card.in-transition .ordinal {
  background: var(--deck);
  color: var(--bg);
}
.cover-card strong,
.cover-byline {
  max-width: 100%;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow: hidden;
}
.cover-card strong {
  font-size: 11px;
  line-height: 15px;
  margin-top: 3px;
}
.cover-byline {
  color: var(--text-secondary);
  font-size: 10px;
  line-height: 13px;
}
.connection {
  position: absolute;
  left: calc((var(--card) + var(--art)) / 2);
  top: calc(var(--art) / 2);
  transform: translateY(-50%);
  width: calc(var(--slot) - var(--art));
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
}
.join-key {
  position: absolute;
  bottom: calc(100% + 2px);
  left: 50%;
  transform: translateX(-50%);
  display: grid;
  place-items: center;
  width: 32px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.join-key svg {
  width: 26px;
  height: 14px;
}
.join-key:is([data-harmony='same'], [data-harmony='compatible']) {
  color: var(--studio-sample);
}
.join-key[data-harmony='distant'] {
  color: var(--studio-deck-b);
}
.join-key[aria-pressed='true'] {
  background: color-mix(in srgb, var(--studio-transition) 18%, var(--bg));
  color: var(--studio-transition);
}
.join-key:is(:hover, [aria-expanded='true']) {
  background: var(--bg-hover);
  color: var(--text);
}
.connection::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  border-top: 1px solid var(--border);
}
.connection.broken::before {
  border-top-style: dashed;
}
.join-caption b {
  display: block;
  font-weight: 600;
  color: var(--text);
  max-width: calc(var(--slot) - var(--art));
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: center;
}
.connection.independent {
  --studio-transition: var(--danger-text);
}
.connection.locked {
  --studio-transition: var(--studio-sample);
}
.connection:is(.independent, .locked) .join-button {
  border-color: var(--studio-transition);
  color: var(--studio-transition);
}
.connection:is(.independent, .locked, .current)::before {
  border-color: var(--studio-transition);
}
.join-button,
.page-arrow {
  display: grid;
  place-items: center;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text-secondary);
  padding: 0;
  cursor: pointer;
}
.join-button {
  position: relative;
  height: 24px;
  width: 28px;
  border-radius: 12px;
}
.sounding .join-button::after {
  content: '';
  position: absolute;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  right: -2px;
  top: -2px;
  background: var(--studio-transition);
  border: 1px solid var(--bg);
}
.sounding .join-button {
  position: relative;
  border-color: var(--studio-transition);
  color: var(--studio-transition);
}
.join-button:hover,
.join-button[aria-pressed='true'] {
  color: var(--studio-transition);
  border-color: currentColor;
}
.join-caption {
  position: absolute;
  top: 100%;
  font-size: 10px;
  line-height: 14px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.page-arrow {
  width: 22px;
  height: 28px;
  border: 0;
  background: transparent;
}
.page-arrow.is-unneeded {
  visibility: hidden;
}
@media (max-height: 620px) {
  .cover-carousel {
    --art: clamp(44px, 8vh, 50px);
  }
  .cover-sequence {
    height: calc(var(--art) + 29px);
  }
  .cover-slot {
    top: 4px;
  }
  .cover-byline {
    display: none;
  }
  .connection {
    top: calc(var(--art) / 2 + 5px);
  }
  .join-caption {
    line-height: 12px;
  }
}
.page-arrow:hover:enabled {
  color: var(--text);
  background: var(--bg-hover);
}
.page-arrow:disabled {
  opacity: 0.35;
  cursor: default;
}
svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.cover-card.is-dragging {
  opacity: 0.42;
}
.cover-card.is-drop-before {
  box-shadow: inset 3px 0 0 var(--accent);
}
.cover-card.is-drop-after {
  box-shadow: inset -3px 0 0 var(--accent);
}
.join-bpm {
  font-style: normal;
  margin-inline-start: 3px;
  color: var(--text-weak);
}
.join-bpm.is-warn {
  color: var(--studio-amber);
  font-weight: 600;
}
button:focus-visible {
  outline: 1px solid var(--focus-border, var(--studio-transition));
  outline-offset: 1px;
}
</style>
