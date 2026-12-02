<script setup lang="ts">
import { onBeforeUnmount, shallowRef } from 'vue'
import { t } from '@renderer/utils/translate'

const undo = shallowRef<() => void>()
let timer: ReturnType<typeof setTimeout>

function show(action: () => void) {
  clearTimeout(timer)
  undo.value = action
  timer = setTimeout(() => (undo.value = undefined), 6000)
}

function undoReview() {
  undo.value?.()
  clearTimeout(timer)
  undo.value = undefined
}

onBeforeUnmount(() => clearTimeout(timer))
defineExpose({ show })
</script>

<template>
  <Teleport to="body">
    <div v-if="undo" class="grid-review-notice">
      <span role="status">{{ t('tracks.gridReviewDone') }}</span>
      <button type="button" @click="undoReview">{{ t('tracks.gridReviewUndo') }}</button>
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
.grid-review-notice {
  position: fixed;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: var(--z-popover);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  color: var(--text);
  background: var(--bg-elev);
  font-size: 13px;

  button {
    background: transparent;
    border: 0;
    padding: 4px;
    color: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
}
</style>
