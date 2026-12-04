<script setup lang="ts">
import { computed, type CSSProperties } from 'vue'
import type { MixSegmentMask } from '@renderer/composables/mixtape/gainEnvelopeEditorTypes'
import type {
  TrackEnvelopePreviewLine,
  TrackStemPreviewRow
} from '@renderer/composables/mixtape/useMixtapeEnvelopePreview'
import type { TimelineTrackLayout } from '@renderer/composables/mixtape/types'

const props = defineProps<{
  active: string
  item: TimelineTrackLayout
  lines: TrackEnvelopePreviewLine[]
  loopBlocks: Array<{
    key: string
    kind: 'source' | 'repeat'
    style: CSSProperties
  }>
  muteSegments: MixSegmentMask[]
  showStemRows: boolean
  stemRows: TrackStemPreviewRow[]
  trackStyle: CSSProperties
}>()
const orderedLines = computed(() =>
  [...props.lines].sort(
    (a, b) =>
      Number(a.key === props.active) - Number(b.key === props.active) ||
      Number(b.neutral) - Number(a.neutral)
  )
)
</script>

<template>
  <div
    class="timeline-envelope-preview__track"
    :class="{ 'is-stem-mode': showStemRows }"
    :style="trackStyle"
  >
    <div v-if="loopBlocks.length" class="timeline-envelope-preview__loop-blocks">
      <div
        v-for="block in loopBlocks"
        :key="`envelope-preview-loop-${item.track.id}-${block.key}`"
        class="timeline-envelope-preview__loop-block"
        :class="`timeline-envelope-preview__loop-block--${block.kind}`"
        :style="block.style"
      ></div>
    </div>
    <div v-if="showStemRows" class="timeline-envelope-preview__stem-grid">
      <div
        v-for="row in stemRows"
        :key="`envelope-preview-stem-row-${item.track.id}-${row.key}`"
        class="timeline-envelope-preview__stem-row"
        :class="{ 'is-active': row.key === active }"
        :style="{ '--stem-ink': `var(--mixtape-preview-${row.key})` }"
      >
        <div class="timeline-envelope-preview__stem-mute-segments">
          <div
            v-for="segment in row.muteSegments"
            :key="`envelope-preview-stem-segment-${item.track.id}-${row.key}-${segment.key}`"
            class="timeline-envelope-preview__stem-mute-segment"
            :style="{
              left: `${segment.left}%`,
              width: `${segment.width}%`
            }"
          ></div>
        </div>
      </div>
    </div>
    <div class="timeline-envelope-preview__mute-segments">
      <div
        v-for="segment in muteSegments"
        :key="`envelope-preview-mute-${item.track.id}-${segment.key}`"
        class="timeline-envelope-preview__mute-segment"
        :style="{
          left: `${segment.left}%`,
          width: `${segment.width}%`
        }"
      ></div>
    </div>
    <svg
      class="timeline-envelope-preview__track-svg"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
    >
      <polyline
        v-for="line in orderedLines"
        :key="line.key"
        class="timeline-envelope-preview__line"
        :class="{ 'is-active': line.key === active, 'is-neutral': line.neutral }"
        :points="line.points"
        :style="{ stroke: line.color }"
      ></polyline>
    </svg>
  </div>
</template>

<style scoped lang="scss">
.timeline-envelope-preview__track {
  position: absolute;
  top: 1px;
  bottom: 1px;
  min-width: 1px;
  border-radius: 3px;
  background: var(--mixtape-preview-clip);
  box-shadow: inset 0 0 0 1px var(--mixtape-preview-divider);
  overflow: hidden;
}

.timeline-envelope-preview__track.is-stem-mode {
  background: var(--waveform-bg);
}

.timeline-envelope-preview__loop-blocks,
.timeline-envelope-preview__stem-mute-segments,
.timeline-envelope-preview__mute-segments {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.timeline-envelope-preview__loop-blocks,
.timeline-envelope-preview__mute-segments {
  z-index: 1;
}

.timeline-envelope-preview__loop-block,
.timeline-envelope-preview__stem-mute-segment,
.timeline-envelope-preview__mute-segment {
  position: absolute;
  inset-block: 0;
}

.timeline-envelope-preview__loop-block--source {
  background: var(--mixtape-loop-overview-source-bg);
  box-shadow: inset 0 0 0 1px var(--mixtape-loop-overview-source-border);
}

.timeline-envelope-preview__loop-block--repeat {
  background: var(--mixtape-preview-loop-pattern);
}

.timeline-envelope-preview__mute-segment {
  background: color-mix(in srgb, var(--danger-text) 24%, transparent);
}

.timeline-envelope-preview__stem-grid {
  position: absolute;
  inset: 1px;
  display: grid;
  grid-auto-rows: 1fr;
  gap: 1px;
}

.timeline-envelope-preview__stem-row {
  position: relative;
  min-height: 0;
  background: color-mix(in srgb, var(--stem-ink) 15%, var(--mixtape-preview-clip));
  box-shadow: inset 2px 0 var(--stem-ink);
}

.timeline-envelope-preview__stem-row.is-active {
  background: color-mix(in srgb, var(--stem-ink) 32%, var(--mixtape-preview-clip));
}

.timeline-envelope-preview__stem-mute-segment {
  background: repeating-linear-gradient(
    135deg,
    var(--mixtape-preview-divider) 0 1px,
    var(--waveform-bg) 1px 4px
  );
}

.timeline-envelope-preview__track-svg {
  position: absolute;
  inset: 0;
  z-index: 2;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
}

.timeline-envelope-preview__line {
  fill: none;
  stroke-width: 1.25px;
  vector-effect: non-scaling-stroke;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.85;
}

.timeline-envelope-preview__line.is-neutral {
  opacity: 0.32;
}

.timeline-envelope-preview__line.is-active {
  stroke-width: 1.9px;
  opacity: 1;
}
</style>
