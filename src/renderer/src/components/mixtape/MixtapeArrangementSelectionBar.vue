<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ArrangementChanges } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '@renderer/composables/useMixtape'
import type { useMixtapeTrackPitch } from '@renderer/composables/mixtape/useMixtapeTrackPitch'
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

const selectedTrackIds = computed(() =>
  [...props.selection].filter((id) => !id.startsWith('sample:'))
)
const selectedSampleIds = computed(() =>
  [...props.selection].filter((id) => id.startsWith('sample:')).map((id) => id.slice(7))
)
const countLabel = computed(() => {
  const trackCount = selectedTrackIds.value.length
  const sampleCount = selectedSampleIds.value.length
  if (trackCount > 0 && sampleCount === 0) {
    return t('mixtape.selectionBarTracks', { count: trackCount })
  }
  if (sampleCount > 0 && trackCount === 0) {
    return t('mixtape.selectionBarSamples', { count: sampleCount })
  }
  return t('mixtape.selectionBarMixed', { count: props.selection.size })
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

function nudgeSelection(direction: -1 | 1, event: MouseEvent) {
  if (props.busy) return
  const beats = event.shiftKey ? 4 * direction : direction
  nudgeArrangementSelection(props.mix, props.selection, beats, props.commit)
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
</script>

<template>
  <div
    class="arrangement-selection-bar"
    role="toolbar"
    :aria-label="countLabel"
    @pointerdown.stop
    @mousedown.stop
  >
    <span class="selection-bar__count">{{ countLabel }}</span>
    <span class="selection-bar__sep" aria-hidden="true" />
    <BubbleBoxTrigger
      tag="button"
      type="button"
      class="selection-bar__btn"
      :disabled="busy"
      :title="t('mixtape.selectionBarNudgeLeftHint')"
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
      @click="nudgeSelection(1, $event)"
    >
      {{ t('mixtape.selectionBarNudgeRight') }}
    </BubbleBoxTrigger>
    <template v-if="trackPitch && hasPitchableTrack">
      <span class="selection-bar__sep" aria-hidden="true" />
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
      @click="emit('selectAll')"
    >
      {{ t('mixtape.selectionBarSelectAll') }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      tag="button"
      type="button"
      class="selection-bar__btn"
      :title="t('mixtape.selectionBarClearHint')"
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
