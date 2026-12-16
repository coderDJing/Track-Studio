<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatPitchOffset } from '@shared/keyDisplay'
import { keyGlides, keyRamp, keyTargets, pairKeys, type KeyChange } from '@shared/mixtapeKeyChange'
import { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import type { StudioTransitionFxControls } from '../../composables/mixtape/useStudioTransitionFx'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import { useAnchoredPopover } from '../../composables/useAnchoredPopover'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{
  row: TransitionDirectoryRow
  control: NonNullable<StudioTransitionFxControls['keyControl']>
  sourceDurationOf: Parameters<typeof transitionMusicalClock>[1]
  busy: boolean
  locked?: boolean
  externalAnchor?: HTMLElement
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const anchor = useTemplateRef<HTMLElement>('anchor')
const panel = useTemplateRef<HTMLElement>('panel')
const open = ref(false)
const trigger = computed(() => props.externalAnchor ?? anchor.value)
const panelStyle = useAnchoredPopover(open, trigger, panel, {
  width: 340,
  maxHeight: () => 315,
  center: true
})
function closeFromKeyboard() {
  open.value = false
  const button = props.externalAnchor ?? anchor.value?.querySelector('button')
  button?.focus({ preventScroll: true })
}
function toggle() {
  if (open.value) {
    open.value = false
    return
  }
  panel.value?.showPopover()
  open.value = true
}
onMounted(() => {
  if (props.externalAnchor) toggle()
})
watch(open, (value) => {
  if (!value) {
    panel.value?.hidePopover()
    emit('close')
    drag.value = undefined
  }
})
watch(
  () => panelStyle.value.visibility,
  (v) => {
    if (v === 'visible') panel.value?.focus({ preventScroll: true })
  },
  { flush: 'post' }
)
const saved = computed(() => props.control.current)
const drag = ref<number>()
const keys = computed(() => pairKeys(props.row.items[0].track, props.row.items[1].track))
const mode = computed(() => saved.value?.mode ?? 'off')
const beats = computed(() => {
  const { items, start, end } = props.row
  const clock = transitionMusicalClock(items[0], props.sourceDurationOf)
  return Math.max(0.001, clock.beatAt(end) - clock.beatAt(start))
})
const pivot = computed(() => drag.value ?? saved.value?.pivot ?? 0.5)
const glide = computed(() => saved.value?.glide ?? 0)
const timing = computed(() => ({ pivot: pivot.value, glide: glide.value }))
const ramp = computed(() => keyRamp({ mode: 'swap', ...timing.value }, beats.value))
const targets = computed(() => saved.value && keyTargets(keys.value, saved.value))
const sides = computed(
  () =>
    [
      {
        field: 'out',
        name: t('mixtape.studio.keyOutgoing'),
        source: keys.value.first,
        target: targets.value?.after,
        amount: targets.value?.out ?? 0
      },
      {
        field: 'into',
        name: t('mixtape.studio.keyIncoming'),
        source: keys.value.second,
        target: targets.value?.before,
        amount: targets.value?.into ?? 0
      }
    ] as const
)
const hint = computed(() => {
  if (mode.value === 'manual') return 'keyManualHint'
  if (keys.value.steps === null) return 'keyMissing'
  if (!keys.value.steps) return 'keySame'
  if (props.row.items.some((i) => i.track.masterTempo === false)) return 'keySource'
  return 'keyControlHint'
})
function save(next: KeyChange | null) {
  if (!props.busy) void props.control.save(next)
}
function manual() {
  return {
    mode: 'manual' as const,
    ...timing.value,
    out: targets.value?.out ?? 0,
    into: targets.value?.into ?? 0
  }
}
function choose(next: 'off' | 'manual' | 'swap') {
  if (next === mode.value) return
  save(next === 'off' ? null : next === 'swap' ? { mode: next, ...timing.value } : manual())
}
function shift(field: 'out' | 'into', value: number) {
  if (Math.abs(value) <= 6) save({ ...manual(), [field]: value })
}
function setTiming(next: Partial<Pick<KeyChange, 'pivot' | 'glide'>>) {
  if (saved.value) save({ ...saved.value, ...next })
}
function path(side: (typeof sides.value)[number]) {
  const center = side.field === 'out' ? 19 : 59
  const scale = Math.max(2, ...sides.value.map((s) => Math.abs(s.amount)))
  const delta = (side.amount * 14) / scale
  const a = side.field === 'out' ? center : center - delta
  const b = side.field === 'out' ? center - delta : center
  return 'M0 ' + a + ' H' + ramp.value.start * 300 + ' L' + ramp.value.end * 300 + ' ' + b + ' H300'
}
function readSlider(e: Event) {
  const unit = (e.target as HTMLInputElement).valueAsNumber
  return unit === 0 || unit === 1 || beats.value < 2
    ? unit
    : Math.min(1, Math.round(unit * beats.value) / beats.value)
}
function moveBy(step: number) {
  setTiming({ pivot: Math.min(1, Math.max(0, pivot.value + step / Math.max(1, beats.value))) })
}
function wheelPivot(e: WheelEvent) {
  if (props.locked || props.busy || !saved.value || !e.deltaY) return
  const step = (e.shiftKey ? 4 : 1) * (e.deltaY < 0 ? 1 : -1)
  moveBy(step)
}
function wheelShift(field: 'out' | 'into', current: number, e: WheelEvent) {
  if (props.locked || props.busy || !e.deltaY) return
  shift(field, current + (e.deltaY < 0 ? 1 : -1))
}
function release(e: Event) {
  setTiming({ pivot: readSlider(e) })
  drag.value = undefined
}
const options = ['off', 'swap', 'manual'] as const
const labels = { off: 'keyOff', swap: 'keySwap', manual: 'keyManual' }
const position = computed(() =>
  t('mixtape.studio.keyPosition', { n: Number((pivot.value * beats.value).toFixed(2)) })
)
function wheelKeyMode(e: WheelEvent) {
  if (props.locked || props.busy) return
  const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
  if (!delta) return
  const enabled = options.filter((o) => !(o === 'swap' && !keys.value.steps))
  const idx = enabled.indexOf(mode.value)
  const next = enabled[Math.max(0, Math.min(enabled.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next !== mode.value) choose(next)
}
function wheelKeyGlide(e: WheelEvent) {
  if (props.locked || props.busy || !saved.value) return
  const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
  if (!delta) return
  const idx = keyGlides.indexOf(glide.value as (typeof keyGlides)[number])
  const next =
    keyGlides[
      Math.max(0, Math.min(keyGlides.length - 1, (idx < 0 ? 0 : idx) + (delta > 0 ? 1 : -1)))
    ]
  if (next !== undefined && next !== glide.value) setTiming({ glide: next })
}
function handleModeRowKeydown(e: KeyboardEvent) {
  if (props.locked || props.busy || e.ctrlKey || e.metaKey || e.altKey) return
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
  const host = e.currentTarget as HTMLElement | null
  if (!host) return
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button[data-key-mode]:enabled')]
  if (buttons.length < 2) return
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  e.preventDefault()
  e.stopPropagation()
  const nextIdx =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? buttons.length - 1
        : ((idx < 0 ? 0 : idx) + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) %
          buttons.length
  const nextBtn = buttons[nextIdx]
  const modeVal = nextBtn?.dataset.keyMode as 'off' | 'swap' | 'manual' | undefined
  if (modeVal) choose(modeVal)
  nextBtn?.focus({ preventScroll: true })
}
function handlePivotKeydown(e: KeyboardEvent) {
  if (props.locked || props.busy || !saved.value || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'Home' || (!e.shiftKey && (e.key === '0' || e.code === 'KeyR'))) {
    e.preventDefault()
    setTiming({ pivot: 0.5 })
  } else if (e.key === 'End') {
    e.preventDefault()
    setTiming({ pivot: 1 })
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
    e.preventDefault()
    moveBy(e.shiftKey ? -4 : -1)
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
    e.preventDefault()
    moveBy(e.shiftKey ? 4 : 1)
  } else if (e.key === 'PageDown' || e.key === 'PageUp') {
    e.preventDefault()
    moveBy(e.key === 'PageUp' ? 4 : -4)
  }
}
function handlePanelKeydown(e: KeyboardEvent) {
  e.stopPropagation()
  if (e.key === 'Escape') {
    e.preventDefault()
    closeFromKeyboard()
    return
  }
  if (props.locked || props.busy || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
  if (e.target instanceof HTMLElement && e.target.closest('input,select,textarea')) return
  if (!e.shiftKey && (e.key === '1' || e.key === '2' || e.key === '3')) {
    const pick = options[Number(e.key) - 1]
    if (pick && !(pick === 'swap' && !keys.value.steps)) {
      e.preventDefault()
      choose(pick)
    }
    return
  }
  if (!saved.value) return
  if (!e.shiftKey && (e.key === '0' || e.code === 'KeyR')) {
    e.preventDefault()
    setTiming({ pivot: 0.5 })
  } else if (!e.shiftKey && e.code === 'KeyG') {
    e.preventDefault()
    const idx = keyGlides.indexOf(glide.value as (typeof keyGlides)[number])
    const next = keyGlides[(idx + 1) % keyGlides.length]
    if (next !== undefined) setTiming({ glide: next })
  } else if (
    e.code === 'BracketLeft' ||
    e.code === 'BracketRight' ||
    e.key === '[' ||
    e.key === ']'
  ) {
    e.preventDefault()
    const dir = e.code === 'BracketRight' || e.key === ']' ? 1 : -1
    moveBy(dir * (e.shiftKey ? 4 : 1))
  }
}
</script>

<template>
  <span v-if="!externalAnchor" ref="anchor" class="key-anchor">
    <BubbleBoxTrigger
      tag="button"
      type="button"
      data-transition-key
      :aria-label="t('mixtape.studio.keyControl')"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-pressed="!!saved"
      :title="t('mixtape.studio.keyControlHint')"
      @click="toggle"
    >
      <span aria-hidden="true">♫</span>
      {{ t(saved ? 'mixtape.studio.' + labels[mode] : 'columns.key') }} ▾
    </BubbleBoxTrigger>
  </span>
  <div
    ref="panel"
    popover="auto"
    class="key-panel"
    :class="{ reversed: row.items[0].laneIndex === 1 }"
    role="dialog"
    tabindex="-1"
    :aria-label="t('mixtape.studio.keyControl')"
    :style="panelStyle"
    @toggle="!panel?.matches(':popover-open') && (open = false)"
    @keydown="handlePanelKeydown"
  >
    <div class="key-modes" @wheel.prevent="wheelKeyMode" @keydown="handleModeRowKeydown">
      <button
        v-for="option in options"
        :key="option"
        type="button"
        :data-key-mode="option"
        :aria-pressed="mode === option"
        :aria-disabled="busy || (option === 'swap' && !keys.steps)"
        :disabled="locked || (option === 'swap' && !keys.steps)"
        @click="choose(option)"
      >
        {{ t('mixtape.studio.' + labels[option]) }}
      </button>
    </div>
    <div v-for="side in sides" :key="side.field" class="key-side" :class="side.field">
      <strong>{{ side.name }}</strong>
      <span
        >{{ (side.field === 'out' ? side.source : side.target || side.source) || '—' }} →
        {{ (side.field === 'into' ? side.source : side.target || side.source) || '—' }}</span
      >
      <div class="shift-buttons" @wheel.prevent="wheelShift(side.field, side.amount, $event)">
        <BubbleBoxTrigger
          v-for="step in [-1, 0, 1]"
          :key="step"
          tag="span"
          :title="
            t(
              step === 0
                ? 'mixtape.trackPitch.reset'
                : step < 0
                  ? 'mixtape.trackPitch.down'
                  : 'mixtape.trackPitch.up'
            )
          "
        >
          <button
            type="button"
            :data-key-shift="side.field + step"
            :aria-label="
              side.name +
              ' ' +
              t(
                step === 0
                  ? 'mixtape.trackPitch.reset'
                  : step < 0
                    ? 'mixtape.trackPitch.down'
                    : 'mixtape.trackPitch.up'
              )
            "
            :aria-disabled="busy || (!step && !side.amount) || Math.abs(side.amount + step) > 6"
            :disabled="locked || (!step && !side.amount) || Math.abs(side.amount + step) > 6"
            @click="shift(side.field, step ? side.amount + step : 0)"
          >
            {{ step === 0 ? formatPitchOffset(side.amount) : step < 0 ? '−' : '+' }}
          </button>
        </BubbleBoxTrigger>
      </div>
    </div>
    <div class="key-chart" :class="{ inactive: !saved }">
      <svg viewBox="0 0 300 78" preserveAspectRatio="none" aria-hidden="true">
        <rect
          :x="ramp.start * 300"
          :width="(ramp.end - ramp.start) * 300"
          height="78"
          fill="currentColor"
          opacity=".1"
        />
        <path d="M0 19H300 M0 59H300" stroke="currentColor" stroke-dasharray="2 3" opacity=".3" />
        <path
          v-for="side in sides"
          :key="side.field"
          :class="side.field"
          :d="path(side)"
          stroke="currentColor"
          stroke-width="2"
          fill="none"
        />
        <path :d="'M' + 300 * pivot + ' 0V78'" stroke="currentColor" stroke-width="1.5" />
        <circle :cx="300 * pivot" cy="39" r="4" fill="currentColor" />
      </svg>
      <input
        type="range"
        min="0"
        max="1"
        step="any"
        data-key-pivot
        :value="pivot"
        :aria-label="t('mixtape.studio.keyPivot')"
        :aria-valuetext="position"
        :disabled="locked || !saved"
        :aria-disabled="busy"
        @pointerdown="busy && $event.preventDefault()"
        @input="!busy && (drag = readSlider($event))"
        @change="release"
        @pointercancel="drag = undefined"
        @keydown="handlePivotKeydown"
        @wheel.prevent="wheelPivot"
        @dblclick="setTiming({ pivot: 0.5 })"
      />
    </div>
    <div class="key-timing">
      <BubbleBoxTrigger tag="span" :title="t('mixtape.studio.keyTip')">
        <button
          type="button"
          :aria-disabled="busy || !saved"
          :disabled="locked || !saved"
          @click="setTiming({ pivot: 0.5 })"
        >
          {{ t('mixtape.studio.keyPivot') }} · {{ position }}
        </button>
      </BubbleBoxTrigger>
      <label @dblclick="setTiming({ glide: 0 })"
        >{{ t('mixtape.studio.keyGlide') }}
        <select
          data-key-glide
          :value="glide"
          :disabled="busy || !saved"
          @change="setTiming({ glide: Number(($event.target as HTMLSelectElement).value) })"
          @wheel.prevent="wheelKeyGlide"
        >
          <option v-for="n in keyGlides" :key="n" :value="n">
            {{ n ? t('mixtape.studio.delayBeatUnit', { n }) : t('mixtape.studio.keyInstant') }}
          </option>
        </select>
      </label>
    </div>
    <p>{{ locked ? t('mixtape.pairLocked') : t('mixtape.studio.' + hint) }}</p>
  </div>
</template>
<style scoped>
.key-panel {
  position: fixed;
  inset: auto;
  margin: 0;
  box-sizing: border-box;
  padding: 10px;
  overflow: auto;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border);
  box-shadow: 0 4px 18px var(--mixtape-menu-shadow);
  border-radius: 5px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.key-panel:focus {
  outline: none;
}
.key-modes {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 3px;
  margin-bottom: 8px;
}
.key-modes button[aria-pressed='true'],
.key-modes button:hover:enabled {
  color: var(--text);
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, var(--bg));
}
.key-side {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  align-items: center;
  margin: 4px 0;
}
.out,
.reversed .into {
  color: var(--studio-deck-a);
}
.into,
.reversed .out {
  color: var(--studio-deck-b);
}
.shift-buttons,
.key-timing,
.key-timing label {
  display: flex;
  align-items: center;
  gap: 3px;
}
.key-panel .shift-buttons button {
  min-width: 25px;
  padding-inline: 4px;
}
.key-panel .shift-buttons button[data-key-shift$='0'] {
  min-width: 35px;
}
.key-timing {
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 5px;
  color: var(--text-secondary);
}
.key-timing select {
  font: inherit;
  background: var(--bg);
  color: var(--text);
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 3px;
}
.key-chart {
  position: relative;
  height: 70px;
  color: var(--studio-amber);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 3px;
  margin: 8px 0;
}
.key-chart.inactive {
  opacity: 0.5;
}
.key-chart svg,
.key-chart input {
  position: absolute;
  inset: 0;
  height: 100%;
  width: 100%;
  margin: 0;
}
.key-chart input {
  cursor: ew-resize;
  opacity: 0;
}
.key-chart input::-webkit-slider-thumb {
  appearance: none;
  width: 1px;
}
.key-chart:focus-within {
  outline: 1px solid var(--accent);
}
.key-panel p {
  margin: 7px 0 0;
  min-height: 2lh;
  line-height: 1.4;
  color: var(--text-secondary);
  white-space: normal;
}
</style>
