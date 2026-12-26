<script setup lang="ts">
import type { DeckCuePreview } from '@renderer/composables/horizontalBrowse/useDeckCuePreview'
import { formatSongHotCueTime } from '@shared/hotCues'
import { t } from '@renderer/utils/translate'
import BubbleBoxTrigger from './bubbleBoxTrigger.vue'

defineProps<{ preview: DeckCuePreview; duration: number }>()

const removalHint = (sec: number, index: number) =>
  t('deckCues.removeAt', { name: `Drop ${index + 1} · ${formatSongHotCueTime(sec)}` })
</script>

<template>
  <div v-if="duration > 0" class="drop-flags">
    <BubbleBoxTrigger
      v-for="(sec, index) in preview.drops"
      :key="sec"
      tag="span"
      class="drop-flag"
      :style="{ left: Math.min(100, (sec * 100) / duration) + '%' }"
      :title="removalHint(sec, index)"
      @pointerdown.stop
      @keydown.stop
    >
      <button
        type="button"
        :disabled="preview.busy"
        :aria-label="removalHint(sec, index)"
        @click.stop="preview.toggleDrop(sec)"
      >
        {{ index + 1 }}
      </button>
    </BubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
.drop-flags {
  position: absolute;
  inset: 0;
  z-index: 12;
  pointer-events: none;
}
.drop-flag {
  display: grid;
  position: absolute;
  bottom: 0;
  pointer-events: auto;
  transform: translateX(-50%);
  &:hover,
  &:focus-within {
    z-index: 1;
  }
}
button {
  background: var(--accent);
  color: var(--shell-active-control-text);
  height: 15px;
  min-width: 15px;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  padding: 0 2px;
  border: 1px solid var(--shell-active-control-text);
  border-radius: 3px;
  cursor: pointer;
  &:hover,
  &:focus-visible {
    outline: 1px solid var(--waveform-playhead-needle);
    background: var(--danger-text);
  }
  &:disabled {
    opacity: 0.65;
    pointer-events: none;
  }
}
</style>
