<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { neutralChannel, trackChannelRanges, type TrackChannel } from '@shared/mixtapeStudioMaster'
import type { useMixtape } from '../../composables/useMixtape'
import { studioMaster } from '../../composables/mixtape/mixtapeStudioMasterState'
import {
  channelPeaks,
  previewStudioChannel
} from '../../composables/mixtape/mixtapeStudioMasterAudio'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  selectedTrackId?: string
  disabled: boolean
  onlyModified?: boolean
}>()
const emit = defineEmits<{
  locate: [id: string]
  save: [id: string, channel: TrackChannel]
  applyAll: [channel: TrackChannel]
}>()
const { t } = useI18n()
const list = ref<HTMLElement>()
const songs = computed(() =>
  props.mix.laneTracks.value
    .flat()
    .sort((a, b) => a.startSec - b.startSec)
    .map(({ track, startSec, laneIndex }) => ({
      id: track.id,
      title: props.mix.resolveTrackTitle(track),
      order: track.mixOrder,
      laneIndex,
      bpm: props.mix.formatTrackBpm(track.originalBpm ?? track.bpm),
      key: props.mix.formatArrangementKey(track),
      energyPct:
        typeof track.energyScore === 'number' && Number.isFinite(track.energyScore)
          ? Math.round(track.energyScore * 100)
          : null,
      startSec,
      endSec: startSec + props.mix.resolveTrackDurationSeconds(track)
    }))
)
const visibleSongs = computed(() =>
  props.onlyModified ? songs.value.filter((song) => isModified(song.id)) : songs.value
)
const playing = computed(() =>
  songs.value
    .filter(
      (row) =>
        row.startSec <= props.mix.playheadSec.value && props.mix.playheadSec.value < row.endSec
    )
    .map((row) => row.id)
)
function revealActive() {
  const target =
    list.value?.querySelector<HTMLElement>('.active') ??
    list.value?.querySelector<HTMLElement>('.is-selected')
  if (!target || !list.value || list.value.matches(':focus-within, :hover')) return
  const first = target.offsetLeft,
    end = first + target.offsetWidth * Math.max(1, playing.value.length)
  if (first < list.value.scrollLeft || end > list.value.scrollLeft + list.value.clientWidth)
    list.value.scrollLeft = first
}
onMounted(revealActive)
watch(() => [playing.value.join('/'), props.selectedTrackId], revealActive, { flush: 'post' })
function scroll(event: WheelEvent) {
  const el = list.value
  if (!el || event.ctrlKey || event.metaKey || event.deltaX || el.scrollWidth <= el.clientWidth)
    return
  const before = el.scrollLeft
  el.scrollLeft += event.deltaY
  if (before !== el.scrollLeft) event.preventDefault()
}
type Param = keyof TrackChannel
const keys = Object.keys(trackChannelRanges) as Param[]
const draft = ref<{ id: string; channel: TrackChannel }>()
const read = (id: string) => studioMaster.value?.tracks?.[id] ?? neutralChannel
const current = (id: string) => (draft.value?.id === id ? draft.value.channel : read(id))
function cancel() {
  if (draft.value) previewStudioChannel(draft.value.id, read(draft.value.id))
  draft.value = undefined
}
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) cancel()
  }
)
onBeforeUnmount(cancel)
function preview(id: string, key: Param, event: Event) {
  if (props.disabled) return
  const channel = { ...read(id), [key]: (event.target as HTMLInputElement).valueAsNumber }
  draft.value = { id, channel }
  previewStudioChannel(id, channel)
}
function save(id: string, key: Param, reset = false) {
  if (props.disabled) return
  const channel = { ...current(id) }
  draft.value = undefined
  if (reset) channel[key] = 0
  if (channel[key] === read(id)[key]) return
  previewStudioChannel(id, channel)
  emit('save', id, channel)
}
function wheelChannel(id: string, key: Param, event: WheelEvent) {
  if (props.disabled) return
  const dir = event.deltaY < 0 ? 1 : event.deltaY > 0 ? -1 : 0
  if (!dir) return
  const { min, max, step } = trackChannelRanges[key]
  const channel = { ...current(id) }
  const delta = dir * step * (event.shiftKey ? 1 : 2)
  const next = Math.min(max, Math.max(min, Number((channel[key] + delta).toFixed(4))))
  if (next === channel[key]) return
  channel[key] = next
  draft.value = undefined
  previewStudioChannel(id, channel)
  emit('save', id, channel)
}
function text(id: string, key: Param) {
  const n = current(id)[key]
  if (key === 'gain') return (n > 0 ? '+' : '') + n.toFixed(1) + ' dB'
  if (key === 'compression') return n + '%'
  return n === 0 ? 'C' : (n > 0 ? 'R ' : 'L ') + Math.abs(n)
}
const clippedIds = ref<Set<string>>(new Set())
const peakHoldById = ref<Map<string, number>>(new Map())

