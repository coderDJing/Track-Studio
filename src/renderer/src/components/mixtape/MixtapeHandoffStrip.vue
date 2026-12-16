<script setup lang="ts">
import { computed } from 'vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { useI18n } from 'vue-i18n'
import {
  quickStyles,
  lastSwapBeat,
  withSwapGap,
  swapGaps,
  type SwapTiming,
  strengths,
  type QuickStyle,
  type Strength
} from '../../composables/mixtape/studioHandoffStyle'
const custom = defineModel<boolean>('custom', { required: true })
const props = defineProps<{
  method?: { style: QuickStyle; strength: Strength } | null
  swap?: SwapTiming
  beats: number
  direct: boolean
  disabled: boolean
  playing: boolean
  names: string
  canPrevious?: boolean
  canNext?: boolean
}>()
const emit = defineEmits<{
  apply: [style: QuickStyle, strength: Strength]
  switchVolume: [timing?: SwapTiming]
  navigate: [direction: -1 | 1]
  listen: []
  details: []
}>()
const { t } = useI18n()
const swapLabel = computed(() =>
  t('mixtape.studio.swapGrip', { lane: t('mixtape.mixParamVolume') })
)
const action = computed(() => (props.swap ? 'volumeSwap' : (props.method?.style ?? '')))
function chooseMethod(event: Event) {
  const field = event.currentTarget as HTMLSelectElement
  const style = quickStyles.find((style) => style === field.value)
  const swap = field.value === 'volumeSwap'
  field.value = action.value
  if (swap) emit('switchVolume')
  if (style) emit('apply', style, props.method?.strength ?? 100)
}
const methodChoices = [...quickStyles, 'volumeSwap'] as const
function handleMethodWheel(event: WheelEvent) {
  if (props.disabled || !event.deltaY) return
  const index = methodChoices.indexOf(action.value as (typeof methodChoices)[number])
  const nextIndex =
    index < 0
      ? event.deltaY > 0
        ? 0
        : methodChoices.length - 1
      : Math.max(0, Math.min(methodChoices.length - 1, index + (event.deltaY > 0 ? 1 : -1)))
  if (nextIndex === index) return
  const choice = methodChoices[nextIndex]
  if (choice === 'volumeSwap') emit('switchVolume')
  else emit('apply', choice, props.method?.strength ?? 100)
}
const controls = computed(() => {
  const swap = props.swap
  if (swap)
    return swapGaps.map((n) => ({
      n,
      label: t('mixtape.studio.precision.beats', { n }),
      disabled: n > 0 && n >= lastSwapBeat(props.beats),
      apply: () => emit('switchVolume', withSwapGap(swap.beat, n))
    }))
  return strengths.map((n) => ({
    n,
    label: n + '%',
    disabled: !props.method,
    apply: () => props.method && emit('apply', props.method.style, n)
  }))
})
const current = computed(() => props.swap?.gap ?? props.method?.strength ?? 100)
const label = computed(() =>
  t(props.swap ? 'mixtape.studio.swapSpace' : 'mixtape.studio.handoff.strength')
)
function chooseAmount(event: Event) {
  const field = event.currentTarget as HTMLSelectElement
  const option = controls.value.find((o) => o.n === Number(field.value))
  field.value = String(current.value)
  if (option && !option.disabled) option.apply()
}
function handleAmountWheel(event: WheelEvent) {
  if (props.disabled || (!props.swap && !props.method)) return
  const enabled = controls.value.filter((item) => !item.disabled)
  const index = enabled.findIndex((item) => item.n === current.value)
  if (index < 0) return
  const nextIndex = Math.max(0, Math.min(enabled.length - 1, index + (event.deltaY < 0 ? 1 : -1)))
  if (nextIndex === index) return
  enabled[nextIndex].apply()
}
function handleNavWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  if (delta > 0 && props.canNext) emit('navigate', 1)
  else if (delta < 0 && props.canPrevious) emit('navigate', -1)
}
function handleTabWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  custom.value = delta > 0
}
function onButtonGroupKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const group = event.currentTarget as HTMLElement | null
  if (!group) return
  const buttons = [...group.querySelectorAll<HTMLButtonElement>('button:enabled')]
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (idx < 0 || buttons.length < 2) return
  event.preventDefault()
  event.stopPropagation()
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : (idx + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length
  buttons[nextIdx]?.focus({ preventScroll: true })
}
function onStripKeydown(event: KeyboardEvent) {
  if (
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  )
    return
  const target = event.target as HTMLElement | null
  if (target?.closest('select, input, textarea')) return
  if ((event.code === 'Space' || event.key === ' ') && !target?.closest('button')) {
    event.preventDefault()
    emit('listen')
  } else if ((event.code === 'BracketLeft' || event.key === '[') && props.canPrevious) {
    event.preventDefault()
    emit('navigate', -1)
  } else if ((event.code === 'BracketRight' || event.key === ']') && props.canNext) {
    event.preventDefault()
    emit('navigate', 1)
  } else if (event.code === 'KeyC') {
    event.preventDefault()
    custom.value = !custom.value
  } else if (event.code === 'KeyD' || event.code === 'KeyE') {
    event.preventDefault()
    emit('details')
  } else if (!custom.value && !props.disabled) {
    if (event.key >= '1' && event.key <= '9') {
      const choice = methodChoices[Number(event.key) - 1]
      if (!choice) return
      event.preventDefault()
      if (choice === 'volumeSwap') emit('switchVolume')
      else emit('apply', choice, props.method?.strength ?? 100)
    } else if (event.key === '-' || event.key === '=' || event.key === '+') {
      const enabled = controls.value.filter((item) => !item.disabled)
      const index = enabled.findIndex((item) => item.n === current.value)
      const next = enabled[index + (event.key === '-' ? -1 : 1)]
      if (index >= 0 && next) {
        event.preventDefault()
        next.apply()
      }
    } else if (event.key === '0' || event.key === 'Home' || event.code === 'KeyR') {
      const def = props.swap ? 0 : 100
      const targetCtrl = controls.value.find((item) => item.n === def && !item.disabled)
      if (targetCtrl && current.value !== def) {
        event.preventDefault()
        targetCtrl.apply()
      }
    }
  }
}
</script>
<template>
  <section
    class="handoff-strip"
    tabindex="-1"
    :class="{ 'is-custom': custom }"
    :aria-label="t('mixtape.studio.handoff.method')"
    @keydown="onStripKeydown"
  >
    <div
      v-if="canPrevious || canNext"
      class="handoff-nav"
      role="group"
      @wheel.prevent="handleNavWheel"
      @keydown="onButtonGroupKeydown"
    >
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        data-handoff-prev
        :disabled="!canPrevious"
        :title="t(canPrevious ? 'mixtape.previousTransition' : 'mixtape.noPreviousTransition')"
        :aria-label="t('mixtape.previousTransition')"
        @click="emit('navigate', -1)"
      >
        ‹
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        data-handoff-next
        :disabled="!canNext"
        :title="t(canNext ? 'mixtape.nextTransition' : 'mixtape.noNextTransition')"
        :aria-label="t('mixtape.nextTransition')"
        @click="emit('navigate', 1)"
      >
        ›
      </BubbleBoxTrigger>
    </div>
    <BubbleBoxTrigger tag="strong" :title="names" :only-when-overflow="true">{{
      names
    }}</BubbleBoxTrigger>
    <div
      class="method-tabs"
      role="group"
      :aria-label="t('mixtape.studio.handoff.method')"
      @wheel.prevent="handleTabWheel"
      @keydown="onButtonGroupKeydown"
    >
      <button type="button" data-cover-quick :aria-pressed="!custom" @click="custom = false">
        {{ t('mixtape.studio.fxPresets') }}
      </button>
      <button type="button" data-cover-custom :aria-pressed="custom" @click="custom = true">
        {{ t('mixtape.studio.handoff.custom') }}
      </button>
    </div>
    <slot v-if="custom" />
    <template v-else>
      <div class="handoff-choice">
        <select
          :value="action"
          data-cover-method
          :disabled="disabled"
          :aria-label="t('mixtape.studio.handoff.method')"
          @change="chooseMethod"
          @wheel.prevent="handleMethodWheel"
        >
          <option value="" disabled>
            {{ t(direct ? 'mixtape.studio.handoff.direct' : 'mixtape.studio.handoff.custom') }}
          </option>
          <option v-for="style in quickStyles" :key="style" :value="style">
            {{ t('mixtape.studio.handoff.' + style) }}
          </option>
          <option value="volumeSwap">{{ swapLabel }}</option>
        </select>
        <div
          role="group"
          :aria-label="t('mixtape.studio.handoff.method')"
          @wheel.prevent="handleMethodWheel"
          @keydown="onButtonGroupKeydown"
        >
          <button
            v-for="style in quickStyles"
            :key="style"
            type="button"
            :data-handoff-method="style"
            :disabled="disabled"
            :aria-pressed="method?.style === style"
            @click="emit('apply', style, method?.strength ?? 100)"
          >
            {{ t('mixtape.studio.handoff.' + style) }}
          </button>
          <button
            type="button"
            data-handoff-method="volumeSwap"
            :aria-pressed="!!swap"
            :disabled="disabled"
            @click="emit('switchVolume')"
          >
            {{ swapLabel }}
          </button>
        </div>
      </div>
      <div class="handoff-choice">
        <span>{{ label }}</span>
        <select
          data-cover-amount
          :value="current"
          :disabled="disabled || (!swap && !method)"
          :aria-label="label"
          @change="chooseAmount"
          @wheel.prevent="handleAmountWheel"
        >
          <option v-for="item in controls" :key="item.n" :value="item.n" :disabled="item.disabled">
            {{ item.label }}
          </option>
        </select>
        <div
          role="group"
          :aria-label="label"
          @wheel.prevent="handleAmountWheel"
          @keydown="onButtonGroupKeydown"
        >
          <button
            v-for="item in controls"
            :key="item.n"
            :data-handoff-strength="swap ? undefined : item.n"
            :data-handoff-gap="swap ? item.n : undefined"
            type="button"
            :disabled="disabled || item.disabled"
            :aria-pressed="!item.disabled && current === item.n"
            @click="item.apply()"
          >
            {{ item.label }}
          </button>
        </div>
      </div>
    </template>
    <div class="handoff-actions">
      <button class="listen" type="button" :aria-pressed="playing" @click="emit('listen')">
        {{ t(playing ? 'mixtape.studio.handoff.stop' : 'mixtape.studio.handoff.listen') }}
      </button>
      <button class="details" type="button" @click="emit('details')">
        {{ t('mixtape.studio.workspace.details') }} <span aria-hidden="true">›</span>
      </button>
    </div>
  </section>
