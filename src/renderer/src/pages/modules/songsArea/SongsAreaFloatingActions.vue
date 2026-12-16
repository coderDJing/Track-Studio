<script setup lang="ts">
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import PlaylistAnalysisFloatingButton from './PlaylistAnalysisFloatingButton.vue'
import type { SongsAreaDeckLocateTarget } from './composables/useSongsAreaDeckLocate'

defineProps<{
  deckTargets: SongsAreaDeckLocateTarget[]
  showPlaying: boolean
  analysisVisible: boolean
  analysisPending: boolean
}>()
const emit = defineEmits<{
  locate: [deck: 'top' | 'bottom']
  playing: []
  analyze: []
}>()
</script>

<template>
  <div
    v-if="showPlaying || deckTargets.length || analysisVisible"
    class="songs-area-floating-actions"
    data-native-space-activation
  >
    <PlaylistAnalysisFloatingButton
      v-if="analysisVisible"
      :pending="analysisPending"
      @analyze="emit('analyze')"
    />
    <bubbleBoxTrigger
      v-if="showPlaying"
      tag="button"
      class="songs-area-float-jump"
      type="button"
      :title="t('tracks.locateCurrentSong')"
      :aria-label="t('tracks.locateCurrentSong')"
      @click.stop="emit('playing')"
    >
      <span class="songs-area-float-jump__icon" aria-hidden="true"></span>
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      v-for="target in deckTargets"
      :key="target.deck"
      tag="button"
      class="songs-area-float-jump songs-area-float-jump--deck"
      type="button"
      :title="t(target.deck === 'top' ? 'tracks.locateTopDeckHint' : 'tracks.locateBottomDeckHint')"
      :aria-label="t(target.deck === 'top' ? 'tracks.locateTopDeck' : 'tracks.locateBottomDeck')"
      @click.stop="emit('locate', target.deck)"
    >
      <span class="songs-area-float-jump__icon" aria-hidden="true"></span>
      <span>{{
        t(target.deck === 'top' ? 'tracks.locateTopDeck' : 'tracks.locateBottomDeck')
      }}</span>
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
.songs-area-floating-actions {
  position: absolute;
  right: 12px;
  bottom: 12px;
  z-index: 6;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  max-width: calc(100% - 24px);
}

.songs-area-float-jump {
  width: 28px;
  height: 26px;
  padding: 0;
  flex-shrink: 0;
  border-radius: 4px;
  border: 1px solid var(--vscode-input-border, var(--border));
  background: var(--bg-elev);
  color: var(--text);
  opacity: 0.94;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    opacity 0.12s ease,
    border-color 0.12s ease,
    background-color 0.12s ease;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.32);

  &:hover {
    opacity: 1;
    background: var(--vscode-btn-hover, var(--hover));
    border-color: var(--accent);
  }

  &:active {
    opacity: 0.95;
  }

  &:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: 1px;
  }
}

.songs-area-float-jump--deck {
  width: auto;
  gap: 5px;
  padding: 0 9px;
  border-radius: 4px;
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
}

.songs-area-float-jump__icon {
  position: relative;
  width: 14px;
  height: 14px;
  flex-shrink: 0;

  &::before,
  &::after {
    content: '';
    position: absolute;
    background: var(--text);
  }

  &::before {
    width: 2px;
    height: 12px;
    left: 6px;
    top: 1px;
    border-radius: 1px;
    opacity: 0.85;
  }

  &::after {
    width: 6px;
    height: 6px;
    left: 4px;
    top: 4px;
    border-radius: 50%;
    opacity: 0.9;
  }
}
</style>
