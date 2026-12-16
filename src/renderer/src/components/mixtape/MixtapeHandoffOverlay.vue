<script setup lang="ts">
import { computed, ref, watchPostEffect } from 'vue'
import { formatTransitionTime } from '@shared/playerTime'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import MixtapeTransitionEdge from './MixtapeTransitionEdge.vue'
import { studioLaneStride } from '../../composables/mixtape/studioTimelineGeometry'
import { LANE_PADDING_TOP } from '../../composables/mixtape/constants'
import MixtapeFxOverview from './MixtapeFxOverview.vue'
import MixtapeFxDropZone from './MixtapeFxDropZone.vue'
import MixtapeVstBlock from './MixtapeVstBlock.vue'
import MixtapeVstCurve from './MixtapeVstCurve.vue'
import MixtapeFxEnvelope from './MixtapeFxEnvelope.vue'
import MixtapeStudioFxBlocks from './MixtapeStudioFxBlocks.vue'
import MixtapeSwapHandle from './MixtapeSwapHandle.vue'
const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  ui: ReturnType<typeof useMixtapePageUi>
  studio: ReturnType<typeof useMixtapeStudioUi>
  loopPosition?: { left: string; width: string }
}>()
const compactFx = computed(
  () => props.studio.dockCollapsed.value && !props.studio.fxRecorder.active.value
)
const blocks = computed(() => (compactFx.value ? undefined : props.studio.trackFx.state.value))
const overview = computed(
  () =>
    !blocks.value &&
    (!props.studio.studioTransition.value || compactFx.value) &&
    (props.mix.display.showTrackFx.value || props.mix.display.showTransitionFx.value) &&
    !props.studio.recorder.armed.value &&
    !props.studio.inputRecorder.active.value &&
    (props.ui.selectedMixParam.value === 'position' ||
      (compactFx.value && props.studio.studioCategory.value === 'effects'))
)
const fxStack = computed(() => {
  const height = props.mix.laneHeight.value
  const stride = blocks.value?.stride ?? 21
  const header = blocks.value ? 20 : 29
  // Keep the song header, the source waveform and the automation lane usable.
  const limit = Math.max(1, Math.min(6, Math.floor((height - header - 68) / stride)))
  return { limit, style: { maxHeight: limit * stride + 'px' } }
})
const blockLane = ref<HTMLElement>()
watchPostEffect(() => {
  const lane = blockLane.value
  const fx = blocks.value
  if (!lane || !fx) return
  const row = fx.strips.find((s) => s.block.id === fx.selected?.id)
  if (!row) return
  const top = row.lane * fx.stride
  const visible = Math.min(lane.clientHeight, fxStack.value.limit * fx.stride)
  if (top < lane.scrollTop) lane.scrollTop = top
  else if (top + fx.stride > lane.scrollTop + visible) lane.scrollTop = top + fx.stride - visible
})
const row = props.studio.studioTransition,
  guide = props.mix.phraseGuide
