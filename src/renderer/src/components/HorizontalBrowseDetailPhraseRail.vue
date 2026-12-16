<script setup lang="ts">
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { VisibleDetailPhraseSegment } from '@renderer/composables/horizontalBrowse/horizontalBrowseDetailPhraseRail'
import { formatPlayerTime } from '@shared/playerTime'

const props = defineProps<{
  segments: readonly VisibleDetailPhraseSegment[]
  direction: 'up' | 'down'
}>()

const resolveTooltip = (segment: VisibleDetailPhraseSegment) => {
  const range = `${formatPlayerTime(segment.startSec)} - ${formatPlayerTime(segment.endSec)}`
  const base = `${segment.name} · ${range}`
  return segment.fillStartSec !== null
    ? `${base} · Fill ${formatPlayerTime(segment.fillStartSec)}`
    : base
}
</script>

<template>
  <div
    class="detail-phrase-rail"
    :class="`detail-phrase-rail--${props.direction}`"
    @pointerdown.stop
  >
    <bubbleBoxTrigger
      v-for="segment in props.segments"
      :key="segment.key"
      tag="div"
      class="detail-phrase-rail__segment"
      :title="resolveTooltip(segment)"
      :aria-label="resolveTooltip(segment)"
      :class="[
        `detail-phrase-rail__segment--${segment.kind}`,
        {
          'detail-phrase-rail__segment--active': segment.active,
          'detail-phrase-rail__segment--clipped-left': segment.clippedLeft,
          'detail-phrase-rail__segment--clipped-right': segment.clippedRight
        }
      ]"
      :style="{
        left: `${segment.leftPct}%`,
        width: `${segment.widthPct}%`,
        '--structure-strength': String(segment.strength)
      }"
    >
      <span
        v-if="segment.fillLeftPct !== null && segment.fillWidthPct !== null"
        class="detail-phrase-rail__fill"
        :class="{ 'detail-phrase-rail__fill--clipped-left': segment.fillClippedLeft }"
        :style="{
          left: `${segment.fillLeftPct}%`,
          width: `${segment.fillWidthPct}%`
        }"
        aria-hidden="true"
      ></span>
      <span class="detail-phrase-rail__label">
        {{ segment.name }}
      </span>
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
@use '../styles/structurePalette' as palette;

.detail-phrase-rail {
  @include palette.dark;
  position: relative;
  flex: 0 0 var(--detail-phrase-rail-height, 12px);
  width: 100%;
  height: var(--detail-phrase-rail-height, 12px);
  overflow: hidden;
  background: color-mix(in srgb, var(--shell-waveform-bg, var(--waveform-bg)) 88%, var(--border));
  pointer-events: auto;
  user-select: none;
  z-index: 4;
}

.detail-phrase-rail--up {
  border-bottom: 1px solid color-mix(in srgb, var(--border) 72%, transparent);
}

.detail-phrase-rail--down {
  border-top: 1px solid color-mix(in srgb, var(--border) 72%, transparent);
}

.detail-phrase-rail__segment {
  position: absolute;
  top: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  min-width: 0;
  padding-inline: 4px;
  box-sizing: border-box;
  container-type: inline-size;
  overflow: hidden;
  --segment-bg: var(--structure-groove);
  box-shadow:
    inset 1px 0 0 rgba(255, 255, 255, 0.44),
    inset -1px 0 0 rgba(0, 0, 0, 0.24);
}

.detail-phrase-rail__segment::before {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--segment-bg);
  opacity: max(0.68, var(--structure-strength, 0.72));
  pointer-events: none;
}

.detail-phrase-rail__segment--clipped-left {
  box-shadow: inset -1px 0 0 rgba(0, 0, 0, 0.24);
}

.detail-phrase-rail__segment--clipped-right {
  box-shadow: inset 1px 0 0 rgba(255, 255, 255, 0.44);
}

.detail-phrase-rail__segment--clipped-left.detail-phrase-rail__segment--clipped-right {
  box-shadow: none;
}

.detail-phrase-rail__segment--active::before {
  opacity: min(1, calc(max(0.68, var(--structure-strength, 0.72)) + 0.18));
}

.detail-phrase-rail__label {
  position: relative;
  z-index: 1;
  display: block;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  color: rgba(12, 18, 28, 0.94);
  font-size: var(--detail-phrase-rail-font-size, 8.5px);
  font-weight: 800;
  line-height: 1;
  letter-spacing: 0.1px;
  text-overflow: ellipsis;
  text-shadow: 0 1px 1px rgba(255, 255, 255, 0.28);
  white-space: nowrap;
  pointer-events: none;
}

@container (width < 26px) {
  .detail-phrase-rail__label {
    visibility: hidden;
  }
}

@container (width < 46px) {
  .detail-phrase-rail__label {
    font-size: 7.5px;
    letter-spacing: -0.2px;
  }
}

.detail-phrase-rail__fill {
  box-sizing: border-box;
  position: absolute;
  top: 0;
  bottom: 0;
  border-inline-start: 1px solid var(--structure-fill);
  background: repeating-linear-gradient(135deg, transparent 0 2px, var(--structure-fill) 2px 3px);
  pointer-events: none;
}

.detail-phrase-rail__fill--clipped-left {
  border-inline-start: 0;
}

.detail-phrase-rail__segment--intro {
  --segment-bg: var(--structure-intro);
}

.detail-phrase-rail__segment--body,
.detail-phrase-rail__segment--groove {
  --segment-bg: var(--structure-groove);
}

.detail-phrase-rail__segment--bridge,
.detail-phrase-rail__segment--breakdown {
  --segment-bg: var(--structure-breakdown);
}

.detail-phrase-rail__segment--build {
  --segment-bg: var(--structure-build);
}

.detail-phrase-rail__segment--lift,
.detail-phrase-rail__segment--drop {
  --segment-bg: var(--structure-drop);
}

.detail-phrase-rail__segment--outro {
  --segment-bg: var(--structure-outro);
}

:global(.theme-light .detail-phrase-rail) {
  @include palette.light;
}

:global(.theme-light .detail-phrase-rail__label) {
  color: rgba(12, 18, 28, 0.92);
  text-shadow: 0 1px 1px rgba(255, 255, 255, 0.36);
}
</style>
