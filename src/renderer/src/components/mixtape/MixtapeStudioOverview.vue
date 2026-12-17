<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { useMixtape } from '@renderer/composables/useMixtape'
import {
  TIMELINE_SIDE_PADDING_PX,
  GRID_DOWNBEAT_LINE_ZOOM,
  GRID_BEAT_LINE_ZOOM,
  ZOOM_MIN,
  ZOOM_MAX
} from '@renderer/composables/mixtape/constants'
import { studioLaneSizes } from '../../composables/mixtape/studioTimelineGeometry'
import { useStudioOverviewNavigation } from '@renderer/composables/mixtape/useStudioOverviewNavigation'
import { fitTimelineProject } from '@renderer/composables/mixtape/timelineRangeZoom'
import {
  sampleClipLength,
  sampleSourceDuration
} from '@renderer/composables/mixtape/timelineSampleClips'
import { findUncoveredSilenceGaps } from '@renderer/composables/mixtape/mixtapeExportFlightCheck'
import { STUDIO_INPUT_LANE } from '@shared/mixtapeSampleClips'
import type { StudioMarker } from '@shared/mixtapeStudioMarkers'
import { formatPlayerTime } from '@shared/playerTime'
import { listTransitionRanges } from '@renderer/composables/mixtape/transitionDirectory'
import {
  detectTransitionBassClash,
  detectTransitionClash
} from '@renderer/composables/mixtape/studioTransitionClash'