</template>
<style scoped>
.handoff-strip {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin: 0 8px;
  padding: 4px 8px;
  background: var(--bg-elev);
  border-bottom: 1px solid var(--border);
  font-size: 11px;
  color: var(--text-secondary);
}
strong {
  color: var(--text);
  flex: 1;
  min-width: 0;
  max-width: clamp(16ch, 24vw, 42ch);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
[role='group'] {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 3px;
  overflow: hidden;
}
button {
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  height: 22px;
  padding: 0 6px;
  cursor: pointer;
  white-space: nowrap;
}
button + button {
  border-left: 1px solid var(--border);
}
button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--studio-transition) 18%, var(--bg));
  color: var(--text);
}
button:hover:enabled {
  background: var(--bg-hover);
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.handoff-choice,
.handoff-actions {
  display: flex;
  align-items: center;
  gap: 5px;
}
.handoff-actions {
  margin-inline-start: auto;
  white-space: nowrap;
}
.handoff-choice select {
  display: none;
}
@media (max-width: 1190px) {
  .handoff-choice [role='group'] {
    display: none;
  }
  .handoff-choice select {
    display: block;
    max-width: 16ch;
    height: 24px;
    border-radius: 3px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    font: inherit;
  }
}
@media (max-width: 930px) {
  .is-custom strong {
    display: none;
  }
}
@media (max-width: 620px) {
  strong {
    display: none;
  }
}
.handoff-nav {
  flex: none;
}
.handoff-nav button {
  min-width: 22px;
  padding: 0 5px;
}
.listen {
  border: 1px solid var(--border);
  border-radius: 3px;
}
button:focus-visible {
  outline: 1px solid var(--studio-transition);
  outline-offset: -2px;
}
</style>
