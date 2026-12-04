<script setup lang="ts">
import { computed, reactive, watch, nextTick } from 'vue'
import type { MixtapeTrack } from '@renderer/composables/mixtape/types'
import type { useMixtapePageUi } from '@renderer/composables/mixtape/useMixtapePageUi'
import MixtapePanelSplitter from './MixtapePanelSplitter.vue'
import MixtapeHarmonicOrder from './MixtapeHarmonicOrder.vue'
import MixtapeTransitionDirectory from './MixtapeTransitionDirectory.vue'

const { ui } = defineProps<{
  ui: ReturnType<typeof useMixtapePageUi>
  titleOf: (track: MixtapeTrack) => string
}>()

const panel = computed(() =>
  ui.directoryOpen.value ? 'directory' : ui.harmonicOrder.visible.value ? 'order' : null
)
const heights = reactive<{ order: number | null; directory: number | null }>({
  order: null,
  directory: null
})
watch(panel, async (panel, previous) => {
  if (panel || !previous) return
  const id = 'mixtape-' + previous
  if (
    !document.activeElement?.closest('#' + id) &&
    document.activeElement?.getAttribute('aria-controls') !== id
  )
    return
  await nextTick()
  if (document.activeElement === document.body)
    document.getElementById('mixtape-' + previous + '-toggle')?.focus({ preventScroll: true })
})
</script>

<template>
  <MixtapePanelSplitter
    v-if="panel"
    :key="panel"
    :controls="'mixtape-' + panel"
    v-model="heights[panel]"
    @close="ui.closePanels"
    v-slot="{ panelStyle }"
  >
    <MixtapeTransitionDirectory
      :style="panelStyle"
      v-if="ui.directoryOpen.value"
      :reviews="ui.reviews"
      :rows="ui.directoryRows.value"
      :current="ui.currentTransition.value"
      :follow="ui.harmonicOrder.followPlayhead.value"
      :can-align="ui.canAlignCues.value"
      :title-of="titleOf"
      @align="ui.handleTitleMenuOpen('mixtape.cueOverlapTitle')"
      @close="ui.closePanels"
      @select="ui.playDirectoryRow"
    />
    <MixtapeHarmonicOrder
      :style="panelStyle"
      v-else
      :tool="ui.harmonicOrder"
      :entrances="ui.entrances.value"
      :reviews="ui.reviews"
      @entrance="ui.playOrderEntrance"
    />
  </MixtapePanelSplitter>
</template>