const { mix, markers, loopRange, loopActive } = defineProps<{
  mix: ReturnType<typeof useMixtape>
  markers: StudioMarker[]
  loopRange?: { start: number; end: number } | null
  loopActive?: boolean
}>()
const flags = computed(() => {
  const scale = mix.resolveSampleTimelineScale()
  return markers
    .filter((marker) => marker.sec <= mix.timelineDurationSec.value)
    .map((marker) => ({
      id: marker.id,
      left: mix.resolveOverviewTrackStyle({
        startX: TIMELINE_SIDE_PADDING_PX + marker.sec * scale,
        width: 0
      }).left,
      color: 'var(--marker-' + (marker.color ?? 'amber') + ')'
    }))
})
const emit = defineEmits<{ zoomIn: []; zoomOut: [] }>()
const { t } = useI18n()
const { laneSize } = mix.display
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
const totalDurationLabel = computed(() =>
  hasArrangement.value ? formatPlayerTime(mix.timelineDurationSec.value) : ''
)
const transitionZones = computed(() => {
  if (!hasArrangement.value) return []
  const scale = mix.resolveSampleTimelineScale()
  const ranges = listTransitionRanges(mix.laneTracks.value.flat(), mix.resolveTrackDurationSeconds)
  return ranges.map((row, index) => {
    const vocalClash = detectTransitionClash(
      row,
      mix.resolveTrackSourceDurationSeconds,
      mix.resolveTrackDurationSeconds
    )
    const bassClash = detectTransitionBassClash(row, mix.resolveTrackDurationSeconds)
    const hasClash = Boolean(
      (vocalClash && !vocalClash.resolved) || (bassClash && !bassClash.resolved)
    )
    return {
      key: `${index}:${row.start.toFixed(3)}`,
      start: row.start,
      end: row.end,
      hasClash,
      style: mix.resolveOverviewTrackStyle({
        startX: TIMELINE_SIDE_PADDING_PX + row.start * scale,
        width: Math.max(2, (row.end - row.start) * scale)
      })
    }
  })
})
const clashZones = computed(() => transitionZones.value.filter((zone) => zone.hasClash))
let lastClashJumpIndex = -1
function jumpToClash(delta: -1 | 1 = 1) {
  const list = clashZones.value
  if (!list.length || !hasArrangement.value) return
  if (lastClashJumpIndex < 0) {
    lastClashJumpIndex = delta > 0 ? 0 : list.length - 1
  } else {
    lastClashJumpIndex = (lastClashJumpIndex + delta + list.length) % list.length
  }
  const target = list[lastClashJumpIndex]
  const centerSec = (target.start + target.end) / 2
  mix.transitionAudio.seek(target.start)
  const duration = mix.timelineDurationSec.value
  if (duration > 0 && maxScroll.value > 0) {
    mix.scrollTimelineToRatio(Math.max(0, Math.min(1, centerSec / duration)))
  }
}
const loopZoneStyle = computed(() => {
  if (!hasArrangement.value || !loopRange || !(loopRange.end > loopRange.start)) return null
  const scale = mix.resolveSampleTimelineScale()
  return mix.resolveOverviewTrackStyle({
    startX: TIMELINE_SIDE_PADDING_PX + loopRange.start * scale,
    width: Math.max(2, (loopRange.end - loopRange.start) * scale)
  })
})
const hasPhrasePair = computed(
  () => mix.tracks.value.filter((track) => track.studioSongStructure?.sections.length).length >= 2
)
const gridLevel = computed(() => {
  if (mix.renderZoomLevel.value >= GRID_BEAT_LINE_ZOOM) return 'gridBeat'
  if (mix.renderZoomLevel.value < GRID_DOWNBEAT_LINE_ZOOM && hasPhrasePair.value)
    return 'gridPhrase'
  return 'gridBar'
})
const sampleBlocks = computed(() => {
  const clips = mix.sampleClips.clips.value
  if (!clips.length) return []
  const tracks = new Map(mix.tracks.value.map((track) => [track.id, track]))
  const scale = mix.resolveSampleTimelineScale()
  return clips.flatMap((clip) => {
    const track = tracks.get(clip.trackId)
    const sourceDuration = track
      ? sampleSourceDuration(track, mix.resolveTrackDurationSeconds, clip)
      : 0
    const length = sampleClipLength(clip, sourceDuration)
    return length > 0
      ? [
          {
            id: clip.id,
            startSec: clip.startSec,
            endSec: clip.startSec + length,
            isInput: clip.laneIndex === STUDIO_INPUT_LANE,
            label:
              clip.externalSource?.label ||
              (track ? mix.resolveTrackTitle(track) : t('mixtape.studio.inputLane')),
            style: mix.resolveOverviewTrackStyle({
              startX: TIMELINE_SIDE_PADDING_PX + clip.startSec * scale,
              width: Math.max(2, length * scale)
            })
          }
        ]
      : []
  })
})
const gapZones = computed(() => {
  if (!hasArrangement.value) return []
  const spans = mix.laneTracks.value
    .flat()
    .filter((item) => !item.track.fileMissing)
    .map((item) => ({
      start: item.startSec,
      end: item.startSec + Math.max(0, mix.resolveTrackDurationSeconds(item.track))
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end)
  if (spans.length < 2) return []
  const scale = mix.resolveSampleTimelineScale()
  const result: Array<{ key: string; style: Record<string, string> }> = []
  let maxEnd = spans[0].end
  for (let i = 1; i < spans.length; i++) {
    const cur = spans[i]
    if (cur.start - maxEnd >= 0.2) {
      const uncovered = findUncoveredSilenceGaps(maxEnd, cur.start, sampleBlocks.value, 0.2)
      for (const sub of uncovered) {
        result.push({
          key: `gap:${sub.start.toFixed(2)}`,
          style: mix.resolveOverviewTrackStyle({
            startX: TIMELINE_SIDE_PADDING_PX + sub.start * scale,
            width: Math.max(2, (sub.end - sub.start) * scale)
          })
        })
      }
    }
    if (cur.end > maxEnd) maxEnd = cur.end
  }
  return result
})

const navigation = useStudioOverviewNavigation(mix)
const hoverTip = ref<{ leftPx: number; label: string; flipLeft: boolean } | null>(null)
function resolveOverviewTrackSummary(sec: number) {
  const active = mix.laneTracks.value
    .flat()
    .filter((item) => {
      const start = Number(item.startSec) || 0
      const end = start + Math.max(0, mix.resolveTrackDurationSeconds(item.track))
      return sec >= start && sec <= end
    })
    .sort((a, b) => a.startSec - b.startSec)
  const activeInput = sampleBlocks.value.find(
    (s) => s.isInput && sec >= s.startSec && sec <= s.endSec
  )
  if (!active.length) {
    const anySample =
      activeInput ?? sampleBlocks.value.find((s) => sec >= s.startSec && sec <= s.endSec)
    return anySample ? anySample.label : ''
  }
  const trackText =
    active.length === 1
      ? mix.resolveTrackTitle(active[0].track)
      : `${mix.resolveTrackTitle(active[0].track)} → ${mix.resolveTrackTitle(active[1].track)}`
  return activeInput ? `${trackText} · ${activeInput.label}` : trackText
}
function handleOverviewPointerDown(event: PointerEvent) {
  if (hasArrangement.value && event.shiftKey && event.button === 0) {
    const el = event.currentTarget as HTMLElement | null
    const rect = el?.getBoundingClientRect()
    if (el && rect && rect.width > 0) {
      event.preventDefault()
      event.stopPropagation()
      const seekAtClientX = (clientX: number) => {
        const box = el.getBoundingClientRect()
        if (box.width <= 0) return
        const x = Math.max(0, Math.min(box.width, clientX - box.left))
        const sec = (x / box.width) * mix.timelineDurationSec.value
        mix.transitionAudio.seek(sec)
        const trackSummary = resolveOverviewTrackSummary(sec)
        hoverTip.value = {
          leftPx: x,
          label: trackSummary
            ? `${formatPlayerTime(sec)} · ${trackSummary}`
            : formatPlayerTime(sec),
          flipLeft: x > box.width * 0.65
        }
      }
      seekAtClientX(event.clientX)
      const pointerId = event.pointerId
      el.setPointerCapture(pointerId)
      const onMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return
        seekAtClientX(moveEvent.clientX)
      }
      const onEnd = (endEvent: PointerEvent) => {
        if (endEvent.pointerId !== pointerId) return
        el.removeEventListener('pointermove', onMove)
        el.removeEventListener('pointerup', onEnd)
        el.removeEventListener('pointercancel', onEnd)
        if (el.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId)
      }
      el.addEventListener('pointermove', onMove)
      el.addEventListener('pointerup', onEnd)
      el.addEventListener('pointercancel', onEnd)
      return
    }
  }
  navigation.begin(event)
}
function resolveNearestMarkerLabel(sec: number, stageWidth: number): string {
  const duration = mix.timelineDurationSec.value
  if (!markers.length || !(duration > 0) || !(stageWidth > 0)) return ''
  const toleranceSec = (8 / stageWidth) * duration
  let nearest: StudioMarker | null = null
  let bestDist = toleranceSec
  for (const marker of markers) {
    if (marker.sec > duration) continue
    const dist = Math.abs(marker.sec - sec)
    if (dist <= bestDist) {
      bestDist = dist
      nearest = marker
    }
  }
  return nearest?.name?.trim() ? `[${nearest.name.trim()}]` : ''
}
function updateOverviewHover(event: PointerEvent) {
  if (!hasArrangement.value || isOverviewDragging.value) {
    hoverTip.value = null
    return
  }
  const el = event.currentTarget as HTMLElement | null
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left))
  const sec = (x / rect.width) * mix.timelineDurationSec.value
  const trackSummary = resolveOverviewTrackSummary(sec)
  const markerLabel = resolveNearestMarkerLabel(sec, rect.width)
  const inClash = clashZones.value.some((zone) => sec >= zone.start && sec <= zone.end)
  const parts = [formatPlayerTime(sec), markerLabel, trackSummary].filter(Boolean)
  if (inClash) parts.push(t('mixtape.studio.overviewClashTag'))
  hoverTip.value = {
    leftPx: x,
    label: parts.join(' · '),
    flipLeft: x > rect.width * 0.65
  }
}
function clearOverviewHover() {
  hoverTip.value = null
}
function cycleGridZoom(direction: -1 | 1) {
  if (!hasArrangement.value) return
  const levels = hasPhrasePair.value
    ? [GRID_DOWNBEAT_LINE_ZOOM * 0.72, GRID_DOWNBEAT_LINE_ZOOM, GRID_BEAT_LINE_ZOOM]
    : [GRID_DOWNBEAT_LINE_ZOOM, GRID_BEAT_LINE_ZOOM]
  const currentLevel =
    gridLevel.value === 'gridPhrase' ? 0 : gridLevel.value === 'gridBeat' ? levels.length - 1 : 0
  const barIdx = hasPhrasePair.value ? 1 : 0
  const idx = gridLevel.value === 'gridBar' ? barIdx : currentLevel
  const next = levels[Math.max(0, Math.min(levels.length - 1, idx + direction))]
  if (next !== undefined) mix.setZoomValue(next)
}
function centerPlayheadInOverview() {
  if (!hasArrangement.value || !maxScroll.value) return
  const duration = mix.timelineDurationSec.value
  if (duration > 0) {
    mix.scrollTimelineToRatio(Math.max(0, Math.min(1, mix.playheadSec.value / duration)))
  }
}
function nudgeOverview(event: KeyboardEvent) {
  if (!hasArrangement.value || event.altKey || event.ctrlKey || event.metaKey) return
  if (event.key === '0' || event.key === 'f' || event.key === 'F') {
    event.preventDefault()
    event.stopPropagation()
    fitTimelineProject(mix)
    return
  }
  if (event.key === '+' || event.key === '=') {
    event.preventDefault()
    event.stopPropagation()
    stepOverviewZoom(1)
    return
  }
  if (event.key === '-' || event.key === '_') {
    event.preventDefault()
    event.stopPropagation()
    stepOverviewZoom(-1)
    return
  }
  if (event.key === ' ' && !event.shiftKey) {
    event.preventDefault()
    event.stopPropagation()
    centerPlayheadInOverview()
    return
  }
  if ((event.key === 'c' || event.key === 'C') && clashZones.value.length > 0) {
    event.preventDefault()
    event.stopPropagation()
    jumpToClash(event.shiftKey ? -1 : 1)
    return
  }
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault()
    event.stopPropagation()
    navigation.zoomAtCenter(event.key === 'ArrowDown' ? 1 : -1)
    return
  }
  if (!maxScroll.value) return
  const position = mix.timelineScrollLeft.value / maxScroll.value
  const step = (mix.timelineViewportWidth.value / maxScroll.value) * (event.shiftKey ? 0.5 : 0.2)
  let next: number
  switch (event.key) {
    case 'ArrowLeft':
    case '[':
      next = position - step
      break
    case 'ArrowRight':
    case ']':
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
function stepOverviewZoom(direction: -1 | 1) {
  if (!hasArrangement.value) return
  const factor = direction > 0 ? 1.5 : 1 / 1.5
  mix.setZoomValue(mix.renderZoomLevel.value * factor)
}
function handleOverviewWheel(event: WheelEvent) {
  if (!hasArrangement.value) return
  if (event.deltaY === 0) return
  const factor = event.deltaY < 0 ? 1.25 : 1 / 1.25
  mix.setZoomValue(mix.renderZoomLevel.value * factor)
}
const laneSizeChoices = [0, ...studioLaneSizes] as const
function wheelLaneSize(event: WheelEvent) {
  if (!event.deltaY) return
  const index = laneSizeChoices.indexOf(laneSize.value)
  if (index < 0) return
  const next = laneSizeChoices[index + (event.deltaY > 0 ? 1 : -1)]
  if (next !== undefined) {
    laneSize.value = next
    mix.timelineRootRef.value?.focus({ preventScroll: true })
  }
}
</script>

<template>
  <div class="studio-overview">
    <div class="studio-overview-caption">
      <bubbleBoxTrigger
        id="mixtape-overview-label"
        tag="span"
        :title="t('mixtape.studio.workspace.overviewHint')"
        >{{ t('mixtape.studio.timelineOverview') }}</bubbleBoxTrigger
      >
      <span v-if="totalDurationLabel" class="studio-overview-duration">{{
        totalDurationLabel
      }}</span>
      <bubbleBoxTrigger
        v-if="clashZones.length > 0"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="studio-overview-clash-pill"
        :title="t('mixtape.studio.overviewClashJumpHint', { count: clashZones.length })"
        @click="jumpToClash($event.shiftKey ? -1 : 1)"
        @wheel.prevent="jumpToClash($event.deltaY < 0 ? -1 : 1)"
      >
        {{ t('mixtape.studio.overviewClashCount', { count: clashZones.length }) }}
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="studio-overview-fit"
        data-overview-zoom-out
        :disabled="!hasArrangement"
        :title="t('mixtape.shortcuts.zoom')"
        :aria-label="t('mixtape.shortcuts.zoom')"
        shortcut="−"
        @click="stepOverviewZoom(-1)"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8h9" />
        </svg>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="studio-overview-fit"
        data-overview-zoom-in
        :disabled="!hasArrangement"
        :title="t('mixtape.shortcuts.zoom')"
        :aria-label="t('mixtape.shortcuts.zoom')"
        shortcut="＋"
        @click="stepOverviewZoom(1)"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3.5 8h9M8 3.5v9" />
        </svg>
      </bubbleBoxTrigger>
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
      :aria-description="t('mixtape.studio.workspace.overviewHint')"
      @pointerdown="handleOverviewPointerDown"
      @pointermove="updateOverviewHover"
      @pointerleave="clearOverviewHover"
      @dblclick="hasArrangement && fitTimelineProject(mix)"
      @wheel.prevent="handleOverviewWheel"
      @keydown="nudgeOverview"
    >
      <div class="studio-overview-lanes" aria-hidden="true">
        <div v-for="(items, lane) in mix.laneTracks.value" :key="lane" class="studio-overview-lane">
          <i
            v-for="item in items"
            :key="item.track.id"
            class="studio-overview-clip"
            :class="{
              'is-selected': mix.arrangementSelection.value.has(item.track.id),
              'is-muted':
                mix.laneMonitor.mutedTracks.value.has(item.track.id) ||
                mix.laneMonitor.muted.value.has(lane)
            }"
            :style="mix.resolveOverviewTrackStyle(item)"
          />
        </div>
        <div v-if="sampleBlocks.length" class="studio-overview-lane studio-overview-samples">
          <i
            v-for="sample in sampleBlocks"
            :key="sample.id"
            class="studio-overview-clip"
            :class="{
              'is-input': sample.isInput,
              'is-selected': mix.arrangementSelection.value.has('sample:' + sample.id)
            }"
            :style="sample.style"
          />
        </div>
      </div>
      <template v-if="hasArrangement">
        <i
          v-for="gap in gapZones"
          :key="gap.key"
          class="overview-gap-zone"
          data-overview-gap
          :style="gap.style"
          aria-hidden="true"
        />
        <i
          v-for="zone in transitionZones"
          :key="zone.key"
          class="overview-transition-zone"
          :class="{ 'is-clash': zone.hasClash }"
          :style="zone.style"
          aria-hidden="true"
        />
        <i
          v-if="loopZoneStyle"
          class="overview-loop-zone"
          :class="{ 'is-active': loopActive }"
          :style="loopZoneStyle"
          aria-hidden="true"
        />
        <i
          v-for="flag in flags"
          :key="flag.id"
          class="overview-flag"
          :style="{ left: flag.left, color: flag.color }"
          aria-hidden="true"
        />
        <div class="studio-overview-window" :style="overviewViewportStyle" aria-hidden="true" />
        <i class="studio-overview-playhead" :style="overviewPlayheadStyle" aria-hidden="true" />
        <div
          v-if="hoverTip && !isOverviewDragging"
          class="overview-hover-cursor"
          :class="{ 'is-flip-left': hoverTip.flipLeft }"
          :style="{ left: hoverTip.leftPx + 'px' }"
          aria-hidden="true"
        >
          <span>{{ hoverTip.label }}</span>
        </div>
      </template>
    </div>
    <div class="overview-tools">
      <bubbleBoxTrigger
        v-if="hasArrangement"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="grid-level"
        :title="t('mixtape.studio.workspace.gridHint')"
        @click="cycleGridZoom($event.shiftKey ? -1 : 1)"
        @wheel.prevent="cycleGridZoom($event.deltaY < 0 ? 1 : -1)"
      >
        {{ t('mixtape.studio.workspace.' + gridLevel) }}
      </bubbleBoxTrigger>
      <bubbleBoxTrigger tag="span" class="lane-height" :title="t('mixtape.studio.laneHeightHint')">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 2h12M2 14h12M8 4v8M5.5 6.5 8 4l2.5 2.5M5.5 9.5 8 12l2.5-2.5" />
        </svg>
        <select
          v-model="laneSize"
          :aria-label="t('mixtape.studio.laneHeight')"
          @change="mix.timelineRootRef.value?.focus({ preventScroll: true })"
          @wheel.prevent="wheelLaneSize"
        >
          <option :value="0">{{ t('mixtape.studio.fitHeight') }}</option>
          <option v-for="height in studioLaneSizes" :key="height" :value="height">
            {{ height }} px
          </option>
        </select>
      </bubbleBoxTrigger>
      <slot />
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="studio-overview-fit"
        :disabled="!hasArrangement || mix.renderZoomLevel.value <= ZOOM_MIN"
        :title="t('mixtape.zoomOut')"
        :aria-label="t('mixtape.zoomOut')"
        shortcut="−"
        @click="emit('zoomOut')"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10" /></svg>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="studio-overview-fit"
        :disabled="!hasArrangement || mix.renderZoomLevel.value >= ZOOM_MAX"
        :title="t('mixtape.zoomIn')"
        :aria-label="t('mixtape.zoomIn')"
        shortcut="+"
        @click="emit('zoomIn')"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M8 3v10" /></svg>
      </bubbleBoxTrigger>
    </div>
  </div>
