<script setup lang="ts">
import { computed } from 'vue'
import { formatPlayerTime } from '@shared/playerTime'
import {
  BASE_PX_PER_SEC,
  GRID_DOWNBEAT_LINE_ZOOM,
  MIXTAPE_WIDTH_SCALE
} from '../../composables/mixtape/constants'
import { resolveRoundedTrackLocalPx } from '../../composables/mixtape/timelinePixelMath'
import { buildTrackRuntimeTempoSnapshot } from '../../composables/mixtape/trackRuntimeTempoSnapshot'
import type { TimelineTrackLayout } from '../../composables/mixtape/types'

const props = defineProps<{
  item: TimelineTrackLayout
  sourceDurationSec: number
  renderZoom: number
  trackTime: boolean
}>()

const gridLines = computed(() => {
  const { track, startSec } = props.item
  return buildTrackRuntimeTempoSnapshot({
    track: { ...track, startSec },
    sourceDurationSec: props.sourceDurationSec,
    zoom: GRID_DOWNBEAT_LINE_ZOOM
  }).visibleGridLines
})

// Label successive powers of two in bars, as in ClubCraft's Studio ruler at 9afec47.
const marks = computed(() => {
  const { startSec, width } = props.item
  const pxPerSec = BASE_PX_PER_SEC * MIXTAPE_WIDTH_SCALE * props.renderZoom
  const bars = gridLines.value.flatMap(({ sec, sourceSec, barNumber }) => {
    if (barNumber === undefined) return []
    const left = resolveRoundedTrackLocalPx({ trackStartSec: startSec, localSec: sec, pxPerSec })
    return left < width ? [{ bar: barNumber, left, sourceSec }] : []
  })
  const span = (bars.at(-1)?.left ?? width) - (bars[0]?.left ?? 0)
  const barSpacing = bars.length > 1 ? span / (bars.length - 1) : width
  const labelStep = [1, 2, 4, 8, 16, 32, 64, 128].find((step) => barSpacing * step >= 44) ?? 256

  let lastLabel = -Infinity
  let lastTick = -Infinity
  return bars.flatMap(({ bar, left, sourceSec }) => {
    const label =
      (bar - 1) % labelStep === 0 &&
      left >= lastLabel + 44 &&
      left + (props.trackTime ? 38 : 20) <= width
    if (left === lastTick || (!label && left < lastTick + 6)) return []
    if (label) lastLabel = left
    lastTick = left
    return [
      { bar: props.trackTime ? formatPlayerTime(sourceSec + 0.0001) : String(bar), left, label }
    ]
  })
})
</script>

<template>
  <div v-if="marks.length" class="studio-clip-ruler" aria-hidden="true">
    <span
      v-for="{ bar, left, label } in marks"
      :key="left"
      class="studio-clip-ruler__tick"
      :class="{ 'is-labelled': label }"
      :style="{ left: `${left}px` }"
      >{{ label ? bar : '' }}</span
    >
  </div>
</template>

<style scoped>
.studio-clip-ruler {
  position: absolute;
  z-index: 3;
  inset: var(--studio-ruler-top, 20px) 0 var(--studio-ruler-bottom, auto);
  height: 14px;
  overflow: hidden;
  pointer-events: none;
  background: var(--waveform-bg);
  box-shadow: inset 0 -1px var(--border);
  color: var(--text-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  line-height: 13px;
}

.studio-clip-ruler:has(+ .studio-timeline-phrases) {
  margin-block-end: 14px;
}

.studio-clip-ruler__tick {
  position: absolute;
  bottom: 1px;
  height: 5px;
  border-inline-start: 1px solid var(--border);
}

.studio-clip-ruler__tick.is-labelled {
  height: 13px;
  padding-inline-start: 3px;
}
</style>
