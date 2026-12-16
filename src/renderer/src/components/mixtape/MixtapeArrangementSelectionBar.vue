<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatPlayerTime } from '@shared/playerTime'
import type { ArrangementChanges } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '@renderer/composables/useMixtape'
import type { useMixtapeTrackPitch } from '@renderer/composables/mixtape/useMixtapeTrackPitch'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'
import {
  deleteStudioSamples,
  nudgeArrangementSelection
} from '@renderer/composables/mixtape/arrangementGestures'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  selection: ReadonlySet<string>
  trackPitch?: ReturnType<typeof useMixtapeTrackPitch>
  batchMasterTempo?: (ids: string[], enabled: boolean) => Promise<void>
  busy?: boolean
  commit: (change: ArrangementChanges) => Promise<boolean>
}>()

const emit = defineEmits<{ clear: []; selectAll: [] }>()

const { t } = useI18n()
const { formatChord } = useMixtapeShortcutLabels()

const selectedTrackIds = computed(() =>
  [...props.selection].filter((id) => !id.startsWith('sample:'))
)
const selectedSampleIds = computed(() =>
  [...props.selection].filter((id) => id.startsWith('sample:')).map((id) => id.slice(7))
)
const selectionBounds = computed<{ minStart: number; maxEnd: number } | null>(() => {
  let minStart = Infinity
  let maxEnd = -Infinity
  for (const id of selectedTrackIds.value) {
    const track = props.mix.tracks.value.find((item) => item.id === id)
    if (!track) continue
    const start = Number(track.startSec) || 0
    const dur = Math.max(0, Number(props.mix.resolveTrackDurationSeconds(track)) || 0)
    if (dur <= 0) continue
    if (start < minStart) minStart = start
    if (start + dur > maxEnd) maxEnd = start + dur
  }
  if (selectedSampleIds.value.length > 0) {
    const sampleSet = new Set(selectedSampleIds.value)
    for (const clip of props.mix.sampleClips.clips.value) {
      if (!sampleSet.has(clip.id)) continue
      const dur = Math.max(0, clip.sourceEndSec - clip.sourceStartSec)
      if (dur <= 0) continue
      if (clip.startSec < minStart) minStart = clip.startSec
      if (clip.startSec + dur > maxEnd) maxEnd = clip.startSec + dur
    }
  }
  if (!Number.isFinite(minStart) || !(maxEnd > minStart)) return null
  return { minStart, maxEnd }
})
const selectionSpanLabel = computed(() =>
  selectionBounds.value
    ? formatPlayerTime(Math.round(selectionBounds.value.maxEnd - selectionBounds.value.minStart))
    : ''
)
function focusSelectionOnTimeline() {
  const bounds = selectionBounds.value
  const duration = props.mix.timelineDurationSec.value
  if (!bounds || !(duration > 0)) return
  const centerSec = (bounds.minStart + bounds.maxEnd) / 2
  props.mix.scrollTimelineToRatio(Math.max(0, Math.min(1, centerSec / duration)))
}
const countLabel = computed(() => {
  const trackCount = selectedTrackIds.value.length
  const sampleCount = selectedSampleIds.value.length
  const base =
    trackCount > 0 && sampleCount === 0
      ? t('mixtape.selectionBarTracks', { count: trackCount })
      : sampleCount > 0 && trackCount === 0
        ? t('mixtape.selectionBarSamples', { count: sampleCount })
        : t('mixtape.selectionBarMixed', { count: props.selection.size })
  return selectionSpanLabel.value ? `${base} · ${selectionSpanLabel.value}` : base
})

const hasPitchableTrack = computed(() =>
  selectedTrackIds.value.some((id) => {
    const track = props.mix.tracks.value.find((item) => item.id === id)
    return track && !track.fileMissing && track.masterTempo !== false
  })
)

const selectedPlayableTracks = computed(() =>
  selectedTrackIds.value
    .map((id) => props.mix.tracks.value.find((item) => item.id === id))
    .filter((track): track is NonNullable<typeof track> => !!track && !track.fileMissing)
)

const allKeyLocked = computed(
  () =>
    selectedPlayableTracks.value.length > 0 &&
    selectedPlayableTracks.value.every((track) => track.masterTempo !== false)
)