function observePeak(id: string) {
  const peak = channelPeaks.get(id) ?? 0
  if (peak > 1 && !clippedIds.value.has(id)) {
    const next = new Set(clippedIds.value)
    next.add(id)
    clippedIds.value = next
  }
  const prevHold = peakHoldById.value.get(id) ?? 0
  if (peak > prevHold) {
    const nextHold = new Map(peakHoldById.value)
    nextHold.set(id, peak)
    peakHoldById.value = nextHold
  }
  return peak
}
function isClipped(id: string) {
  return (channelPeaks.get(id) ?? 0) > 1 || clippedIds.value.has(id)
}
function resetPeakHold(id?: string) {
  if (!id) {
    clippedIds.value = new Set()
    peakHoldById.value = new Map()
    return
  }
  if (clippedIds.value.has(id)) {
    const next = new Set(clippedIds.value)
    next.delete(id)
    clippedIds.value = next
  }
  if (peakHoldById.value.has(id)) {
    const nextHold = new Map(peakHoldById.value)
    nextHold.delete(id)
    peakHoldById.value = nextHold
  }
}
watch(
  () => props.mix.mixtapePlaylistId.value,
  () => resetPeakHold()
)
const hasClipped = computed(() => clippedIds.value.size > 0)
const hasPeakHold = computed(() => peakHoldById.value.size > 0 || clippedIds.value.size > 0)
defineExpose({
  hasClipped,
  hasPeakHold,
  resetPeakHold
})
function meter(id: string) {
  const peak = observePeak(id)
  return Math.min(100, Math.max(0, 100 + 40 * Math.log10(peak))) + '%'
}
function peakHoldPercent(id: string) {
  const hold = peakHoldById.value.get(id) ?? 0
  if (hold <= 0.0001) return null
  return Math.min(100, Math.max(0, 100 + 40 * Math.log10(hold))) + '%'
}
function peakText(id: string) {
  const peak = channelPeaks.get(id) ?? 0
  if (isClipped(id)) return 'CLIP'
  const shown = Math.max(peak, peakHoldById.value.get(id) ?? 0)
  if (shown <= 0.0001) return '−∞'
  const db = 20 * Math.log10(shown)
  return `${db.toFixed(1)} dB`
}
function isModified(id: string) {
  const ch = current(id)
  return ch.gain !== 0 || ch.compression !== 0 || ch.balance !== 0
}
function resetChannel(id: string) {
  if (props.disabled || !isModified(id)) return
  draft.value = undefined
  previewStudioChannel(id, neutralChannel)
  emit('save', id, { ...neutralChannel })
}
function isAudible(song: { id: string; laneIndex: number }) {
  const m = props.mix.laneMonitor
  if (m.trackSolo.value) return m.trackSolo.value.id === song.id
  if (m.mutedTracks.value.has(song.id)) return false
  return m.isLaneAudible(song.laneIndex)
}
function toggleSolo(trackId: string) {
  const active = props.mix.laneMonitor.trackSolo.value?.id === trackId
  props.mix.laneMonitor.selectTrack(active ? null : trackId)
}
function toggleMute(trackId: string) {
  props.mix.laneMonitor.toggleTrackMute(trackId)
}
function applyChannelToAll(id: string) {
  if (props.disabled || !isModified(id) || songs.value.length < 2) return
  emit('applyAll', { ...current(id) })
}
function playFromChannel(song: { id: string; startSec: number }) {
  emit('locate', song.id)
  props.mix.transitionAudio.seek(song.startSec)
  if (!props.mix.transportPlaying.value) void props.mix.handleTransportToggle()
}
function onFaderKeydown(id: string, key: Param, event: KeyboardEvent) {
  if (props.disabled || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Home' || (!event.shiftKey && event.key === '0')) {
    event.preventDefault()
    save(id, key, true)
  }
}
function handleStripTitleKeydown(song: { id: string; startSec: number }, event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'c' || event.key === 'C') {
    event.preventDefault()
    event.stopPropagation()
    resetPeakHold(event.shiftKey ? undefined : song.id)
    return
  }
  if (event.shiftKey) return
  if (event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    playFromChannel(song)
  } else if (event.key === 's' || event.key === 'S') {
    event.preventDefault()
    event.stopPropagation()
    toggleSolo(song.id)
  } else if (event.key === 'm' || event.key === 'M') {
    event.preventDefault()
    event.stopPropagation()
    toggleMute(song.id)
  } else if (event.key === 'r' || event.key === 'R') {
    event.preventDefault()
    event.stopPropagation()
    resetChannel(song.id)
  } else if (
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight' ||
    event.key === '[' ||
    event.key === ']' ||
    event.key === 'Home' ||
    event.key === 'End'
  ) {
    const root = list.value
    if (!root) return
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('button.strip-title')]
    const idx = buttons.indexOf(event.currentTarget as HTMLButtonElement)
    if (idx < 0) return
    const forward = event.key === 'ArrowRight' || event.key === ']'
    const targetIdx =
      event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : idx + (forward ? 1 : -1)
    const nextBtn = buttons[targetIdx]
    if (!nextBtn) return
    event.preventDefault()
    event.stopPropagation()
    nextBtn.focus({ preventScroll: true })
    nextBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
}
</script>
<template>
  <div ref="list" class="track-mixer" @wheel="scroll">
    <section
      v-for="song in visibleSongs"
      :key="song.id"
      :data-channel="song.id"
      :aria-label="song.title"
      :class="{
        active: playing.includes(song.id),
        'is-selected': selectedTrackId === song.id,
        second: song.laneIndex === 1,
        'is-dimmed': !isAudible(song)
      }"
    >
      <div class="strip-head">
        <BubbleBoxTrigger
          tag="button"
          type="button"
          class="strip-title"
          :title="`${song.title} · ${t('mixtape.studio.channelPlayHint')}`"
          @click="emit('locate', song.id)"
          @dblclick="playFromChannel(song)"
          @keydown="handleStripTitleKeydown(song, $event)"
        >
          <b>{{ song.order }}</b
          ><span>{{ song.title }}</span>
        </BubbleBoxTrigger>
        <div class="strip-actions">
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="strip-chip"
            :aria-pressed="mix.laneMonitor.trackSolo.value?.id === song.id"
            :title="t('mixtape.studio.soloTrack')"
            :aria-label="t('mixtape.studio.soloTrack')"
            @click="toggleSolo(song.id)"
            >S</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="strip-chip is-mute"
            :aria-pressed="mix.laneMonitor.mutedTracks.value.has(song.id)"
            :title="t('mixtape.studio.muteSong')"
            :aria-label="t('mixtape.studio.muteSong')"
            @click="toggleMute(song.id)"
            >M</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            v-if="songs.length > 1"
            tag="button"
            wrapper-tag="span"
            type="button"
            class="strip-chip"
            data-channel-apply-all
            :disabled="disabled || !isModified(song.id)"
            :title="t('mixtape.studio.channelApplyAll')"
            :aria-label="t('mixtape.studio.channelApplyAll')"
            @click="applyChannelToAll(song.id)"
            >⇄</BubbleBoxTrigger
          >
          <BubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="strip-chip"
            data-channel-reset
            :disabled="disabled || !isModified(song.id)"
            :title="t('mixtape.studio.channelReset')"
            :aria-label="t('mixtape.studio.channelReset')"
            @click="resetChannel(song.id)"
            >↺</BubbleBoxTrigger
          >
        </div>
      </div>
      <div v-if="song.bpm || song.key || song.energyPct !== null" class="strip-meta">
        <span v-if="song.bpm">{{ song.bpm }} BPM</span>
        <span v-if="song.key">{{ song.key }}</span>
        <BubbleBoxTrigger
          v-if="song.energyPct !== null"
          tag="span"
          :title="`${t('mixtape.studio.setJourneyEnergy')} ${song.energyPct}%`"
          >E{{ song.energyPct }}%</BubbleBoxTrigger
        >
      </div>
      <div class="level-row">
        <div class="level">
          <i :class="{ hot: isClipped(song.id) }" :style="{ width: meter(song.id) }"></i>
          <b
            v-if="peakHoldPercent(song.id)"
            class="level-hold"
            :class="{ hot: isClipped(song.id) }"
            :style="{ left: peakHoldPercent(song.id)! }"
            aria-hidden="true"
          />
        </div>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="level-db"
          :class="{ hot: isClipped(song.id) }"
          :title="t('mixtape.studio.channelPeakResetHint')"
          @click="resetPeakHold(song.id)"
          @dblclick.stop="resetPeakHold()"
          >{{ peakText(song.id) }}</BubbleBoxTrigger
        >
      </div>
      <label v-for="key in keys" :key="key">
        {{ t('mixtape.studio.channel_' + key) }}
        <input
          type="range"
          :data-fader="key"
          v-bind="trackChannelRanges[key]"
          :value="current(song.id)[key]"
          :disabled="disabled"
          :aria-valuetext="text(song.id, key)"
          @input="preview(song.id, key, $event)"
          @change="save(song.id, key)"
          @pointercancel="cancel"
          @dblclick="save(song.id, key, true)"
          @wheel.prevent.stop="wheelChannel(song.id, key, $event)"
          @keydown="onFaderKeydown(song.id, key, $event)"
        />
        <output
          :class="{ 'is-modified': current(song.id)[key] !== 0 }"
          @dblclick="save(song.id, key, true)"
          @wheel.prevent.stop="wheelChannel(song.id, key, $event)"
          >{{ text(song.id, key) }}</output
        >
      </label>
    </section>
  </div>
