<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { useMixtape } from '@renderer/composables/useMixtape'
import { TIMELINE_SIDE_PADDING_PX } from '@renderer/composables/mixtape/constants'
import {
  fitTimelineProject,
  zoomToTimelineRange
} from '@renderer/composables/mixtape/timelineRangeZoom'
import {
  sampleClipLength,
  sampleSourceDuration
} from '@renderer/composables/mixtape/timelineSampleClips'

const { mix } = defineProps<{ mix: ReturnType<typeof useMixtape> }>()
const { t } = useI18n()
const { overviewRef, overviewViewportStyle, overviewPlayheadStyle, isOverviewDragging } = mix
const maxScroll = computed(() =>
  Math.max(0, mix.timelineContentWidth.value - mix.timelineViewportWidth.value)
)
const scrollPercent = computed(() =>
  maxScroll.value
    ? Math.round(100 * Math.min(1, Math.max(0, mix.timelineScrollLeft.value / maxScroll.value)))
    : 0
)
const hasArrangement = computed(() => mix.timelineDurationSec.value > 0)
const sampleBlocks = computed(() => {
  const clips = mix.sampleClips.clips.value
  if (!clips.length) return []
  const tracks = new Map(mix.tracks.value.map((track) => [track.id, track]))
  const scale = mix.resolveSampleTimelineScale()
  return clips.flatMap((clip) => {
    const track = tracks.get(clip.trackId)
    const sourceDuration = track ? sampleSourceDuration(track, mix.resolveTrackDurationSeconds) : 0
    const length = sampleClipLength(clip, sourceDuration)
    return length > 0
      ? [
          {
            id: clip.id,
            style: mix.resolveOverviewTrackStyle({
              startX: TIMELINE_SIDE_PADDING_PX + clip.startSec * scale,
              width: length * scale
            })
          }
        ]
      : []
  })
})

function navigateOverview(event: MouseEvent) {
  const stage = overviewRef.value
  if (event.button !== 0 || !stage || !hasArrangement.value) return
  stage.focus({ preventScroll: true })
  if (maxScroll.value > 0) {
    mix.handleOverviewMouseDown(event)
    return
  }
  const rect = stage.getBoundingClientRect()
  if (!rect.width) return
  const duration = mix.timelineDurationSec.value
  const center = ((event.clientX - rect.left) / rect.width) * duration
  const halfRange = duration / 8
  mix.suspendFollowPlayhead()
  void zoomToTimelineRange(mix, center - halfRange, center + halfRange, 1)
}

function nudgeOverview(event: KeyboardEvent) {
  if (!maxScroll.value || event.altKey || event.ctrlKey || event.metaKey) return
  const position = mix.timelineScrollLeft.value / maxScroll.value
  const step = (mix.timelineViewportWidth.value / maxScroll.value) * 0.2
  let next: number
  switch (event.key) {
    case 'ArrowLeft':
      next = position - step
      break
    case 'ArrowRight':
      next = position + step
      break
    case 'Home':
      next = 0
      break
    case 'End':
      next = 1
      break
    default:
      return
  }
  event.preventDefault()
  event.stopPropagation()
  mix.scrollTimelineToRatio(next)
}
</script>

