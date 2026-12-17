<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { isTrackGap, SPLICE_XFADE_MS_CHOICES } from '@shared/mixtapeTrackCuts'
import { formatTransitionTime } from '@shared/playerTime'
import { buildTransportPlaybackSequence } from '../../composables/mixtape/timelineTransportPlaybackSequence'
import { zoomToTimelineRange } from '../../composables/mixtape/timelineRangeZoom'
import { buildTrackRuntimeTempoSnapshot } from '../../composables/mixtape/trackRuntimeTempoSnapshot'
import { createTrackTimeMap } from '../../composables/mixtape/trackTimeMapFactory'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const { mix, ui, trackId, disabled } = defineProps<{
  mix: ReturnType<typeof useMixtape>
  ui: ReturnType<typeof useMixtapePageUi>
  trackId: string
  disabled?: boolean
}>()

const { t } = useI18n()
const seamCursor = ref(-1)

const layout = computed(() =>
  mix.laneTracks.value
    .flat()
    .slice()
    .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
)

const current = computed(
  () => layout.value.find((row) => row.track.id === trackId) ?? layout.value[0]
)

watch(
  () => current.value?.track.id,
  () => {
    seamCursor.value = -1
  }
)

const spliceCuts = computed(() =>
  (current.value?.track.studioCuts ?? []).filter((cut) => !isTrackGap(cut))
)

const currentXfadeMs = computed(() => {
  const first = spliceCuts.value[0]
  return first?.xfadeMs ?? 0
})

const seamTimelineSecs = computed<number[]>(() => {
  const row = current.value
  if (!row) return []
  const hasCutsOrLoops =
    spliceCuts.value.length > 0 ||
    (row.track.loopSegments?.length ?? 0) > 0 ||
    Boolean(row.track.loopSegment)
  if (!hasCutsOrLoops) return []
  const sourceDur = mix.resolveTrackSourceDurationSeconds(row.track)
  if (!(sourceDur > 0)) return []
  const runtime = buildTrackRuntimeTempoSnapshot({
    track: row.track,
    sourceDurationSec: sourceDur
  })
  const baseMap = createTrackTimeMap({
    ...runtime.timeMapInput,
    localCuts: undefined,
    loopSegments: undefined,
    loopSegment: undefined
  })
  const seq = buildTransportPlaybackSequence({
    baseDurationSec: runtime.baseDurationSec,
    localCuts: runtime.timeMapInput.localCuts,
    loopSegments: runtime.timeMapInput.loopSegments,
    loopSegment: runtime.timeMapInput.loopSegment,
    mapBaseLocalToSource: (sec) => baseMap.mapLocalToSource(sec)
  })
  const seams: number[] = []
  for (let i = 1; i < seq.segments.length; i++) {
    const prev = seq.segments[i - 1]
    const curr = seq.segments[i]
    if (Math.abs(curr.sourceStartSec - prev.sourceEndSec) > 0.002) {
      seams.push(Number((row.startSec + curr.localStartSec).toFixed(3)))
    }
  }
  return seams
})

const hasTrackEdits = computed(() => {
  const track = current.value?.track
  if (!track) return false
  return (
    spliceCuts.value.length > 0 ||
    (track.loopSegments?.length ?? 0) > 0 ||
    Boolean(track.loopSegment) ||
    (track.volumeMuteSegments?.length ?? 0) > 0 ||
    (track.studioTrackBlocks?.length ?? 0) > 0
  )
})

async function applyXfadeChoice(ms: number) {
  const row = current.value
  if (!row || disabled || mix.outputRunning.value) return
  const ok = await ui.trackEdits.setSpliceCrossfade(row.track.id, ms)
  if (ok) {
    ui.showToast(t('mixtape.studio.spliceXfadeApplied', { ms }))
  }
}