const fxGrid = computed(() => {
  const pair = row.value
  if (
    compactFx.value ||
    !pair ||
    pair.items.length !== 2 ||
    props.studio.studioCategory.value !== 'effects'
  )
    return
  const start = Math.max(...pair.items.map((i) => i.startSec))
  const end = Math.min(
    ...pair.items.map((i) => i.startSec + props.mix.resolveTrackDurationSeconds(i.track))
  )
  if (end <= start) return
  return {
    start,
    end,
    clock: transitionMusicalClock(pair.items[0], props.mix.resolveTrackSourceDurationSeconds)
  }
})
const envelope = computed(() => {
  const fx = blocks.value
  const grid = fx?.grid ?? fxGrid.value
  const controls = fx?.controls ?? props.studio.transitionEffects.value
  const item = (fx?.row ?? row.value)?.items[0]
  if (!grid || !controls || !item) return
  const height = props.mix.laneHeight.value
  const rack = fx && props.studio.trackFx.vst.visible.value ? props.studio.trackFx.vst : undefined
  const rows = fx ? Math.max(-1, ...fx.strips.map((s) => s.lane)) + 1 : controls.active.length
  // Even at the 68px deck minimum, keep the 20px title and an editable
  // automation line. Only reserve a strip if this insert actually has a block.
  const header = rack
    ? rack.block.value
      ? 35
      : 20
    : (fx ? 20 : 29) + Math.min(rows, fxStack.value.limit) * (fx?.stride ?? 21)
  // At the shortest deck height, use the space over the phrase strip
  // instead of dropping the envelope when a block row is present.
  const available = height - header
  const margin = rack
    ? Math.min(29, Math.max(11, available - 40))
    : Math.min(29, Math.max(11, available - 24))
  const space = available - margin
  if (space < (rack ? 20 : 14)) return
  const top = LANE_PADDING_TOP + studioLaneStride(height) * item.laneIndex + header + 6
  return { grid, controls, style: { top: top + 'px', height: space + 'px' } }
})
const locked = computed(() => !!row.value && props.studio.isStudioPairLocked(row.value))
const busy = computed(
  () => locked.value || props.studio.presetBusy.value || props.ui.savingPositionLock.value
)
const slideReadout = computed(() => {
  const s = props.studio.slide.preview.value
  if (s?.start === undefined || s?.end === undefined || !(s.end > s.start)) return ''
  return `${formatTransitionTime(s.start)} – ${formatTransitionTime(s.end)} · ${(s.end - s.start).toFixed(1)}s`
})
</script>
<template>
  <div
    v-if="overview || blocks || row || guide || studio.slide.preview.value || loopPosition"
    class="studio-transition-visual"
  >
    <MixtapeFxOverview v-if="overview" :mix="mix" :studio="studio" />
    <div
      v-if="blocks && !studio.trackFx.vst.visible.value && blocks.strips.length"
      ref="blockLane"
      class="track-blocks"
      :style="[blocks.style, fxStack.style, ui.audition.markRange(blocks.row)]"
    >
      <MixtapeStudioFxBlocks
        v-for="strip in blocks.strips"
        :key="strip.block.id"
        :data-block="strip.block.id"
        :class="{ 'track-block-active': blocks.selected?.id === strip.block.id }"
        :style="{ top: strip.lane * blocks.stride + 'px', height: blocks.stride - 1 + 'px' }"
        :controls="strip.control"
        :grid="blocks.grid"
        :scale="mix.resolveSampleTimelineScale()"
        :disabled="studio.presetBusy.value || studio.fxRecorder.active.value"
      />
    </div>
    <div
      v-if="envelope"
      class="fx-automation"
      :style="[envelope.style, ui.audition.markRange(envelope.grid)]"
    >
      <MixtapeVstBlock
        v-if="blocks && studio.trackFx.vst.visible.value && studio.trackFx.vst.block.value"
        :model="studio.trackFx.vst"
        :disabled="studio.fxRecorder.active.value"
        overlay
      />
      <MixtapeVstCurve
        v-if="blocks && studio.trackFx.vst.visible.value && studio.trackFx.vst.param.value"
        :model="studio.trackFx.vst"
        :recording="studio.fxRecorder.active.value"
        overlay
      />
      <MixtapeFxEnvelope
        v-else-if="!studio.trackFx.vst.visible.value"
        :key="blocks?.selected?.id ?? envelope.controls.selected"
        :grid="envelope.grid"
        :controls="envelope.controls"
        :disabled="busy || studio.fxRecorder.active.value"
        :take="studio.fxRecorder.take.value"
        :secondary="studio.fxRecorder.secondary.value"
        :scale="mix.resolveSampleTimelineScale()"
      />
    </div>
    <MixtapeFxDropZone
      v-if="studio.fxDrag.pointer.value && blocks && !blocks.controls.busy"
      :grid="blocks.grid"
      :source="studio.fxDrag"
      :controls="blocks.controls"
      :bars="studio.trackFx.bars.value"
      :style="[blocks.style, ui.audition.markRange(blocks.grid)]"
    />
    <MixtapeFxDropZone
      v-else-if="studio.fxDrag.pointer.value && fxGrid && studio.transitionEffects.value && !busy"
      :grid="fxGrid"
      :source="studio.fxDrag"
      :controls="studio.transitionEffects.value"
      :style="ui.audition.markRange(fxGrid)"
    />
    <i v-if="loopPosition" class="loop-guides" aria-hidden="true" :style="loopPosition" />
    <div
      v-if="row"
      class="studio-selected-transition"
      :class="{ 'is-locked': locked, 'is-independent': studio.tempo.independent(row) }"
      :style="ui.audition.markRange(row)"
    >
      <MixtapeTransitionEdge
        v-for="edge in ['start', 'end'] as const"
        :key="edge"
        :edge="edge"
        :row="row"
        :locked="locked"
        :disabled="busy"
        :scale="mix.resolveSampleTimelineScale()"
        :duration-of="mix.resolveTrackDurationSeconds"
        :source-duration-of="mix.resolveTrackSourceDurationSeconds"
        @resize="studio.resizeStudioTransition"
      />
      <MixtapeStudioFxBlocks
        v-if="fxGrid && studio.transitionEffects.value"
        :key="JSON.stringify(row.items.map((i) => i.track.id))"
        :controls="studio.transitionEffects.value"
        :max-rows="fxStack.limit"
        :disabled="busy || studio.fxRecorder.active.value"
        :grid="fxGrid"
        :scale="mix.resolveSampleTimelineScale()"
        :style="{
          ...fxStack.style,
          top: 26 + studioLaneStride(mix.laneHeight.value) * row.items[0].laneIndex + 'px',
          left: (fxGrid.start - row.start) * mix.resolveSampleTimelineScale() + 'px',
          width: (fxGrid.end - fxGrid.start) * mix.resolveSampleTimelineScale() + 'px'
        }"
        :solo="ui.audition.soloEffect.value"
        @hold="ui.audition.holdSolo(row, $event)"
        @release="ui.audition.releaseSolo()"
      />
      <MixtapeSwapHandle
        v-else-if="studio.activeSwap.value && studio.handoff.value"
        :key="studio.activeSwap.value.param + ':' + row.items.map((i) => i.track.id).join(':')"
        :swap="studio.activeSwap.value"
        :model="studio.handoff.value"
        :start="row.start"
        :scale="mix.resolveSampleTimelineScale()"
        :disabled="busy"
        @preview="studio.previewSwap"
        @change="studio.applySwap"
      />
    </div>
    <div
      v-if="
        studio.slide.preview.value?.start !== undefined &&
        studio.slide.preview.value?.end !== undefined
      "
      class="slide-preview"
      :style="
        ui.audition.markRange({
          start: studio.slide.preview.value.start,
          end: studio.slide.preview.value.end
        })
      "
    >
      <span v-if="slideReadout" class="slide-preview__badge">{{ slideReadout }}</span>
    </div>
    <div
      v-if="guide"
      class="phrase-guide"
      :style="ui.audition.markRange({ start: guide.time, end: guide.time })"
    >
      <span>{{ guide.from }} · {{ guide.to }}</span>
    </div>
  </div>
