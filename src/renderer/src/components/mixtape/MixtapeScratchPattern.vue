<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  scratchPatterns,
  readScratch,
  reverseScratchPattern,
  validScratchPattern,
  type ScratchSettings
} from '@shared/mixtapeScratch'
import type { StudioFxRange } from '@shared/mixtapeStudioTransitionFx'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
import { useScratchPreview, type ScratchTiming } from '../../composables/mixtape/useScratchPreview'
import { useScratchFavorites } from '../../composables/mixtape/useScratchFavorites'
import type { useMixtape } from '../../composables/useMixtape'
import MixtapeScratchGraph from './MixtapeScratchGraph.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  range: StudioFxRange
  fx: StudioTransitionFxControls
  cursor?: number
  transition: boolean
  timing: ScratchTiming
  trackId: string
  blocked: boolean
  transport?: ReturnType<typeof useMixtape>
}>()
const { t } = useI18n()
const tr = (key: string) => t('mixtape.studio.' + key)
const active = computed(() => props.fx.active.includes('scratch'))
const value = computed(() => readScratch(props.range.scratch))
const text = ref('')
const easing = ref(0)
const valid = computed(() => validScratchPattern(text.value))
const preview = computed(() => ({
  ...value.value,
  pattern: valid.value ? text.value : value.value.pattern,
  easing: easing.value
}))
const {
  sourceAudio,
  switchSource,
  state,
  running,
  position,
  blocked: playBlocked,
  toggle
} = useScratchPreview(
  props,
  () => preview.value,
  () => active.value
)
const { patterns, pinned, togglePin, pinError } = useScratchFavorites()
const pinTitle = computed(() => tr(pinned(preview.value.pattern) ? 'scratchUnpin' : 'scratchPin'))
const phase = computed(
  () =>
    position.value ??
    (props.cursor === undefined || !active.value
      ? undefined
      : ((props.cursor * props.timing.length) / preview.value.pattern.split('.').length) % 1)
)
const key = computed(
  () => scratchPatterns.find((p) => p.pattern === preview.value.pattern)?.key ?? ''
)
function sync() {
  text.value = value.value.pattern
  easing.value = value.value.easing
}
watch([value, active], sync, { immediate: true })
function write(change: Partial<ScratchSettings> = {}) {
  const scratch = { ...preview.value, ...change }
  if (props.fx.busy || !validScratchPattern(scratch.pattern)) return
  if (active.value && JSON.stringify(scratch) === JSON.stringify(value.value)) return
  const next = { ...props.range, scratch }
  if (!active.value && props.fx.newRange && props.fx.insertBlock)
    props.fx.insertBlock('scratch', { ...next, ...props.fx.newRange(4) })
  else props.fx.apply('scratch', next)
}
function select(event: Event) {
  const choice = scratchPatterns.find((p) => p.key === (event.target as HTMLSelectElement).value)
  if (choice) write({ pattern: choice.pattern, easing: choice.easing })
}
function stepPreset(direction: 1 | -1) {
  if (props.fx.busy) return
  const list = patterns.value
  if (!list.length) return
  const currentIdx = list.findIndex((p) => p.key === key.value)
  const nextIdx =
    currentIdx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, currentIdx + direction))
  const choice = list[nextIdx]
  if (choice && choice.key !== key.value) {
    write({ pattern: choice.pattern, easing: choice.easing })
  }
}
function onPresetWheel(event: WheelEvent) {
  if (props.fx.busy) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  stepPreset(delta > 0 ? 1 : -1)
}
function reversePattern() {
  if (props.fx.busy || !valid.value) return
  const reversed = reverseScratchPattern(preview.value.pattern)
  if (reversed === preview.value.pattern) return
  text.value = reversed
  write({ pattern: reversed })
}
function onPatternInputKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Enter') {
    event.preventDefault()
    ;(event.target as HTMLInputElement | null)?.blur()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    sync()
  }
}
function onEasingKeydown(event: KeyboardEvent) {
  if (props.fx.busy || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Home' || (!event.shiftKey && (event.key === '0' || event.code === 'KeyR'))) {
    event.preventDefault()
    event.stopPropagation()
    resetEasing()
    return
  }
  if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    event.stopPropagation()
    const step = event.key === 'PageUp' ? 0.2 : -0.2
    const next = Math.max(0, Math.min(1, Math.round((easing.value + step) * 100) / 100))
    if (next !== easing.value) {
      easing.value = next
      write({ easing: next })
    }
  }
}
function onScratchKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return
  const inInput =
    event.target instanceof Element && event.target.closest('input,select,textarea,[role=slider]')
  if (
    (event.code === 'Space' || event.key === ' ') &&
    !inInput &&
    !(event.target instanceof Element && event.target.closest('button'))
  ) {
    if (running.value || (!playBlocked.value && valid.value)) {
      event.preventDefault()
      event.stopPropagation()
      toggle()
    }
    return
  }
  if (inInput || event.shiftKey) return
  if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    event.stopPropagation()
    stepPreset(event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
  } else if (event.key === 'Home' || event.key === 'End') {
    const list = patterns.value
    const choice = event.key === 'Home' ? list[0] : list.at(-1)
    if (choice && !props.fx.busy && choice.key !== key.value) {
      event.preventDefault()
      event.stopPropagation()
      write({ pattern: choice.pattern, easing: choice.easing })
    }
  } else if (event.key === '0') {
    event.preventDefault()
    event.stopPropagation()
    resetEasing()
  } else if (event.key === 'r' || event.key === 'R') {
    event.preventDefault()
    event.stopPropagation()
    reversePattern()
  } else if (
    (event.key === 'f' || event.key === 'F' || event.key === 'p' || event.key === 'P') &&
    key.value
  ) {
    event.preventDefault()
    event.stopPropagation()
    togglePin(preview.value.pattern)
  } else if ((event.key === 'd' || event.key === 'D') && !props.fx.busy) {
    event.preventDefault()
    event.stopPropagation()
    write({ incoming: !value.value.incoming })
  } else if ((event.key === 's' || event.key === 'S') && active.value) {
    event.preventDefault()
    event.stopPropagation()
    switchSource()
  } else if ((event.key === 't' || event.key === 'T') && props.transition && !props.fx.busy) {
    event.preventDefault()
    event.stopPropagation()
    props.fx.apply('scratch', {
      ...props.range,
      scratch: preview.value,
      scratchDeck: props.range.scratchDeck === 'incoming' ? undefined : 'incoming'
    })
  }
}
function commit() {
  if (valid.value && text.value !== value.value.pattern) write()
}
function resetEasing() {
  if (props.fx.busy || easing.value === 0) return
  easing.value = 0
  write({ easing: 0 })
}
function handleEasingWheel(event: WheelEvent) {
  if (props.fx.busy) return
  const step = event.shiftKey ? 0.01 : 0.05
  const next = Math.max(
    0,
    Math.min(1, Math.round((easing.value + (event.deltaY < 0 ? step : -step)) * 100) / 100)
  )
  if (next === easing.value) return
  easing.value = next
  write({ easing: next })
}
</script>
<template>
  <div class="scratch" data-scratch-editor tabindex="-1" @keydown="onScratchKeydown">
    <header>
      <BubbleBoxTrigger
        wrapper-tag="span"
        tag="button"
        type="button"
        data-scratch-preview
        :data-state="state"
        :title="running ? tr('bounceStop') : tr('scratchListen')"
        :aria-label="running ? tr('bounceStop') : tr('scratchListen')"
        :aria-pressed="running"
        shortcut="Space"
        :disabled="!running && (playBlocked || !valid)"
        @click="toggle"
        >{{ state === 'loading' ? '◌' : running ? '■' : '▶' }}</BubbleBoxTrigger
      >
      <BubbleBoxTrigger
        wrapper-tag="span"
        tag="button"
        type="button"
        data-scratch-audio
        :aria-pressed="sourceAudio"
        :title="tr('scratchUseSource')"
        :disabled="!active"
        @click="switchSource"
        >{{ tr(sourceAudio ? 'scratchOriginal' : 'scratchDemo') }}</BubbleBoxTrigger
      >
      <select
        :value="key"
        data-scratch-preset
        :aria-label="tr('fxPresets')"
        :disabled="fx.busy"
        @change="select"
        @wheel.prevent="onPresetWheel"
      >
        <option value="" disabled>{{ tr('scratchCustom') }}</option>
        <option v-for="item in patterns" :key="item.key" :value="item.key">
          {{ pinned(item.pattern) ? '♥ ' : '' }}{{ tr('scratchNames.' + item.key) }}
        </option>
      </select>
      <BubbleBoxTrigger
        v-if="key"
        wrapper-tag="span"
        tag="button"
        type="button"
        data-scratch-pin
        :title="pinTitle"
        :aria-label="pinTitle"
        :aria-pressed="pinned(preview.pattern)"
        @click="togglePin(preview.pattern)"
        >{{ pinned(preview.pattern) ? '♥' : '♡' }}</BubbleBoxTrigger
      >
      <BubbleBoxTrigger
        wrapper-tag="span"
        tag="button"
        type="button"
        data-scratch-direction
        :title="tr('scratchSource')"
        :aria-pressed="value.incoming"
        :disabled="fx.busy"
        @click="write({ incoming: !value.incoming })"
        >{{
          value.incoming ? '◀ ' + tr('scratchIncoming') : tr('scratchCurrent') + ' ▶'
        }}</BubbleBoxTrigger
      >
      <button
        v-if="!active"
        type="button"
        data-scratch-add
        :disabled="fx.busy || !valid"
        @click="write()"
      >
        ＋ {{ tr('scratchApply') }}
      </button>
      <small v-else>{{
        t('mixtape.studio.scratchStats', {
          beats: preview.pattern.split('.').length,
          moves: preview.pattern.replaceAll('.', '').length
        })
      }}</small>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        :title="tr('scratchHint') + ' ' + tr('scratchHintEdit')"
        :aria-label="tr('scratchHint')"
        >?</BubbleBoxTrigger
      >
    </header>
    <MixtapeScratchGraph
      class="graph"
      :editable="!fx.busy"
      :value="preview"
      :cursor="phase"
      @pattern="write({ pattern: $event })"
    />
    <footer>
      <BubbleBoxTrigger
        v-if="transition"
        wrapper-tag="span"
        tag="button"
        type="button"
        data-scratch-deck
        :title="tr('scratchDeck')"
        :disabled="fx.busy"
        :aria-pressed="range.scratchDeck === 'incoming'"
        @click="
          fx.apply('scratch', {
            ...range,
            scratch: preview,
            scratchDeck: range.scratchDeck === 'incoming' ? undefined : 'incoming'
          })
        "
        >{{
          tr(range.scratchDeck === 'incoming' ? 'scratchNext' : 'scratchPrev')
        }}</BubbleBoxTrigger
      >
      <input
        v-model="text"
        type="text"
        data-scratch-pattern
        :aria-label="tr('scratchPattern')"
        :aria-invalid="!valid"
        :disabled="fx.busy"
        maxlength="128"
        spellcheck="false"
        @change="commit"
        @keydown="onPatternInputKeydown"
      />
      <BubbleBoxTrigger
        wrapper-tag="span"
        tag="button"
        type="button"
        data-scratch-reverse
        :title="tr('scratchReverse')"
        :aria-label="tr('scratchReverse')"
        :disabled="fx.busy || !valid"
        @click="reversePattern"
        >⇄</BubbleBoxTrigger
      >
      <span v-if="!valid" role="alert">{{ tr('scratchInvalid') }}</span>
      <span v-else-if="pinError || state === 'error'" role="alert">{{
        tr(pinError ? 'fxPresetError' : 'scratchFailed')
      }}</span>
      <label v-else
        >{{ tr('scratchEasing')
        }}<input
          v-model.number="easing"
          type="range"
          data-scratch-easing
          min="0"
          max="1"
          step="0.01"
          :disabled="fx.busy"
          @change="write()"
          @keydown="onEasingKeydown"
          @wheel.prevent="handleEasingWheel"
          @dblclick.stop="resetEasing"
        /><output
          class="easing-output"
          @dblclick.stop="resetEasing"
          @wheel.prevent="handleEasingWheel"
          >{{ Math.round(easing * 100) }}%</output
        ></label
      >
    </footer>
  </div>
