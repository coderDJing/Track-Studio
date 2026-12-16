<script setup lang="ts">
import { computed, ref, onScopeDispose } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatTransitionTime } from '@shared/playerTime'
import {
  fxDropRange,
  type EffectGrid,
  type createStudioFxDrag
} from '../../composables/mixtape/studioFxDrag'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
const props = defineProps<{
  grid: EffectGrid
  source: ReturnType<typeof createStudioFxDrag>
  controls: StudioTransitionFxControls
  bars?: number
  sample?: boolean
}>()
const zone = ref<HTMLElement>()
const { t } = useI18n()
const pointer = props.source.pointer
const target = computed(() => {
  const p = pointer.value
  const el = zone.value
  if (!el || !p || props.controls.busy) return
  const rect = el.getBoundingClientRect()
  const view = el.parentElement?.getBoundingClientRect()
  if (
    !view ||
    !(rect.width > 0) ||
    p.x < view.left ||
    p.x > view.right ||
    p.y < Math.max(view.top, rect.top) ||
    p.y > Math.min(view.bottom, rect.bottom)
  )
    return
  const ratio = (p.x - rect.left) / rect.width
  if ('plugin' in p) {
    if (!props.sample && !props.controls.insertBlock) return
    const snapped = fxDropRange(props.grid, ratio, p.free)
    if (!snapped) return
    const { start, end } = props.grid
    const at = start + snapped.start * (end - start)
    const range = p.rack.previewInsert(p.plugin.preset, at)
    return range && { ...range, at }
  }
  if (props.sample && props.controls.sampleDrop) {
    const snapped = fxDropRange(props.grid, ratio, p.free)
    return (
      snapped && props.controls.sampleDrop.preview(p.effect, snapped.start, p.preset?.beats ?? 4)
    )
  }
  if (p.preset && props.sample) return ratio >= 0 && ratio <= 1 ? { start: 0, end: 1 } : undefined
  const bars = props.bars && p.preset ? p.preset.beats / 4 : props.bars
  return fxDropRange(props.grid, ratio, p.free, bars)
})
const dropLabel = computed(() => {
  const p = pointer.value
  const range = target.value
  if (!p || !range) return ''
  const title =
    'plugin' in p
      ? p.plugin.name
      : (p.preset?.name ?? t('mixtape.studio.transitionEffects.' + p.effect))
  const gridSpan = props.grid.end - props.grid.start
  if (!(gridSpan > 0)) return title
  const dropStartSec = props.grid.start + range.start * gridSpan
  const dropSpanSec = Math.max(0, (range.end - range.start) * gridSpan)
  return `${title} · ${formatTransitionTime(dropStartSec)} · ${dropSpanSec.toFixed(1)}s`
})

function drop() {
  const p = pointer.value
  const range = target.value
  if (!p || !range) return
  if ('plugin' in p) {
    if ('at' in range && typeof range.at === 'number')
      void p.rack.addFromLibrary(p.plugin, range.at)
    return
  }
  const { controls } = props
  if (controls.sampleDrop) controls.sampleDrop.commit(p.effect, { ...p.preset?.range, ...range })
  else if (controls.insertBlock) controls.insertBlock(p.effect, { ...p.preset?.range, ...range })
  else controls.apply(p.effect, { ...(p.preset?.range ?? controls.ranges[p.effect]), ...range })
}
onScopeDispose(props.source.register(drop))
</script>
<template>
  <div ref="zone" class="fx-drop-zone" :class="{ over: !!target }">
    <div
      v-if="target && pointer"
      class="fx-drop-preview"
      :style="{ left: target.start * 100 + '%', width: (target.end - target.start) * 100 + '%' }"
    >
      <span>{{ dropLabel }}</span>
    </div>
  </div>
</template>
<style scoped>
.fx-drop-zone {
  position: absolute;
  top: var(--studio-row-inset);
  height: calc(var(--studio-sample-offset) - var(--studio-row-inset) - var(--studio-lane-gap));
  z-index: 9;
  outline: 1px dashed var(--studio-amber);
  outline-offset: -1px;
  background: color-mix(in srgb, var(--studio-amber) 8%, transparent);
  pointer-events: none;
}
.over {
  outline-style: solid;
}
.fx-drop-preview {
  position: absolute;
  inset-block: 0;
  box-sizing: border-box;
  background: color-mix(in srgb, var(--studio-amber) 23%, transparent);
  border-inline: 2px solid var(--studio-amber);
}
span {
  position: absolute;
  left: 0;
  top: 1px;
  color: var(--studio-amber);
  background: var(--bg-elev);
  padding: 2px 7px;
  font-size: 11px;
  white-space: nowrap;
}
</style>
