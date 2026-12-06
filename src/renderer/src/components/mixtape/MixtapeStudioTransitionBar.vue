<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { TIMELINE_SIDE_PADDING_PX } from '../../composables/mixtape/constants'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import type { MixtapeTrack } from '../../composables/mixtape/types'

const props = defineProps<{
  rows: TransitionDirectoryRow[]
  active: TransitionDirectoryRow | null
  scale: number
  scrollLeft: number
  viewportWidth: number
  titleOf: (track: MixtapeTrack) => string
}>()
const emit = defineEmits<{
  select: [row: TransitionDirectoryRow]
  audition: [row: TransitionDirectoryRow]
}>()
const { t } = useI18n()
const visible = computed(() =>
  props.rows.flatMap((row, index) => {
    const left = TIMELINE_SIDE_PADDING_PX + row.start * props.scale - props.scrollLeft
    const end = TIMELINE_SIDE_PADDING_PX + row.end * props.scale - props.scrollLeft
    if (end <= 0 || left >= props.viewportWidth) return []
    const clampedLeft = Math.max(0, left)
    return [
      {
        row,
        index,
        left: clampedLeft,
        width: Math.max(14, Math.min(props.viewportWidth, end) - clampedLeft),
        names: row.items.map(({ track }) => props.titleOf(track)).join(' → ')
      }
    ]
  })
)
</script>

<template>
  <div class="studio-transition-bar" :aria-label="t('mixtape.studio.transitions')">
    <span
      v-for="{ row, index, left, width, names } in visible"
      :key="row.start"
      class="studio-transition-anchor"
      :style="{ left: left + 'px', width: width + 'px' }"
    >
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="studio-transition-button"
        :class="{ 'is-compatible': row.compatible, 'is-compact': width < 40 }"
        :title="t('mixtape.studio.editTransitionNamed', { number: index + 1, names })"
        :aria-label="t('mixtape.studio.editTransitionNamed', { number: index + 1, names })"
        :aria-pressed="active === row"
        @click="emit('select', row)"
        @dblclick="emit('audition', row)"
      >
        <svg class="studio-transition-edit-icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m3 11-.7 2.7L5 13l7.5-7.5-2-2L3 11zm6-6 2 2" />
        </svg>
        <span v-if="width >= 40" class="studio-transition-number">
          {{
            width >= 74 ? t('mixtape.studio.transitionNumber', { number: index + 1 }) : index + 1
          }}
        </span>
        <span v-if="width >= 160" class="studio-transition-names">{{ names }}</span>
      </bubbleBoxTrigger>
    </span>
  </div>
</template>

<style scoped>
.studio-transition-bar {
  position: relative;
  height: var(--studio-transition-height);
  flex: none;
  overflow: hidden;
  background: var(--bg-elev);
  box-shadow: inset 0 -1px var(--border);
}
.studio-transition-anchor {
  position: absolute;
  inset-block: 2px 3px;
}
.studio-transition-button {
  --transition-color: var(--studio-amber);
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  height: 100%;
  overflow: hidden;
  padding: 0 3px;
  color: var(--text);
  border: 1px solid var(--transition-color);
  border-radius: 3px;
  background: color-mix(in srgb, var(--transition-color) 35%, var(--bg-elev));
  font-size: 10px;
  cursor: pointer;
}
.studio-transition-button.is-compatible {
  --transition-color: var(--studio-sample);
}
.studio-transition-button.is-compact {
  padding-inline: 1px;
}
.studio-transition-button:hover {
  background: color-mix(in srgb, var(--transition-color) 50%, var(--bg-elev));
}
.studio-transition-button:focus-visible {
  outline: 1px solid var(--text);
  outline-offset: -2px;
}
.studio-transition-button[aria-pressed='true'] {
  box-shadow: inset 0 0 0 1px var(--text);
}
.studio-transition-edit-icon {
  flex: none;
  width: 10px;
  height: 10px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.studio-transition-number {
  flex: none;
  font-weight: 600;
  white-space: nowrap;
}
.studio-transition-names {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