</template>
<style scoped>
.scratch {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 5px;
  height: clamp(96px, calc(100cqh - 36px), 152px);
  color: var(--text-secondary);
}
header,
footer,
label {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
select,
input[type='text'],
label {
  min-width: 0;
  flex: 1;
}
input[type='range'] {
  flex: 1;
  min-width: 36px;
  accent-color: var(--studio-amber);
  margin: 0;
}
button,
input,
select {
  font: inherit;
  color: var(--text);
}
input[type='text'],
button,
select {
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 2px;
  height: 21px;
  box-sizing: border-box;
  padding: 0 5px;
}
input[type='text'] {
  font-family: monospace;
  letter-spacing: 1px;
}
button,
select {
  cursor: pointer;
  white-space: nowrap;
}
button:hover:enabled,
button[aria-pressed='true'],
[role='alert'] {
  color: var(--studio-amber);
}
button:hover:enabled,
input[aria-invalid='true'] {
  border-color: var(--studio-amber);
}
:focus-visible {
  outline: 1px solid var(--studio-transition);
  outline-offset: -1px;
}
button:disabled {
  cursor: default;
  opacity: 0.55;
}
output {
  min-width: 4ch;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
[data-scratch-preview] {
  width: 24px;
}
[data-scratch-audio] {
  min-width: 42px;
}
.graph {
  flex: 1 1 0px;
  width: 100%;
  height: 0;
  min-height: 46px;
}
@container fx (max-height:155px) {
  .scratch {
    gap: 3px;
    height: max(90px, calc(100cqh - 36px));
  }
  input[type='text'],
  button,
  select {
    height: 18px;
  }
}
@container (max-width: 460px) {
  small {
    display: none;
  }
}
</style>