function auditionNextSeam() {
  const seams = seamTimelineSecs.value
  if (!seams.length || mix.outputRunning.value) return
  seamCursor.value = (seamCursor.value + 1) % seams.length
  const targetSec = seams[seamCursor.value]
  mix.suspendFollowPlayhead()
  void zoomToTimelineRange(mix, Math.max(0, targetSec - 4), targetSec + 4, 0.72)
  void mix.startTransportFrom(Math.max(0, targetSec - 2))
  ui.showToast(
    t('mixtape.studio.spliceSeamAuditionToast', {
      index: seamCursor.value + 1,
      total: seams.length,
      time: formatTransitionTime(targetSec)
    })
  )
}

function exportEditedTrack() {
  const row = current.value
  if (!row || disabled || mix.outputRunning.value || row.track.fileMissing) return
  const baseTitle = mix.resolveTrackTitle(row.track) || 'Track'
  const hasLoops = (row.track.loopSegments?.length ?? 0) > 0 || Boolean(row.track.loopSegment)
  const suffix =
    hasLoops && !spliceCuts.value.length
      ? 'Extended Edit'
      : spliceCuts.value.length > 0 && !hasLoops
        ? 'Radio Edit'
        : 'Edit'
  const safeName = `${baseTitle} (${suffix})`.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim()
  mix.openSampleOutputDialog(row.track.id, safeName, undefined, false, true)
}
</script>

<template>
  <div v-if="current" class="track-splice-bar" data-track-splice-bar>
    <template v-if="spliceCuts.length > 0">
      <span class="track-splice-bar__label">{{ t('mixtape.studio.spliceXfadeLabel') }}</span>
      <div class="track-splice-bar__group" role="group">
        <BubbleBoxTrigger
          v-for="ms in SPLICE_XFADE_MS_CHOICES"
          :key="ms"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="track-splice-bar__pill"
          :class="{ 'is-active': currentXfadeMs === ms }"
          :data-splice-xfade="ms"
          :aria-pressed="currentXfadeMs === ms"
          :disabled="disabled || mix.outputRunning.value || current.track.fileMissing"
          :title="t('mixtape.studio.spliceXfadeHint', { ms })"
          @click="applyXfadeChoice(ms)"
        >
          {{ ms === 0 ? t('mixtape.studio.spliceXfadeHard') : `${ms}ms` }}
        </BubbleBoxTrigger>
      </div>
    </template>

    <BubbleBoxTrigger
      v-if="seamTimelineSecs.length > 0"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="track-splice-bar__btn"
      data-audition-splice-seam
      :disabled="mix.outputRunning.value || current.track.fileMissing"
      :title="t('mixtape.studio.spliceAuditionSeamHint', { count: seamTimelineSecs.length })"
      @click="auditionNextSeam"
    >
      ▶ {{ t('mixtape.studio.spliceAuditionSeam', { count: seamTimelineSecs.length }) }}
    </BubbleBoxTrigger>

    <BubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="track-splice-bar__btn"
      :class="{ 'is-accent': hasTrackEdits }"
      data-export-track-edit
      :disabled="disabled || mix.outputRunning.value || current.track.fileMissing"
      :title="t('mixtape.studio.exportTrackEditHint')"
      @click="exportEditedTrack"
    >
      {{ t('mixtape.studio.exportTrackEdit') }}
    </BubbleBoxTrigger>
  </div>
</template>

<style scoped>
.track-splice-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
  padding: 4px 8px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: color-mix(in srgb, var(--bg-elev, var(--bg)) 84%, var(--hover));
}

.track-splice-bar__label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-weak);
  white-space: nowrap;
}

.track-splice-bar__group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 1px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
}

.track-splice-bar__pill {
  height: 20px;
  padding: 0 6px;
  border: 0;
  border-radius: 2px;
  background: transparent;
  color: var(--text-weak);
  font: inherit;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.track-splice-bar__pill.is-active {
  background: var(--accent);
  color: var(--accent-text, #fff);
  font-weight: 600;
}

.track-splice-bar__btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.track-splice-bar__btn.is-accent {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  color: var(--accent);
  font-weight: 600;
}

.track-splice-bar__btn:hover:not(:disabled),
.track-splice-bar__btn:focus-visible {
  background: var(--hover);
  border-color: var(--accent);
  outline: none;
}

.track-splice-bar__btn:disabled,
.track-splice-bar__pill:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