</template>

<style scoped lang="scss">
.overview-transition-zone {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 1;
  background: color-mix(in srgb, var(--studio-transition) 28%, transparent);
  border-inline: 1px solid color-mix(in srgb, var(--studio-transition) 55%, transparent);
  pointer-events: none;
  box-sizing: border-box;
}
.studio-overview-duration {
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--text-weak);
  white-space: nowrap;
}
.overview-flag {
  position: absolute;
  top: 0;
  z-index: 2;
  height: 100%;
  border-left: 1px solid currentColor;
  pointer-events: none;
}
.overview-flag::before {
  display: block;
  content: '';
  width: 7px;
  height: 6px;
  background: currentColor;
  clip-path: polygon(0 0, 100% 0, 72% 50%, 100% 100%, 0 100%);
}
.studio-overview {
  display: flex;
  gap: 8px;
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
  pointer-events: none;
}
.studio-overview-fit[aria-pressed='true'] {
  color: var(--studio-amber);
  border-color: var(--studio-amber);
}
.overview-tools {
  display: flex;
  align-items: center;
  gap: 3px;
}
.lane-height {
  display: inline-flex;
  align-items: center;
  background: var(--bg-elev);
  color: var(--text-secondary);
  border: 1px solid var(--border);
  border-radius: 4px;
  height: 22px;
  padding-inline: 4px 1px;
}
.lane-height svg {
  width: 14px;
  height: 14px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.5;
}
.lane-height select {
  background: var(--bg-elev);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  border: 0;
  padding: 0 1px;
}
@media (max-width: 760px) {
  .lane-height svg,
  .grid-level {
    display: none;
  }
}
.grid-level {
  font-size: 11px;
  color: var(--text-secondary);
  padding-inline: 4px;
  white-space: nowrap;
}
.overview-tools button:enabled {
  cursor: pointer;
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
  flex: 1;
  min-width: 0;
  position: relative;
  height: 100%;
  overflow: hidden;
  border-radius: 4px;
  background: var(--waveform-bg);
  box-shadow: inset 0 0 0 1px var(--border);
  touch-action: none;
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

.studio-overview-clip.is-selected {
  background: color-mix(in srgb, var(--accent) 78%, var(--clip-color));
  box-shadow: inset 0 0 0 1px var(--accent);
  z-index: 1;
}

.studio-overview-clip.is-muted {
  opacity: 0.3;
}

.studio-overview-clip.is-input {
  --clip-color: var(--studio-amber);
}

.overview-gap-zone {
  position: absolute;
  inset-block: 1px;
  pointer-events: none;
  background: repeating-linear-gradient(
    -45deg,
    color-mix(in srgb, var(--danger-text) 28%, transparent) 0 3px,
    transparent 3px 6px
  );
  border-inline: 1px dashed color-mix(in srgb, var(--danger-text) 65%, transparent);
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

.overview-loop-zone {
  position: absolute;
  inset-block: 1px;
  pointer-events: none;
  background: color-mix(in srgb, var(--accent) 16%, transparent);
  border-block: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
  border-radius: 2px;
}

.overview-loop-zone.is-active {
  background: color-mix(in srgb, var(--accent) 26%, transparent);
  border-block-color: var(--accent);
}

.overview-hover-cursor {
  position: absolute;
  inset-block: 0;
  width: 1px;
  background: color-mix(in srgb, var(--text) 45%, transparent);
  pointer-events: none;
  z-index: 3;
}

.overview-hover-cursor span {
  position: absolute;
  top: 1px;
  left: 4px;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 0 4px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--bg-elev) 92%, transparent);
  border: 1px solid var(--border);
  color: var(--text);
  font-size: 9.5px;
  line-height: 14px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.overview-hover-cursor.is-flip-left span {
  left: auto;
  right: 4px;
}

.overview-transition-zone.is-clash {
  background: color-mix(in srgb, var(--studio-amber) 34%, transparent);
  box-shadow: inset 0 2px 0 var(--studio-amber);
}

.studio-overview-clash-pill {
  appearance: none;
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--studio-amber) 58%, var(--border));
  background: color-mix(in srgb, var(--studio-amber) 16%, var(--bg-elev));
  color: var(--studio-amber);
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}

.studio-overview-clash-pill:hover {
  background: color-mix(in srgb, var(--studio-amber) 26%, var(--bg-elev));
}
</style>
