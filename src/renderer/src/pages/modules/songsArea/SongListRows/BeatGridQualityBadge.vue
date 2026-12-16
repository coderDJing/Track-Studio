<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { normalizeSongBeatGridQuality } from '@shared/beatGridQuality'
import bubbleBox from '@renderer/components/bubbleBox.vue'
import { resolveBeatGridQualityBadge } from '@renderer/utils/beatGridQualityDisplay'
import { confirmGridReview } from '@renderer/utils/beatGridReview'
import { t } from '@renderer/utils/translate'

const props = defineProps<{ song: ISongInfo }>()
const emit = defineEmits<{ confirmed: [undo: () => void, focusUndo: boolean] }>()
const badge = computed(() => resolveBeatGridQualityBadge(props.song))
const anchor = ref<HTMLButtonElement>()

function confirm(event: MouseEvent) {
  const quality = normalizeSongBeatGridQuality(props.song.beatGridQuality)
  if (quality) emit('confirmed', confirmGridReview(props.song, quality), event.detail === 0)
}
</script>

<template>
  <template v-if="badge">
    <button
      ref="anchor"
      type="button"
      class="beat-grid-quality-badge"
      :aria-label="badge.detailText + ' · ' + t('tracks.gridReviewHint')"
      @pointerdown.stop
      @mousedown.stop
      @touchstart.stop
      @keydown.stop
      @dblclick.stop
      @click.stop="confirm($event)"
    >
      <span class="beat-grid-quality-dot" />
    </button>
    <bubbleBox :dom="anchor" :title="badge.detailText">
      <div>{{ badge.detailText }}</div>
      <div>{{ t('tracks.gridReviewHint') }}</div>
    </bubbleBox>
  </template>
</template>

<style scoped lang="scss">
.beat-grid-quality-badge {
  flex: 0 0 auto;
  display: inline-grid;
  place-items: center;
  margin-left: auto;
  padding: 0;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  cursor: pointer;

  &:hover {
    background: var(--hover);
  }

  &:focus-visible {
    outline: 1px solid var(--text);
    outline-offset: -1px;
  }
}

.beat-grid-quality-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--beat-grid-quality-dot);
  box-shadow: 0 0 0 3px var(--beat-grid-quality-dot-halo);
}
</style>
