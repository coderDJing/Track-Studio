<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { t } from '@renderer/utils/translate'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import {
  getSetRangeEligibility,
  type SetAutoOrderMode,
  type SetAutoOrderOptions,
  type SetAutoOrderSong
} from '@shared/setAutoOrder'
import type { SetOrderBlock } from '@shared/setOrderBlocks'
import type { SetTransition } from '@shared/setTransitions'

const props = defineProps<{
  songs: readonly SetAutoOrderSong[]
  mode: SetAutoOrderMode
  options: SetAutoOrderOptions
  draft: string[] | null
  blocks: readonly SetOrderBlock[]
  selectedIds: readonly string[]
  transitions: readonly (SetTransition | null)[]
  inspecting: number
  disabled: boolean
  hint: string
  canStartOriginal: boolean
}>()
const emit = defineEmits<{
  inspect: [position: number]
  order: [ids: string[] | null]
  original: []
  running: [value: boolean]
}>()
const flagged = computed(() =>
  props.transitions.flatMap((pair) => (pair?.risks.length ? [pair.position] : []))
)
const nextFlag = computed(() => flagged.value.find((i) => i > props.inspecting) ?? flagged.value[0])
const reason = computed(() =>
  getSetRangeEligibility(props.songs, props.blocks, props.selectedIds, props.options)
)
const rangeHint = computed(() => t('playlist.rangeOrder.' + reason.value))
const history = shallowRef<{ before: string[] | null; after: string[] }>()
const worker = shallowRef<Worker>()
const feedback = ref('')
const message = computed(
  () =>
    feedback.value ||
    (props.selectedIds.length >= 2 && reason.value !== 'ok' ? rangeHint.value : props.hint)
)

function cancel() {
  if (!worker.value) return
  worker.value.terminate()
  worker.value = undefined
  emit('running', false)
}
onBeforeUnmount(cancel)
watch(
  [
    () => props.songs,
    () => props.blocks,
    () => props.mode,
    () => props.options,
    () => props.selectedIds,
    () => props.disabled
  ],
  () => {
    cancel()
    feedback.value = ''
    if (history.value && props.draft !== history.value.after) history.value = undefined
  }
)
function run() {
  if (reason.value !== 'ok' || props.disabled || worker.value) return
  feedback.value = ''
  function fail() {
    cancel()
    feedback.value = t('playlist.rangeOrder.error')
  }
  try {
    const job = new Worker(new URL('./setRangeOrder.worker.ts', import.meta.url), {
      type: 'module'
    })
    worker.value = job
    emit('running', true)
    job.onerror = fail
    job.onmessageerror = fail
    job.onmessage = ({ data }: MessageEvent<string[]>) => {
      if (worker.value !== job) return
      cancel()
      if (data.every((id, index) => id === props.songs[index].setItemId)) {
        feedback.value = t('playlist.rangeOrder.unchanged')
        return
      }
      history.value = { before: props.draft, after: data }
      emit('order', data)
    }
    // 预览曲目与锁块为主进程提供的浅引用，选区来自 Vue 响应式列表。
    job.postMessage([props.songs, props.mode, props.blocks, [...props.selectedIds], props.options])
  } catch {
    fail()
  }
}

function undo() {
  if (!history.value || props.disabled || worker.value) return
  const { before } = history.value
  history.value = undefined
  emit('order', before)
}
</script>

<template>
  <div class="set-order-tools">
    <bubbleBoxTrigger
      v-if="flagged.length"
      tag="button"
      type="button"
      class="button button--compact set-review-next"
      :title="t('playlist.transition.next')"
      :disabled="disabled"
      wrapper-tag="span"
      @click="emit('inspect', nextFlag)"
    >
      <svg
        width="13"
        height="13"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M8 1 15 14H1ZM8 5.5v4m0 1.5v1" />
      </svg>
      {{ t('playlist.transition.review', { count: flagged.length }) }}
    </bubbleBoxTrigger>
    <bubbleBoxTrigger class="set-range-info" role="status" :title="message" only-when-overflow>
      {{ message }}
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      v-if="canStartOriginal"
      tag="button"
      type="button"
      class="button button--compact set-range-original"
      :disabled="disabled || !!worker"
      wrapper-tag="span"
      :title="t('playlist.rangeOrder.originalHint')"
      @click="emit('original')"
    >
      {{ t('playlist.rangeOrder.original') }}
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      v-if="history"
      tag="button"
      type="button"
      class="button button--compact set-range-undo"
      :disabled="disabled || !!worker"
      wrapper-tag="span"
      :title="t('playlist.rangeOrder.undoHint')"
      @click="undo"
    >
      {{ t('playlist.rangeOrder.undo') }}
    </bubbleBoxTrigger>
    <bubbleBoxTrigger
      tag="button"
      type="button"
      class="button button--compact set-range-order"
      :disabled="disabled || !!worker || reason !== 'ok'"
      wrapper-tag="span"
      :title="rangeHint"
      @click="run"
    >
      {{ worker ? t('playlist.rangeOrder.working') : t('playlist.rangeOrder.run') }}
    </bubbleBoxTrigger>
  </div>
</template>

<style scoped lang="scss">
.set-order-tools {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  white-space: nowrap;
  .button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    height: 24px;
    padding: 0 8px;
    &:focus-visible {
      outline: 1px solid var(--accent);
      outline-offset: 1px;
    }
  }
  .set-review-next svg {
    color: var(--warning-text);
  }
  .set-range-order:enabled {
    border-color: color-mix(in srgb, var(--accent) 60%, var(--border));
    color: var(--accent-text);
  }
}
.set-range-info {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text-weak);
}
</style>