</template>
<style scoped>
.track-mixer {
  position: relative;
  display: flex;
  min-width: 0;
  overflow-x: auto;
  padding: 3px 8px 6px;
  scrollbar-width: thin;
}
section {
  --accent: var(--studio-transition);
  flex: 1 0 208px;
  max-width: 320px;
  box-sizing: border-box;
  border-right: 1px solid var(--border);
  border-top: 2px solid transparent;
  padding: 3px 12px 6px;
  transition: opacity 0.12s ease;
}
section.is-dimmed {
  opacity: 0.56;
}
section.second {
  --accent: var(--studio-sample);
}
section.active {
  border-top-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 7%, transparent);
}
section.is-selected {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent);
}
.strip-head {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.strip-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 0;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--text-weak);
}
.strip-title {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  height: 22px;
  background: none;
  border: none;
  font: inherit;
  color: var(--text);
  cursor: pointer;
  padding: 0;
}
.strip-title:hover {
  color: var(--accent);
}
.strip-title span {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-weight: 600;
}
.strip-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.strip-chip {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 2px;
  background: var(--bg);
  color: var(--text-weak);
  font: 10px var(--font-mono, monospace);
  font-weight: 600;
  cursor: pointer;
}
.strip-chip:enabled:hover {
  color: var(--text);
  background: var(--hover);
}
.strip-chip[aria-pressed='true'] {
  color: var(--text);
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 24%, var(--bg));
}
.strip-chip.is-mute[aria-pressed='true'] {
  border-color: var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 30%, var(--bg));
}
.strip-chip:disabled {
  opacity: 0.35;
  cursor: default;
}
b {
  color: var(--accent);
  font-variant-numeric: tabular-nums;
}
.level-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 2px 0 6px;
}
.level {
  position: relative;
  flex: 1;
  height: 4px;
  background: var(--border);
  overflow: hidden;
}
.level-hold {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  transform: translateX(-1px);
  background: var(--text-secondary);
  pointer-events: none;
}
.level-hold.hot {
  background: var(--mixtape-error-soft);
}
.level-db {
  flex: none;
  min-width: 44px;
  padding: 0 2px;
  border: 0;
  border-radius: 2px;
  background: transparent;
  text-align: right;
  font: 10px var(--font-mono, monospace);
  color: var(--text-weak);
  cursor: pointer;
}
.level-db:hover {
  background: var(--hover);
  color: var(--text);
}
.level-db.hot {
  color: var(--mixtape-error-soft);
  font-weight: 700;
}
.level i {
  display: block;
  background: var(--accent);
  height: 100%;
}
.level i.hot {
  background: var(--mixtape-error-soft);
}
label {
  display: grid;
  align-items: center;
  grid-template-columns: 48px 1fr 52px;
  gap: 5px;
  min-height: 24px;
}
input {
  accent-color: var(--accent);
  min-width: 0;
  width: 100%;
  height: 14px;
  cursor: pointer;
  margin: 0;
}
output {
  font: 10px var(--font-mono, monospace);
  color: var(--text-weak);
  text-align: right;
  cursor: pointer;
}
output.is-modified {
  color: var(--text);
  font-weight: 600;
}
:focus-visible {
  outline: 1px solid var(--accent);
}
@container master (max-height: 164px) {
  .track-mixer {
    padding-block: 0;
  }
  section {
    padding-block: 0;
  }
  .strip-title {
    height: 21px;
  }
  .level-row {
    margin: 0 0 2px;
  }
  label {
    min-height: 18px;
  }
}
</style>