const canSelectAllTracks = computed(
  () =>
    props.mix.tracks.value.length > 1 &&
    selectedTrackIds.value.length < props.mix.tracks.value.length
)

function nudgeSelection(direction: -1 | 1, event: { shiftKey?: boolean }) {
  if (props.busy) return
  const beats = event.shiftKey ? 4 * direction : direction
  nudgeArrangementSelection(props.mix, props.selection, beats, props.commit)
}

function onNudgeWheel(event: WheelEvent) {
  if (props.busy) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  nudgeSelection(delta > 0 ? 1 : -1, event)
}

function onPitchWheel(event: WheelEvent) {
  if (props.busy || !props.trackPitch || props.trackPitch.busy.value || !hasPitchableTrack.value)
    return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  batchPitch({ kind: 'delta', delta: delta < 0 ? 1 : -1 })
}

function toggleBatchKeyLock() {
  if (props.busy || !props.batchMasterTempo || !selectedPlayableTracks.value.length) return
  void props.batchMasterTempo(
    selectedPlayableTracks.value.map((track) => track.id),
    !allKeyLocked.value
  )
}

function batchPitch(mode: { kind: 'delta'; delta: number } | { kind: 'reset' }) {
  if (props.busy || !props.trackPitch || !selectedTrackIds.value.length) return
  props.trackPitch.shiftTracksBatch(selectedTrackIds.value, mode)
}

function removeSelectedSamples() {
  if (props.busy || !selectedSampleIds.value.length) return
  void deleteStudioSamples(props.mix, selectedSampleIds.value, props.commit)
}

function clearSelection() {
  emit('clear')
}

function onToolbarKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    clearSelection()
    return
  }
  if (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.code === 'KeyA' &&
    canSelectAllTracks.value
  ) {
    event.preventDefault()
    event.stopPropagation()
    emit('selectAll')
    return
  }
  if (props.busy || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
  if (
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight' ||
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    event.stopPropagation()
    const forward = event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
    nudgeSelection(forward ? 1 : -1, event)
  } else if (
    (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
    props.trackPitch &&
    !props.trackPitch.busy.value &&
    hasPitchableTrack.value
  ) {
    event.preventDefault()
    event.stopPropagation()
    batchPitch({ kind: 'delta', delta: event.key === 'ArrowUp' ? 1 : -1 })
  } else if (
    !event.repeat &&
    (event.key === '0' || event.key === 'Home') &&
    props.trackPitch &&
    !props.trackPitch.busy.value &&
    hasPitchableTrack.value
  ) {
    event.preventDefault()
    event.stopPropagation()
    batchPitch({ kind: 'reset' })
  } else if (!event.repeat && !event.shiftKey && event.code === 'KeyK') {
    event.preventDefault()
    event.stopPropagation()
    toggleBatchKeyLock()
  } else if (!event.repeat && !event.shiftKey && event.code === 'KeyL') {
    event.preventDefault()
    event.stopPropagation()
    focusSelectionOnTimeline()
  } else if (
    !event.repeat &&
    (event.key === 'Delete' || event.key === 'Backspace') &&
    selectedSampleIds.value.length > 0 &&
    selectedTrackIds.value.length === 0
  ) {
    event.preventDefault()
    event.stopPropagation()
    removeSelectedSamples()
  }
}
</script>

<template>
  <div
    class="arrangement-selection-bar"
    role="toolbar"
    tabindex="-1"
    :aria-label="countLabel"
    @pointerdown.stop
    @mousedown.stop
    @keydown="onToolbarKeydown"
  >
    <span class="selection-bar__count" @dblclick="focusSelectionOnTimeline">{{ countLabel }}</span>
    <span class="selection-bar__sep" aria-hidden="true" />
    <span class="selection-bar__group" @wheel.prevent="onNudgeWheel">
      <BubbleBoxTrigger
        tag="button"
        type="button"
        class="selection-bar__btn"
        :disabled="busy"
        :title="t('mixtape.selectionBarNudgeLeftHint')"
        shortcut="←"
        @click="nudgeSelection(-1, $event)"
      >
        {{ t('mixtape.selectionBarNudgeLeft') }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        class="selection-bar__btn"
        :disabled="busy"
        :title="t('mixtape.selectionBarNudgeRightHint')"
        shortcut="→"
        @click="nudgeSelection(1, $event)"
      >
        {{ t('mixtape.selectionBarNudgeRight') }}
      </BubbleBoxTrigger>
    </span>
    <template v-if="trackPitch && hasPitchableTrack">
      <span class="selection-bar__sep" aria-hidden="true" />
      <span class="selection-bar__group" @wheel.prevent="onPitchWheel">
        <BubbleBoxTrigger
          tag="button"
          type="button"
          class="selection-bar__btn"
          :disabled="busy || trackPitch.busy.value"
          :title="t('mixtape.selectionBarPitchDownHint')"
          @click="batchPitch({ kind: 'delta', delta: -1 })"
        >
          -1 st
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          type="button"
          class="selection-bar__btn"
          :disabled="busy || trackPitch.busy.value"
          :title="t('mixtape.selectionBarPitchResetHint')"
          @click="batchPitch({ kind: 'reset' })"
        >
          0 st
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          type="button"
          class="selection-bar__btn"
          :disabled="busy || trackPitch.busy.value"
          :title="t('mixtape.selectionBarPitchUpHint')"
          @click="batchPitch({ kind: 'delta', delta: 1 })"
        >
          +1 st
        </BubbleBoxTrigger>
      </span>
    </template>
    <template v-if="batchMasterTempo && selectedPlayableTracks.length > 0">
      <span class="selection-bar__sep" aria-hidden="true" />
      <BubbleBoxTrigger
        tag="button"
        type="button"
        class="selection-bar__btn"
        :aria-pressed="allKeyLocked"
        :disabled="busy"
        :title="
          t(allKeyLocked ? 'mixtape.selectionBarVinylModeHint' : 'mixtape.selectionBarKeyLockHint')
        "
        @click="toggleBatchKeyLock"
      >
        {{ t(allKeyLocked ? 'mixtape.selectionBarKeyLocked' : 'mixtape.selectionBarVinylMode') }}
      </BubbleBoxTrigger>
    </template>
    <template v-if="selectedSampleIds.length > 0 && selectedTrackIds.length === 0">
      <span class="selection-bar__sep" aria-hidden="true" />
      <BubbleBoxTrigger
        tag="button"
        type="button"
        class="selection-bar__btn is-danger"
        :disabled="busy"
        :title="t('mixtape.selectionBarDeleteSamplesHint')"
        shortcut="Del"
        @click="removeSelectedSamples"
      >
        {{ t('mixtape.selectionBarDeleteSamples') }}
      </BubbleBoxTrigger>
    </template>
    <span class="selection-bar__sep" aria-hidden="true" />
    <BubbleBoxTrigger
      v-if="canSelectAllTracks"
      tag="button"
      type="button"
      class="selection-bar__btn"
      :title="t('mixtape.selectionBarSelectAllHint')"
      :shortcut="formatChord('Mod+A')"
      @click="emit('selectAll')"
    >
      {{ t('mixtape.selectionBarSelectAll') }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      tag="button"
      type="button"
      class="selection-bar__btn"
      :title="t('mixtape.selectionBarClearHint')"
      shortcut="Esc"
      @click="clearSelection"
    >
      {{ t('mixtape.selectionBarClear') }}
    </BubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
.arrangement-selection-bar {
  position: absolute;
  bottom: 10px;
  left: calc(var(--timeline-scroll-left) + var(--timeline-viewport-width) / 2);
  transform: translateX(-50%);
  z-index: 12;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.24);
  font-size: 11px;
  white-space: nowrap;
  max-width: calc(var(--timeline-viewport-width) - 24px);
  overflow-x: auto;
  scrollbar-width: none;
}

.selection-bar__count {
  font-weight: 600;
  color: var(--accent);
  padding: 0 4px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.selection-bar__group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.selection-bar__sep {
  width: 1px;
  height: 14px;
  background: var(--border);
  flex-shrink: 0;
}

.selection-bar__btn {
  appearance: none;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--text);
  font-size: 11px;
  line-height: 1;
  padding: 4px 7px;
  cursor: pointer;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.selection-bar__btn:hover:not(:disabled) {
  background: var(--hover);
  border-color: var(--border);
}

.selection-bar__btn.is-danger:hover:not(:disabled) {
  color: var(--danger, #e5534b);
  border-color: color-mix(in srgb, var(--danger, #e5534b) 45%, transparent);
}

.selection-bar__btn:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
