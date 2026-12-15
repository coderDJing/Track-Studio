<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  scratchPatterns,
  readScratch,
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
  <div class="scratch" data-scratch-editor>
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
        @keydown.stop
        @change="commit"
        @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
        @keydown.esc.prevent="sync"
      />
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
          @wheel.prevent="handleEasingWheel"
          @dblclick.stop="resetEasing"
        /><output class="easing-output" @dblclick.stop="resetEasing"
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
