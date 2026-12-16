<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  studioFxGroups,
  STUDIO_FILTER_Q,
  STUDIO_FILTER_MIN_Q,
  STUDIO_FILTER_MAX_Q,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import type MixtapeFxPad from './MixtapeFxPad.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  effect: StudioTransitionEffect
  surface: InstanceType<typeof MixtapeFxPad>
  feedback: number
  disabled: boolean
}>()
const { t } = useI18n()
const sliders = computed(() => {
  const filter = props.effect === 'filter'
  const delay = studioFxGroups.time.some((e) => e === props.effect)
  const p = props.surface.position
  return [
    {
      axis: 'amount' as const,
      label: t(
        filter
          ? 'mixtape.studio.deckFilter'
          : delay
            ? 'mixtape.studio.delaySend'
            : 'mixtape.studio.fxLiveAmount'
      ),
      low: filter ? -1 : 0,
      high: 1,
      step: 0.01,
      neutral: 0,
      value: p.amount,
      display: Math.round(100 * p.amount) + '%'
    },
    ...(filter
      ? [
          {
            axis: 'q' as const,
            label: 'Q',
            low: STUDIO_FILTER_MIN_Q,
            high: STUDIO_FILTER_MAX_Q,
            step: 0.01,
            neutral: STUDIO_FILTER_Q,
            value: p.q,
            display: p.q.toFixed(2)
          }
        ]
      : []),
    ...(props.effect === 'pitch'
      ? [
          {
            axis: 'pitch' as const,
            label: t('mixtape.studio.pitchAxis'),
            low: -12,
            high: 12,
            step: 0.1,
            neutral: 0,
            value: p.pitch ?? 7,
            display: (p.pitch ?? 7).toFixed(1)
          }
        ]
      : []),
    ...(props.effect === 'trans'
      ? [
          {
            axis: 'gateWidth' as const,
            label: t('mixtape.studio.gateWidth'),
            low: 0,
            high: 1,
            step: 0.01,
            neutral: 0.5,
            value: p.gateWidth ?? 0.5,
            display: Math.round(100 * (p.gateWidth ?? 0.5)) + '%'
          }
        ]
      : []),
    ...(delay
      ? [
          {
            axis: 'feedbackScale' as const,
            label: t('mixtape.studio.delayFeedback'),
            low: 0,
            high: 1,
            step: 0.01,
            neutral: 1,
            value: p.feedbackScale ?? 1,
            display: Math.round(100 * (p.feedbackScale ?? 1) * props.feedback) + '%'
          }
        ]
      : [])
  ]
})
function resetAxis(
  axis: 'amount' | 'q' | 'pitch' | 'gateWidth' | 'feedbackScale',
  neutral: number
) {
  if (props.disabled) return
  props.surface.slide(axis, neutral)
  props.surface.stopSlide()
}
function resetAllAxes() {
  if (props.disabled) return
  for (const item of sliders.value) {
    props.surface.slide(item.axis, item.neutral)
  }
  props.surface.stopSlide()
}
function onAxisKeydown(item: (typeof sliders.value)[number], event: KeyboardEvent) {
  if (props.disabled || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (event.shiftKey && !event.repeat && event.code === 'KeyR') {
    event.preventDefault()
    resetAllAxes()
  } else if (
    !event.shiftKey &&
    !event.repeat &&
    (event.key === 'Home' || event.key === '0' || event.code === 'KeyR')
  ) {
    event.preventDefault()
    resetAxis(item.axis, item.neutral)
  } else if (!event.shiftKey && !event.repeat && event.key === 'End') {
    event.preventDefault()
    props.surface.slide(item.axis, item.high)
    props.surface.stopSlide()
  } else if (event.key === 'PageUp' || event.key === 'PageDown') {
    event.preventDefault()
    const delta = (event.key === 'PageUp' ? 1 : -1) * item.step * 10
    const next = Math.min(item.high, Math.max(item.low, Number((item.value + delta).toFixed(4))))
    if (next !== item.value) {
      props.surface.slide(item.axis, next)
      props.surface.stopSlide()
    }
  } else if (
    !event.shiftKey &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    const container = (event.currentTarget as HTMLElement | null)?.closest('.live-faders')
    const inputs = container
      ? [...container.querySelectorAll<HTMLInputElement>('input[type="range"]:enabled')]
      : []
    const idx = inputs.indexOf(event.currentTarget as HTMLInputElement)
    const dir = event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    const nextInput = inputs[(idx + dir + inputs.length) % inputs.length]
    if (idx >= 0 && nextInput && inputs.length > 1) {
      event.preventDefault()
      nextInput.focus({ preventScroll: true })
    }
  }
}
function wheelAxis(item: (typeof sliders.value)[number], event: WheelEvent) {
  if (props.disabled) return
  const dir = event.deltaY < 0 ? 1 : event.deltaY > 0 ? -1 : 0
  if (!dir) return
  const delta = dir * item.step * (event.shiftKey ? 1 : 5)
  const next = Math.min(item.high, Math.max(item.low, Number((item.value + delta).toFixed(4))))
  if (next === item.value) return
  props.surface.slide(item.axis, next)
  props.surface.stopSlide()
}
</script>
<template>
  <BubbleBoxTrigger
    tag="div"
    :title="t('mixtape.studio.fxSlideHint')"
    class="live-faders"
    :class="{ writing: surface.recording }"
  >
    <label v-for="(item, i) of sliders" :key="item.axis">
      <span @dblclick="resetAxis(item.axis, item.neutral)"
        >{{ item.label }}
        <b v-if="!i">{{
          t(surface.recording ? 'mixtape.studio.fxWriteMode' : 'mixtape.studio.fxListenMode')
        }}</b></span
      >
      <output
        @dblclick="resetAxis(item.axis, item.neutral)"
        @wheel.prevent.stop="wheelAxis(item, $event)"
        >{{ item.display }}</output
      >
      <input
        type="range"
        :data-live-fx="item.axis"
        :min="item.low"
        :max="item.high"
        :step="item.step"
        :value="item.value"
        :disabled="disabled"
        @input="surface.slide(item.axis, ($event.target as HTMLInputElement).valueAsNumber)"
        @change="surface.stopSlide()"
        @dblclick="resetAxis(item.axis, item.neutral)"
        @wheel.prevent.stop="wheelAxis(item, $event)"
        @keydown="onAxisKeydown(item, $event)"
        @pointercancel="surface.stopSlide()"
        @lostpointercapture="surface.stopSlide()"
        @blur="surface.stopSlide()"
      />
    </label>
  </BubbleBoxTrigger>
</template>
<style scoped>
.live-faders {
  display: grid;
  gap: 3px;
  flex: auto;
  align-content: center;
  min-width: 112px;
}
label {
  display: grid;
  grid-template-columns: 1fr auto;
  font-variant-numeric: tabular-nums;
  gap: 1px;
}
output {
  cursor: pointer;
}
b {
  font-weight: 500;
  color: var(--studio-sample);
}
.writing b {
  color: var(--studio-amber);
}
input {
  width: 100%;
  height: 14px;
  grid-column: 1/-1;
  accent-color: var(--studio-sample);
  margin: 0;
  cursor: pointer;
}
@container fx (max-height: 155px) and (min-width: 526px) {
  .live-faders {
    gap: 1px;
  }
  label {
    gap: 0;
    line-height: 12px;
    font-size: 10px;
  }
  input {
    height: 10px;
  }
}
.writing input {
  accent-color: var(--studio-amber);
}
input:focus-visible {
  outline: 1px solid var(--studio-transition);
}
</style>
