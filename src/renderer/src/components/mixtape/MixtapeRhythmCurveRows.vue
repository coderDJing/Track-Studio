<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { rhythmFields } from '@shared/mixtapeRhythmFx'
import { buildPumpPoints, noiseCurvePoints } from '@renderer/composables/mixtape/timelineRhythmFx'
import type { TimelineTrackLayout } from '@renderer/composables/mixtape/types'
import type { TransitionRange } from '@renderer/composables/mixtape/transitionPresets'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{ item: TimelineTrackLayout; range: TransitionRange; beats: number[] }>()
defineEmits<{ edit: [] }>()
const { t } = useI18n()
const rows = computed(() =>
  rhythmFields.flatMap((field) => {
    const start = props.range.start - props.item.startSec,
      end = props.range.end - props.item.startSec
    const ranges = (props.item.track[field] ?? []).filter(
      (r) => r.endSec > start && r.startSec < end
    )
    if (!ranges.length) return []
    const beat = 60 / (props.item.track.bpm || 120)
    const grid = props.beats.map((t) => t - props.item.startSec)
    const paths = ranges.map((range) => {
      const points =
        field === 'pumpRanges' ? buildPumpPoints([range], grid, beat) : noiseCurvePoints(range)
      return points
        .map(
          (p) =>
            (((p.sec - start) / (end - start)) * 100).toFixed(4) +
            ',' +
            (12 - 10 * p.gain).toFixed(3)
        )
        .join(' ')
    })
    return [{ field, paths }]
  })
)
function onRowKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (!['ArrowUp', 'ArrowDown', '[', ']'].includes(event.key)) return
  const host = (event.currentTarget as HTMLElement | null)?.parentElement
  const buttons = host ? [...host.querySelectorAll<HTMLButtonElement>('button.rhythm-row')] : []
  if (buttons.length < 2) return
  const idx = buttons.indexOf(event.currentTarget as HTMLButtonElement)
  const forward = event.key === 'ArrowDown' || event.key === ']'
  const next = buttons[(idx + (forward ? 1 : -1) + buttons.length) % buttons.length]
  if (!next || next === event.currentTarget) return
  event.preventDefault()
  event.stopPropagation()
  next.focus({ preventScroll: true })
}
</script>
<template>
  <BubbleBoxTrigger
    v-for="row in rows"
    :key="row.field"
    tag="button"
    type="button"
    class="rhythm-row"
    :title="`${t('mixtape.rhythmFx.' + row.field + 'Hint')} (${row.paths.length}×)`"
    :aria-label="
      t('mixtape.rhythmFx.' + row.field) + ' · ' + t('mixtape.rhythmFx.' + row.field + 'Hint')
    "
    @keydown="onRowKeydown"
    @click="$emit('edit')"
  >
    <span>{{ t('mixtape.rhythmFx.' + row.field) }}</span>
    <svg viewBox="0 0 100 14" preserveAspectRatio="none" aria-hidden="true">
      <polyline v-for="(path, i) in row.paths" :key="i" :points="path" />
    </svg>
  </BubbleBoxTrigger>
</template>
<style scoped>
.rhythm-row {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 0;
  height: 19px;
  cursor: pointer;
  font: inherit;
  color: var(--text-weak);
  border: 0;
  background: transparent;
}
.rhythm-row:hover,
.rhythm-row:focus-visible {
  color: var(--text);
}
.rhythm-row:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.rhythm-row span {
  width: 52px;
  box-sizing: border-box;
  flex: none;
  text-align: right;
  padding-right: 8px;
  font-size: 10px;
}
.rhythm-row svg {
  flex: 1;
  min-width: 0;
  height: 100%;
  background: var(--waveform-bg);
  border-bottom: 1px solid var(--mixtape-panel-border-soft);
}
polyline {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.25;
  vector-effect: non-scaling-stroke;
}
</style>
