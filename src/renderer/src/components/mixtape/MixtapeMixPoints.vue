<script setup lang="ts">
import {
  useStudioMixPreview,
  type StudioMixMonitor
} from '../../composables/mixtape/useStudioMixPreview'
import { computed, nextTick, ref } from 'vue'
import MixtapeMixPresets from './MixtapeMixPresets.vue'
import { studioMixGraph } from '../../composables/mixtape/studioMixStyle'
import { t } from '@renderer/utils/translate'
import { formatTransitionTime as time } from '@shared/playerTime'
import {
  defaultMixSettings,
  mixPointModes,
  mixInTargets,
  mixOutTargets,
  mixLengths,
  mixPresetBars,
  type StudioMixSettings
} from '../../composables/mixtape/studioMixPoints'
import {
  formatCueOverlapTime,
  type MixtapeCueOverlapPlan
} from '../../composables/mixtape/mixtapeCueOverlap'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import SingleCheckbox from '../singleCheckbox.vue'
import BaseSelect from '../BaseSelect.vue'

const props = defineProps<{
  plan: MixtapeCueOverlapPlan
  busy: boolean
  monitor?: StudioMixMonitor
  harmonize?: boolean
}>()
const { active, loading, progress, failed, toggle } = useStudioMixPreview(props)
const mix = defineModel<StudioMixSettings>({ required: true })
const sync = defineModel<boolean>('sync', { default: true })
const remember = defineModel<boolean>('remember', { required: true })
const tr = (key: string) => t('mixtape.studio.autoMix' + key[0].toUpperCase() + key.slice(1))
const length = (n: number) => (n ? t('mixtape.studio.autoMixCount', { n }) : tr('auto'))
const pairs = computed(() =>
  props.plan.rows.slice(1).map((row, i) => {
    const before = props.plan.rows[i]
    const basis = row.join?.basis
    const note =
      row.keepReason ??
      (basis === 'missing' || basis === 'noData' || basis === 'short' ? basis : undefined)
    return { before, row, note: note ? tr('reason' + note[0].toUpperCase() + note.slice(1)) : '' }
  })
)
const count = computed(() => pairs.value.filter(({ row }) => row.join).length)
const retained = computed(() => pairs.value.filter(({ row }) => row.keepReason).length)
const presetBars = computed(() => mixPresetBars(mix.value))
const usePreset = computed(() => !!(mix.value.useFxLength && presetBars.value))
function setBars(n: number) {
  mix.value = { ...mix.value, bars: n, useFxLength: false }
}
function nudgePointBars(
  field: 'fromEnd' | 'fromStart' | 'skipTail' | 'skipHead',
  min: number,
  event: WheelEvent
) {
  if (props.busy) return
  const step = event.shiftKey ? 1 : 4
  const current = Number(mix.value[field]) || min
  const next = Math.max(min, Math.min(128, current + (event.deltaY < 0 ? step : -step)))
  if (next === current) return
  mix.value = { ...mix.value, [field]: next }
}
function resetPointBars(field: 'fromEnd' | 'fromStart' | 'skipTail' | 'skipHead') {
  if (props.busy) return
  const fallback = defaultMixSettings[field]
  if (mix.value[field] !== fallback) mix.value = { ...mix.value, [field]: fallback }
}
function handlePointBarsKey(
  field: 'fromEnd' | 'fromStart' | 'skipTail' | 'skipHead',
  min: number,
  event: KeyboardEvent
) {
  if (props.busy) return
  if (
    !event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    event.key === 'Home'
  ) {
    event.preventDefault()
    resetPointBars(field)
    return
  }
  if (!event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
  event.preventDefault()
  const current = Number(mix.value[field]) || min
  const next = Math.max(min, Math.min(128, current + (event.key === 'ArrowUp' ? 4 : -4)))
  if (next !== current) mix.value = { ...mix.value, [field]: next }
}
function onModeKeydown(event: KeyboardEvent) {
  if (props.busy || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (/^[1-4]$/.test(event.key)) {
    const next = mixPointModes[Number(event.key) - 1]
    if (next && next !== mix.value.mode) {
      event.preventDefault()
      mix.value.mode = next
    }
    return
  }
  if (!['ArrowLeft', 'ArrowRight', '[', ']', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const idx = Math.max(0, mixPointModes.indexOf(mix.value.mode))
  const forward = event.key === 'ArrowRight' || event.key === ']'
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? mixPointModes.length - 1
        : Math.max(0, Math.min(mixPointModes.length - 1, idx + (forward ? 1 : -1)))
  const next = mixPointModes[nextIdx]
  if (next && next !== mix.value.mode) mix.value.mode = next
}
function onLengthKeydown(event: KeyboardEvent) {
  if (props.busy || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (!['ArrowLeft', 'ArrowRight', '[', ']', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const options: Array<'preset' | number> = presetBars.value
    ? ['preset', ...mixLengths]
    : [...mixLengths]
  const current = usePreset.value ? 'preset' : mix.value.bars
  const idx = Math.max(0, options.indexOf(current))
  const forward = event.key === 'ArrowRight' || event.key === ']'
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? options.length - 1
        : Math.max(0, Math.min(options.length - 1, idx + (forward ? 1 : -1)))
  const next = options[nextIdx]
  if (next === undefined || next === current) return
  if (next === 'preset') mix.value.useFxLength = true
  else setBars(next)
}
const lines = computed(() => [
  studioMixGraph(mix.value.style, 'outgoing', mix.value.personal),
  studioMixGraph(mix.value.style, 'incoming', mix.value.personal)
])
const choices = (keys: readonly string[]) => keys.map((value) => ({ label: tr(value), value }))
const previewList = ref<HTMLElement>()
function onModeWheel(event: WheelEvent) {
  if (props.busy) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = mixPointModes.indexOf(mix.value.mode)
  if (idx < 0) return
  const next =
    mixPointModes[Math.max(0, Math.min(mixPointModes.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next !== mix.value.mode) mix.value.mode = next
}
function onMixOutWheel(event: WheelEvent) {
  if (props.busy) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = mixOutTargets.indexOf(mix.value.mixOut)
  if (idx < 0) return
  const next =
    mixOutTargets[Math.max(0, Math.min(mixOutTargets.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next !== mix.value.mixOut) mix.value.mixOut = next
}
function onMixInWheel(event: WheelEvent) {
  if (props.busy) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = mixInTargets.indexOf(mix.value.mixIn)
  if (idx < 0) return
  const next =
    mixInTargets[Math.max(0, Math.min(mixInTargets.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next !== mix.value.mixIn) mix.value.mixIn = next
}
function onLengthWheel(event: WheelEvent) {
  if (props.busy) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const options: Array<'preset' | number> = presetBars.value
    ? ['preset', ...mixLengths]
    : [...mixLengths]
  const current = usePreset.value ? 'preset' : mix.value.bars
  const idx = options.indexOf(current)
  if (idx < 0) return
  const next = options[Math.max(0, Math.min(options.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next === undefined || next === current) return
  if (next === 'preset') mix.value.useFxLength = true
  else setBars(next)
}
function scrollPairIntoView(index: number) {
  void nextTick(() => {
    previewList.value
      ?.querySelector<HTMLElement>(`[data-mix-pair="${index}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  })
}
function onPreviewKeyDown(e: KeyboardEvent) {
  if (
    props.busy ||
    !props.monitor ||
    !(props.plan.valid || props.plan.unchanged) ||
    e.metaKey ||
    e.ctrlKey ||
    e.altKey ||
    e.shiftKey
  )
    return
  const audibleIndices = pairs.value
    .map((entry, idx) => (entry.row.join ? idx : -1))
    .filter((idx) => idx >= 0)
  if (!audibleIndices.length) return
  if (e.key === 'Escape' && active.value !== null) {
    e.preventDefault()
    toggle(active.value)
    return
  }
  const digit = Number.parseInt(e.key, 10)
  if (digit >= 1 && digit <= 9) {
    const pairIdx = digit - 1
    if (audibleIndices.includes(pairIdx)) {
      e.preventDefault()
      toggle(pairIdx)
      scrollPairIntoView(pairIdx)
    }
    return
  }
  if (e.key === 'Home' || e.key === 'End') {
    e.preventDefault()
    const targetIdx =
      e.key === 'Home' ? audibleIndices[0] : audibleIndices[audibleIndices.length - 1]
    if (active.value !== targetIdx) toggle(targetIdx)
    scrollPairIntoView(targetIdx)
    return
  }
  if (e.key === ' ') {
    e.preventDefault()
    const targetIdx = active.value !== null ? active.value : audibleIndices[0]
    toggle(targetIdx)
    scrollPairIntoView(targetIdx)
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === '[' || e.key === ']') {
    e.preventDefault()
    const currentPos = active.value === null ? -1 : audibleIndices.indexOf(active.value)
    const forward = e.key === 'ArrowDown' || e.key === ']'
    const nextPos = forward
      ? currentPos < 0 || currentPos >= audibleIndices.length - 1
        ? 0
        : currentPos + 1
      : currentPos <= 0
        ? audibleIndices.length - 1
        : currentPos - 1
    const targetIdx = audibleIndices[nextPos]
    toggle(targetIdx)
    scrollPairIntoView(targetIdx)
  }
}
</script>
<template>
  <div data-auto-mix class="mix">
    <fieldset :disabled="busy">
      <div class="strip modes" @wheel.prevent="onModeWheel" @keydown="onModeKeydown">
        <button
          v-for="value in mixPointModes"
          :key="value"
          type="button"
          :data-mix-mode="value"
          :aria-pressed="mix.mode === value"
          @click="mix.mode = value"
        >
          {{ tr(value) }}
        </button>
      </div>
      <p v-if="mix.mode === 'overlap'" class="explain">{{ tr('hint') }}</p>
      <div v-else class="points">
        <template v-if="mix.mode === 'structure'">
          <label @wheel.prevent="onMixOutWheel"
            >{{ tr('out')
            }}<BaseSelect
              v-model="mix.mixOut"
              data-mix-out
              :show-bubble="false"
              :options="choices(mixOutTargets)"
              :aria-label="tr('out')"
              :disabled="busy"
              width="100%"
          /></label>
          <label @wheel.prevent="onMixInWheel"
            >{{ tr('in')
            }}<BaseSelect
              v-model="mix.mixIn"
              data-mix-in
              :show-bubble="false"
              :options="choices(mixInTargets)"
              :aria-label="tr('in')"
              :disabled="busy"
              width="100%"
          /></label>
        </template>
        <template v-else-if="mix.mode === 'position'">
          <label
            >{{ tr('fromEnd')
            }}<input
              v-model.number="mix.fromEnd"
              data-from-end
              type="number"
              min="1"
              max="128"
              @dblclick="resetPointBars('fromEnd')"
              @wheel.prevent="nudgePointBars('fromEnd', 1, $event)"
              @keydown="handlePointBarsKey('fromEnd', 1, $event)"
          /></label>
          <label
            >{{ tr('fromStart')
            }}<input
              v-model.number="mix.fromStart"
              data-from-start
              type="number"
              min="1"
              max="128"
              @dblclick="resetPointBars('fromStart')"
              @wheel.prevent="nudgePointBars('fromStart', 1, $event)"
              @keydown="handlePointBarsKey('fromStart', 1, $event)"
          /></label>
        </template>
        <template v-else>
          <label
            >{{ tr('tail')
            }}<input
              v-model.number="mix.skipTail"
              data-skip-tail
              type="number"
              min="0"
              max="128"
              @dblclick="resetPointBars('skipTail')"
              @wheel.prevent="nudgePointBars('skipTail', 0, $event)"
              @keydown="handlePointBarsKey('skipTail', 0, $event)"
          /></label>
          <label
            >{{ tr('head')
            }}<input
              v-model.number="mix.skipHead"
              data-skip-head
              type="number"
              min="0"
              max="128"
              @dblclick="resetPointBars('skipHead')"
              @wheel.prevent="nudgePointBars('skipHead', 0, $event)"
              @keydown="handlePointBarsKey('skipHead', 0, $event)"
          /></label>
        </template>
      </div>
      <MixtapeMixPresets v-model="mix" :busy="busy" />
      <div class="duration">
        <span>{{ tr('length') }}</span>
        <div
          class="strip lengths"
          :class="{ preset: presetBars }"
          @wheel.prevent="onLengthWheel"
          @keydown="onLengthKeydown"
        >
          <button
            v-if="presetBars"
            data-mix-length="preset"
            type="button"
            :aria-pressed="usePreset"
            @click="mix.useFxLength = true"
          >
            {{ t('mixtape.studio.autoMixFxLength', { n: presetBars }) }}
          </button>
          <button
            v-for="n in mixLengths"
            :key="n"
            type="button"
            :data-mix-length="n"
            :aria-pressed="!usePreset && mix.bars === n"
            @click="setBars(n)"
          >
            {{ length(n) }}
          </button>
        </div>
      </div>
    </fieldset>
    <div class="stats">
      <strong>{{ t('mixtape.studio.autoMixSummary', { n: count }) }}</strong>
      <span v-if="retained">{{ t('mixtape.studio.autoMixKeep', { n: retained }) }}</span>
      <BubbleBoxTrigger
        v-if="harmonize"
        tag="span"
        class="remember"
        :title="t('mixtape.studio.harmonizeSyncHint')"
      >
        <SingleCheckbox v-model="sync" size="compact" data-mix-sync :disabled="busy">{{
          t('mixtape.studio.harmonizeSync')
        }}</SingleCheckbox>
      </BubbleBoxTrigger>
      <span v-else>{{ tr('fixed') }}</span>
      <strong class="total">{{
        plan.valid || plan.unchanged ? formatCueOverlapTime(plan.durationSec) : '—'
      }}</strong>
    </div>
    <div ref="previewList" class="preview" tabindex="0" @keydown="onPreviewKeyDown">
      <div class="line heading">
        <span>#</span><span>{{ tr('out') }} · {{ tr('sourceTime') }}</span
        ><span>{{ tr('length') }}</span
        ><span>{{ tr('in') }} · {{ tr('sourceTime') }}</span
        ><span>{{ tr('time') }}</span>
      </div>
      <div
        v-for="({ row, before, note }, i) in pairs"
        :key="row.id"
        class="line"
        :data-mix-pair="i"
        :class="{
          invalid: row.error || before.error,
          playing: active === i,
          audible: !!(monitor && row.join && (plan.valid || plan.unchanged))
        }"
        :style="active === i ? { '--preview-progress': progress * 100 + '%' } : undefined"
        @dblclick="monitor && row.join && (plan.valid || plan.unchanged) && !busy && toggle(i)"
      >
        <div class="number">
          <span>{{ i + 1 }}</span>
          <BubbleBoxTrigger
            v-if="monitor && row.join && (plan.valid || plan.unchanged)"
            tag="button"
            wrapper-tag="span"
            type="button"
            class="listen"
            :disabled="busy"
            :aria-pressed="active === i"
            :aria-busy="active === i && loading"
            :data-mix-listen="i"
            :title="tr(active === i ? 'stop' : 'listen')"
            :aria-label="
              tr(active === i ? 'stop' : 'listen') + ' · ' + before.title + ' → ' + row.title
            "
            @click="toggle(i)"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle
                v-if="active === i && loading"
                cx="8"
                cy="8"
                r="5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-dasharray="23 12"
              />
              <path v-else :d="active === i ? 'M4 4H12V12H4Z' : 'M4 2L14 8L4 14Z'" />
            </svg>
          </BubbleBoxTrigger>
        </div>
        <div class="track">
          <BubbleBoxTrigger tag="span" class="name" :title="before.title" only-when-overflow>{{
            before.title
          }}</BubbleBoxTrigger>
          <small v-if="row.join"
            >{{ time(row.join.out) }} <em>{{ row.join.outLabel }}</em></small
          >
        </div>
        <div v-if="row.join" class="blend">
          <svg viewBox="0 0 76 15" aria-hidden="true" preserveAspectRatio="none">
            <path :d="lines[0]" />
            <path :d="lines[1]" />
          </svg>
          {{ length(row.join.bars) }}
        </div>
        <span v-else class="kept">—</span>
        <div class="track">
          <BubbleBoxTrigger tag="span" class="name" :title="row.title" only-when-overflow>{{
            row.title
          }}</BubbleBoxTrigger>
          <small v-if="row.join"
            >{{ time(row.join.into) }} <em>{{ row.join.inLabel }}</em></small
          >
        </div>
        <span class="time">{{ row.error ? '—' : time(row.startSec) }}</span>
        <small v-if="row.error || before.error || note" class="note">{{
          row.error || before.error ? tr('conflict') : note
        }}</small>
      </div>
    </div>
    <p v-if="failed" role="alert">{{ tr('previewError') }}</p>
    <p v-if="plan.unchanged" role="status">{{ tr(count ? 'existing' : 'unavailable') }}</p>
    <p v-else-if="!plan.valid" role="alert">{{ tr('invalid') }}</p>
    <p>
      {{
        harmonize
          ? t(sync ? 'mixtape.studio.harmonizePreserve' : 'mixtape.studio.harmonizeIndependent')
          : tr('preserve')
      }}
    </p>
    <p v-if="remember && mix.personal?.stems">{{ tr('stemDefaults') }}</p>
    <BubbleBoxTrigger tag="span" class="remember" :title="tr('rememberHint')">
      <SingleCheckbox v-model="remember" size="compact">{{ tr('remember') }}</SingleCheckbox>
    </BubbleBoxTrigger>
  </div>
</template>
<style scoped>
.mix {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  container-type: inline-size;
  min-width: 0;
}
fieldset {
  border: 0;
  min-width: 0;
  padding: 0;
  margin: 0;
}
.strip,
.points {
  display: grid;
  gap: 4px;
}
.modes {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.lengths {
  grid-template-columns: repeat(6, minmax(0, 1fr));
  flex: 1;
}
.lengths.preset {
  grid-template-columns: auto repeat(6, minmax(0, 1fr));
}
.duration,
.stats {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
input,
button {
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  border-radius: 3px;
  font: inherit;
  min-width: 0;
  padding: 4px 6px;
  min-height: 27px;
  box-sizing: border-box;
}
button {
  cursor: pointer;
}
button:hover,
button:focus-visible,
input:focus-visible {
  border-color: var(--accent);
}
button[aria-pressed='true'] {
  color: var(--text);
  background: color-mix(in srgb, var(--accent) 17%, var(--bg));
  border-color: var(--accent);
}
.points {
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin: 10px 0;
}
.points label {
  display: grid;
  min-width: 0;
  gap: 4px;
}
.points :deep(.base-select) {
  box-sizing: border-box;
  height: 28px;
}
p {
  margin: 9px 0;
  line-height: 1.45;
  color: var(--text-secondary);
}
.stats {
  margin: 13px 0 7px;
  gap: 6px 12px;
  color: var(--text-secondary);
}
strong {
  color: var(--text);
}
.total {
  margin-left: auto;
}
.preview {
  max-height: clamp(126px, 33vh, 320px);
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 4px;
  overscroll-behavior: contain;
}
.line {
  display: grid;
  grid-template-columns: 50px minmax(0, 1fr) 78px minmax(0, 1fr) 78px;
  gap: 3px 10px;
  align-items: center;
  padding: 7px 10px;
}
.line + .line {
  border-top: 1px solid var(--border);
}
.heading {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-size: 11px;
}
.heading span:nth-child(3),
.blend,
.kept {
  text-align: center;
}
.heading span:last-child,
.time {
  text-align: right;
}
.name {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
small {
  color: var(--text-secondary);
  font-size: 11px;
}
.track small {
  display: block;
  margin-top: 3px;
}
em {
  font-style: normal;
  margin-inline-start: 5px;
}
.blend {
  font-size: 11px;
}
.line.audible {
  cursor: pointer;
}
.line.audible:hover:not(.playing) {
  background: var(--hover);
}
.line.playing {
  background: color-mix(in srgb, var(--accent) 9%, transparent);
  position: relative;
}
.line.playing::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  width: var(--preview-progress);
  height: 2px;
  background: var(--accent);
}
.number {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--text-secondary);
}
.listen {
  padding: 3px;
  display: grid;
  place-items: center;
  min-height: 24px;
  width: 24px;
  background: transparent;
}
.listen svg {
  width: 15px;
  height: 15px;
  fill: currentColor;
}
.listen[aria-busy='true'] svg {
  animation: listen-spin 0.8s linear infinite;
}
@keyframes listen-spin {
  to {
    transform: rotate(360deg);
  }
}
.blend svg {
  display: block;
  height: 13px;
  width: 100%;
  margin-bottom: 2px;
  stroke: var(--accent);
  stroke-width: 1.65;
  fill: none;
}
path + path {
  stroke: var(--text-secondary);
}
.note {
  grid-column: 2/-1;
}
.invalid .note,
[role='alert'] {
  color: var(--danger-text);
}
.remember {
  display: inline-flex;
}
@container (max-width:545px) {
  .lengths.preset {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .lengths.preset button:first-child {
    grid-column: 1/-1;
  }
}
@container (max-width:530px) {
  .line {
    grid-template-columns: 43px minmax(0, 1fr) 52px minmax(0, 1fr) 57px;
    gap: 3px 5px;
    padding: 6px;
  }
  .duration {
    display: block;
  }
  .lengths {
    margin-top: 5px;
  }
  .strip button {
    padding-inline: 2px;
  }
  .modes {
    grid-template-columns: 1fr 1fr;
  }
}
@container (max-width:390px) {
  .lengths {
    grid-template-columns: repeat(3, 1fr);
  }
  .points {
    grid-template-columns: 1fr;
  }
  .line {
    grid-template-columns: 24px minmax(0, 1fr) 52px minmax(0, 1fr);
  }
  .number > span:first-child,
  .heading span:last-child {
    display: none;
  }
  .note,
  .time {
    grid-column: 1/-1;
    text-align: start;
  }
}
</style>
