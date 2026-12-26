<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { useAutoImportHost } from '@renderer/composables/useAutoImport'
import { t } from '@renderer/utils/translate'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import AutoImportReview from './AutoImportReview.vue'

const runtime = useRuntimeStore()
const { state, loaded, busy, reviewing, openReview, act, refresh } = useAutoImportHost(() =>
  runtime.librarySetupActive ? '' : runtime.libraryTree.uuid
)
const dismissed = ref(false)
const receiptVisible = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
// Automatic arrivals can be waiting for a foreground import to release the queue.
// Only offer manual actions for items that actually need a decision.
const pending = computed(() =>
  state.value.config.mode === 'automatic'
    ? state.value.pending.filter((item) => item.reason !== 'new')
    : state.value.pending
)
const problem = computed(() =>
  ['offline', 'failed', 'missing-playlist'].includes(state.value.status)
)
watch(
  () => state.value.receipt?.id,
  (id) => {
    clearTimeout(timer)
    receiptVisible.value = !!id
    if (id)
      timer = setTimeout(() => {
        receiptVisible.value = false
      }, 8000)
  }
)
onBeforeUnmount(() => clearTimeout(timer))
watch(state, (next, prev) => {
  if (
    !next.config.enabled ||
    !sameRendererFilePath(next.config.folder, prev.config.folder) ||
    next.config.playlistId !== prev.config.playlistId ||
    next.receipt?.id !== prev.receipt?.id ||
    (next.status !== prev.status && problem.value)
  ) {
    dismissed.value = false
  } else if (dismissed.value && next.pending !== prev.pending) {
    const previous = new Set(prev.pending.map((p) => p.id))
    if (pending.value.some((p) => !previous.has(p.id))) dismissed.value = false
  }
})
const show = computed(
  () =>
    loaded.value &&
    state.value.config.enabled &&
    !reviewing.value &&
    !dismissed.value &&
    !runtime.openConfirmDialogCount &&
    (problem.value ||
      receiptVisible.value ||
      (state.value.status === 'watching' && pending.value.length > 0))
)
const countLabel = computed(() => {
  const duplicates = pending.value.filter((file) => file.duplicate).length
  const key = pending.value.some((file) => file.reason !== 'new') ? 'pending' : 'found'
  return (
    t('autoImport.' + key, { count: pending.value.length }) +
    (duplicates ? t('autoImport.duplicates', { count: duplicates }) : '')
  )
})
function later() {
  dismissed.value = true
  receiptVisible.value = false
}
</script>
<template>
  <Teleport to="body">
    <aside v-if="show" class="watch-notice" aria-live="polite">
      <div class="notice-title">
        <strong>{{ t('autoImport.title') }}</strong>
        <BubbleBoxTrigger tag="span" :title="t('autoImport.later')">
          <button class="dismiss" type="button" :aria-label="t('autoImport.later')" @click="later">
            ×
          </button>
        </BubbleBoxTrigger>
      </div>
      <BubbleBoxTrigger
        v-if="state.playlistName"
        class="target"
        only-when-overflow
        :title="state.playlistName"
        >{{ state.playlistName }}</BubbleBoxTrigger
      >
      <p v-if="receiptVisible && state.receipt">
        {{ t('autoImport.receipt', { ...state.receipt }) }}
      </p>
      <p v-if="problem" class="issue">{{ t('settings.autoImport.status.' + state.status) }}</p>
      <p v-else-if="pending.length">{{ countLabel }}</p>
      <div v-if="!busy && state.status !== 'importing'" class="actions">
        <button v-if="problem" type="button" @click="refresh">
          {{ t('settings.autoImport.rescan') }}
        </button>
        <template v-else-if="pending.length">
          <button
            type="button"
            @click="
              act(
                'ignore',
                pending.map((file) => file.id)
              )
            "
          >
            {{ t('autoImport.ignoreNow') }}
          </button>
          <button type="button" @click="openReview">{{ t('autoImport.review') }}</button>
          <button
            class="primary"
            type="button"
            @click="
              act(
                'import',
                pending.map((file) => file.id)
              )
            "
          >
            {{ t('autoImport.importAll') }}
          </button>
        </template>
      </div>
    </aside>
    <AutoImportReview v-if="reviewing" @close="reviewing = false" />
  </Teleport>
</template>
<style scoped lang="scss">
.watch-notice {
  position: fixed;
  right: 16px;
  bottom: 40px;
  z-index: var(--z-popover);
  width: min(330px, calc(100vw - 48px));
  padding: 10px 14px 12px;
  font-size: 13px;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  box-shadow: 0 5px 20px color-mix(in srgb, var(--text-bright) 12%, transparent);
}
.notice-title,
.actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.notice-title {
  justify-content: space-between;
  color: var(--text-bright);
}
.target {
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
p {
  margin: 6px 0 0;
  line-height: 1.45;
}
.issue {
  color: color-mix(in srgb, var(--warning-text) 64%, var(--text-bright));
}
.actions:not(:empty) {
  margin-top: 10px;
  justify-content: flex-end;
  flex-wrap: wrap;
}
button {
  border: 1px solid var(--border);
  color: var(--text);
  background: var(--bg);
  font: inherit;
  cursor: pointer;
  padding: 4px 10px;
  border-radius: 3px;
  &:hover {
    background: var(--hover);
  }
  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  &.dismiss {
    background: transparent;
    border: none;
    font-size: 18px;
    line-height: 22px;
    padding: 0 5px;
    &:hover {
      background: var(--hover);
    }
  }
  &.primary {
    background: var(--accent);
    color: white;
    border-color: var(--accent);
    &:hover {
      filter: brightness(1.1);
    }
  }
}
</style>
