<script setup lang="ts">
import type { useStudioSampleFx } from '../../composables/mixtape/useStudioSampleFx'
import MixtapeVstBlock from './MixtapeVstBlock.vue'
import MixtapeVstCurve from './MixtapeVstCurve.vue'
import MixtapeFxEnvelope from './MixtapeFxEnvelope.vue'
import MixtapeStudioFxBlocks from './MixtapeStudioFxBlocks.vue'
import MixtapeFxDropZone from './MixtapeFxDropZone.vue'
type FxPanel = ReturnType<typeof useStudioSampleFx>
defineProps<{
  fxPanel: FxPanel
  fxSample: NonNullable<FxPanel['state']['value']>
  busy: boolean
  pxPerSec: number
}>()
</script>
<template>
  <div v-if="fxPanel.vst.visible.value" class="sample-fx-envelope plugin" @keydown.stop>
    <MixtapeVstBlock
      v-if="fxPanel.vst.block.value"
      :model="fxPanel.vst"
      :disabled="busy || fxPanel.recorder.active.value"
      overlay
    />
    <MixtapeVstCurve
      v-if="fxPanel.vst.param.value"
      :model="fxPanel.vst"
      :recording="fxPanel.recorder.active.value"
      overlay
    />
  </div>
  <template v-else>
    <template v-if="fxSample.strips.length > 1">
      <MixtapeStudioFxBlocks
        v-for="strip in fxSample.strips"
        :key="strip.key"
        class="sample-fx-strip separate"
        :class="{ chosen: strip.key === fxSample.selectedKey }"
        :data-sample-block="strip.key"
        :controls="strip.control"
        :grid="fxSample.grid"
        :scale="pxPerSec"
        :disabled="busy || fxPanel.recorder.active.value"
        sample
        @pointerdown.capture="strip.key !== fxSample.selectedKey && fxSample.choose(strip.key)"
        @keydown.stop
        @contextmenu.stop
      />
    </template>
    <MixtapeStudioFxBlocks
      v-else
      class="sample-fx-strip"
      :controls="fxSample.controls"
      :grid="fxSample.grid"
      :scale="pxPerSec"
      :disabled="busy || fxPanel.recorder.active.value"
      :max-rows="1"
      sample
      @keydown.stop
      @contextmenu.stop
    />
    <div class="sample-fx-envelope" @keydown.stop>
      <MixtapeFxEnvelope
        :grid="fxSample.grid"
        :controls="fxSample.controls"
        :disabled="busy || fxPanel.recorder.active.value"
        :take="fxPanel.recorder.take.value"
        :secondary="fxPanel.recorder.secondary.value"
        :scale="pxPerSec"
      />
    </div>
    <MixtapeFxDropZone
      v-if="fxPanel.drag.pointer.value"
      class="sample-fx-target"
      sample
      :source="fxPanel.drag"
      :controls="fxSample.controls"
      :grid="fxSample.grid"
    />
  </template>
</template>
<style scoped>
.fx-blocks.sample-fx-strip {
  top: 13px;
  max-height: 20px;
  z-index: 5;
  --studio-transition: var(--studio-amber);
}
.separate {
  pointer-events: none;
}
.separate:not(.chosen) :deep(.fx-block) {
  opacity: 0.66;
  transition: opacity 0.12s ease;
}
.separate:not(.chosen) :deep(.fx-block:hover) {
  opacity: 0.96;
}
.separate:not(.chosen) :deep(.fx-block.focused) {
  outline: none;
}
.separate.chosen {
  z-index: 6;
}
.separate.chosen :deep(.fx-block) {
  border-color: var(--studio-amber);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--studio-amber) 38%, transparent);
}
.sample-fx-envelope {
  position: absolute;
  inset: 40px 0 7px;
  z-index: 4;
  pointer-events: none;
}
.sample-fx-envelope.plugin {
  top: 34px;
  bottom: 6px;
}
.fx-drop-zone.sample-fx-target {
  inset: 0;
  height: 100%;
}
</style>