</template>
<style scoped>
.fx-automation {
  position: absolute;
  pointer-events: none;
  z-index: 1;
}
.track-blocks {
  position: absolute;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: thin;
  --studio-transition: var(--studio-amber);
}
.track-blocks .fx-blocks {
  max-height: none;
  overflow: visible;
}
.track-blocks :deep(.fx-row) {
  height: 100%;
}
.track-block-active :deep(.fx-block) {
  box-shadow: inset 0 0 0 1px var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 38%, var(--bg-elev));
}
.studio-transition-visual {
  position: absolute;
  inset: 0;
  z-index: 7;
  overflow: hidden;
  pointer-events: none;
}

.loop-guides {
  position: absolute;
  top: var(--studio-row-inset);
  height: calc(
    var(--studio-sample-offset) - var(--studio-row-inset) + var(--studio-sample-area) -
      var(--studio-lane-gap)
  );
  box-sizing: border-box;
  border-inline: 1px dashed var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 9%, transparent);
}

.studio-selected-transition {
  position: absolute;
  box-sizing: border-box;
  top: var(--studio-row-inset);
  height: calc(var(--studio-sample-offset) - var(--studio-row-inset) - var(--studio-lane-gap));
  border: 2px solid var(--studio-transition);
  border-radius: 3px;
}

.studio-selected-transition::before,
.studio-selected-transition::after {
  position: absolute;
  inset-block: -1px;
  width: 100vw;
  background: color-mix(in srgb, var(--waveform-bg) 42%, transparent);
  content: '';
}
.studio-selected-transition.is-independent {
  --studio-transition: var(--danger-text);
}
.studio-selected-transition.is-locked {
  --studio-transition: var(--studio-sample);
}

.studio-selected-transition::before {
  right: calc(100% + 1px);
}

.studio-selected-transition::after {
  left: calc(100% + 1px);
}

.slide-preview {
  position: absolute;
  inset-block: var(--studio-row-inset) 0;
  border: 2px dashed var(--studio-transition);
  background: color-mix(in srgb, var(--studio-transition) 10%, transparent);
  pointer-events: none;
}
.slide-preview__badge {
  position: absolute;
  top: 3px;
  left: 4px;
  padding: 2px 6px;
  white-space: nowrap;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--studio-transition);
  border-radius: 2px;
}
.phrase-guide {
  position: absolute;
  top: var(--studio-row-inset);
  bottom: 0;
  border-left: 2px dashed var(--studio-transition);
  z-index: 2;
}
.phrase-guide span {
  position: absolute;
  top: 22px;
  left: 3px;
  padding: 2px 5px;
  white-space: nowrap;
  font-size: 10px;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--studio-transition);
  border-radius: 2px;
}
</style>
