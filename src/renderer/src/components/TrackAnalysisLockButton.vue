<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import BubbleBoxTrigger from './bubbleBoxTrigger.vue'
import ContextMenuIcon from './ContextMenuIcon.vue'
import { analysisFilePath, isAnalysisLocked } from '@renderer/utils/analysisLockState'
import { setAnalysisLocked } from '@renderer/utils/analysisLockActions'
import { t } from '@renderer/utils/translate'

const props = defineProps<{ song: ISongInfo | null; disabled?: boolean }>()
const file = computed(() => analysisFilePath(props.song))
const locked = computed(() => isAnalysisLocked(file.value))
const label = computed(() => t(locked.value ? 'tracks.unlockAnalysis' : 'tracks.lockAnalysis'))
const busy = ref(false)
async function toggleLock() {
  if (!file.value || busy.value || props.disabled) return
  busy.value = true
  try {
    await setAnalysisLocked([file.value], !locked.value)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <BubbleBoxTrigger
    tag="button"
    wrapper-tag="span"
    type="button"
    class="analysis-lock"
    :title="label"
    :aria-label="label"
    :aria-pressed="locked"
    :disabled="disabled || busy || !file"
    @click="toggleLock"
  >
    <ContextMenuIcon :action="locked ? 'tracks.lockAnalysis' : 'tracks.unlockAnalysis'" />
  </BubbleBoxTrigger>
</template>

<style scoped>
.analysis-lock {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  width: 26px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 3px;
  color: var(--text-weak);
  background: var(--bg-elev);
  cursor: pointer;
}
.analysis-lock:hover:not(:disabled):not([aria-pressed='true']) {
  background: var(--hover);
  color: var(--text);
}
.analysis-lock:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -1px;
}
.analysis-lock[aria-pressed='true'] {
  background: var(--shell-active-control-bg, var(--accent));
  color: var(--shell-active-control-text, #fff);
}
.analysis-lock[aria-pressed='true']:hover:not(:disabled) {
  filter: brightness(1.06);
}
.analysis-lock[aria-pressed='true']:focus-visible {
  outline: 2px solid var(--shell-active-control-text, #ffffff);
  outline-offset: -3px;
}
.analysis-lock:disabled {
  opacity: 0.6;
  cursor: default;
  pointer-events: none;
}
</style>