<template>
  <div class="studio-overview">
    <div class="studio-overview-caption">
      <span id="mixtape-overview-label">{{ t('mixtape.studio.timelineOverview') }}</span>
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="studio-overview-fit"
        :disabled="!hasArrangement"
        :title="t('mixtape.shortcuts.fit')"
        :aria-label="t('mixtape.shortcuts.fit')"
        shortcut="0"
        @click="fitTimelineProject(mix)"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 4v8m10-8v8M5.5 8h5m-3.5-1.5L5.5 8 7 9.5m2-3L10.5 8 9 9.5" />
        </svg>
      </bubbleBoxTrigger>
    </div>
    <div
      ref="overviewRef"
      class="studio-overview-stage"
      :class="{ 'is-dragging': isOverviewDragging, 'is-empty': !hasArrangement }"
      :tabindex="hasArrangement ? 0 : -1"
      role="scrollbar"
      aria-labelledby="mixtape-overview-label"
      aria-controls="mixtape-timeline-content"
      aria-orientation="horizontal"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuenow="scrollPercent"
      :aria-disabled="!hasArrangement"
      @mousedown="navigateOverview"
      @keydown="nudgeOverview"
    >
      <div class="studio-overview-lanes" aria-hidden="true">
        <div v-for="(items, lane) in mix.laneTracks.value" :key="lane" class="studio-overview-lane">
          <i
            v-for="item in items"
            :key="item.track.id"
            class="studio-overview-clip"
            :style="mix.resolveOverviewTrackStyle(item)"
          />
        </div>
        <div v-if="sampleBlocks.length" class="studio-overview-lane studio-overview-samples">
          <i
            v-for="sample in sampleBlocks"
            :key="sample.id"
            class="studio-overview-clip"
            :style="sample.style"
          />
        </div>
      </div>
      <template v-if="hasArrangement">
        <div class="studio-overview-window" :style="overviewViewportStyle" aria-hidden="true" />
        <i class="studio-overview-playhead" :style="overviewPlayheadStyle" aria-hidden="true" />
      </template>
    </div>
  </div>
</template>

<style scoped lang="scss">
.studio-overview {
  position: sticky;
  top: 0;
  z-index: 12;
  flex: none;
  height: var(--studio-overview-height);
  padding-bottom: 3px;
  box-sizing: border-box;
  background: var(--bg);
}

.studio-overview-caption {
  position: absolute;
  inset: 0 100% 3px auto;
  box-sizing: border-box;
  width: var(--studio-header-width);
  padding: 0 12px 0 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  background: var(--bg);
  color: var(--text-secondary);
  font-size: 11px;
  white-space: nowrap;
}

.studio-overview-fit {
  display: grid;
  place-items: center;
  width: 25px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text-secondary);
}

.studio-overview-fit:enabled:hover {
  background: var(--hover);
  color: var(--text);
}

.studio-overview-fit:disabled {
  opacity: 0.45;
}

.studio-overview-fit svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.25;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.studio-overview-stage {
  position: relative;
  height: 100%;
  overflow: hidden;
  border-radius: 4px;
  background: var(--waveform-bg);
  box-shadow: inset 0 0 0 1px var(--border);
  cursor: grab;
  user-select: none;
}

.studio-overview-stage.is-dragging {
  cursor: grabbing;
}

.studio-overview-stage.is-empty {
  cursor: default;
}

.studio-overview-stage:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.studio-overview-lanes {
  position: absolute;
  inset: 5px 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  pointer-events: none;
}

.studio-overview-lane {
  --clip-color: var(--studio-deck-a);
  position: relative;
  flex: 1;
  background: var(--waveform-bg-elev);
}

.studio-overview-lane:nth-child(even) {
  --clip-color: var(--studio-deck-b);
}

.studio-overview-lane.studio-overview-samples {
  --clip-color: var(--studio-sample);
}

.studio-overview-clip {
  position: absolute;
  inset-block: 0;
  min-width: 1px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--clip-color) 66%, var(--waveform-bg-elev));
}

.studio-overview-window {
  position: absolute;
  inset-block: 2px;
  min-width: 4px;
  border-radius: 3px;
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 62%, var(--text));
  background: color-mix(in srgb, var(--accent) 13%, transparent);
  pointer-events: none;
}

.studio-overview-window::after {
  content: '';
  position: absolute;
  inset: 0;
  width: min(10px, 60%);
  height: 7px;
  margin: auto;
  background: var(--text);
  mask-image: linear-gradient(
    90deg,
    black 0 18%,
    transparent 18% 41%,
    black 41% 59%,
    transparent 59% 82%,
    black 82% 100%
  );
}

.studio-overview-playhead {
  position: absolute;
  inset-block: 1px;
  width: 1px;
  background: var(--danger-text);
  pointer-events: none;
}
</style>
