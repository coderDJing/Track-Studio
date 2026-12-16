<script setup lang="ts">
import { computed, ref } from 'vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { useI18n } from 'vue-i18n'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
const props = defineProps<{ studio: ReturnType<typeof useMixtapeStudioUi>; disabled: boolean }>()
const { t } = useI18n()
const rootRef = ref<HTMLElement>()
const { model, apply } = props.studio.tempo
const modes = ['full', 'half'] as const
const automatic = computed(() => props.studio.tempoLane.mode.value === 'glide')
const target = computed(
  () => model.value && (automatic.value || model.value.free ? model.value.to : model.value.exitBpm)
)
function custom() {
  props.studio.openTempoLane()
  void apply('custom')
}
const allModes = ['full', 'half', 'custom'] as const
function onTempoModeWheel(event: WheelEvent) {
  const curModel = model.value
  if (props.disabled || !curModel || !automatic.value || curModel.free || curModel.same) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = allModes.indexOf(curModel.mode as (typeof allModes)[number])
  if (idx < 0) return
  const next = allModes[Math.max(0, Math.min(allModes.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (!next || next === curModel.mode) return
  if (next === 'custom') custom()
  else void apply(next)
}
function activateMode(next: (typeof allModes)[number], focus = false) {
  const curModel = model.value
  if (props.disabled || !curModel || !automatic.value || curModel.free || curModel.same) return
  if (next !== curModel.mode) {
    if (next === 'custom') custom()
    else void apply(next)
  }
  if (focus) {
    rootRef.value
      ?.querySelector<HTMLButtonElement>(`[data-handoff-tempo="${next}"]`)
      ?.focus({ preventScroll: true })
  }
}
function onTempoKeydown(event: KeyboardEvent) {
  const curModel = model.value
  if (
    props.disabled ||
    !curModel ||
    !automatic.value ||
    curModel.free ||
    curModel.same ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.isComposing
  )
    return
  if (event.key >= '1' && event.key <= '3') {
    event.preventDefault()
    event.stopPropagation()
    activateMode(allModes[Number(event.key) - 1], true)
    return
  }
  if (!event.shiftKey && !event.repeat) {
    if (
      event.key === 'Home' ||
      event.key === '0' ||
      event.code === 'KeyR' ||
      event.code === 'KeyF'
    ) {
      event.preventDefault()
      event.stopPropagation()
      activateMode('full', true)
      return
    }
    if (event.code === 'KeyH') {
      event.preventDefault()
      event.stopPropagation()
      activateMode('half', true)
      return
    }
    if (event.key === 'End' || event.code === 'KeyC') {
      event.preventDefault()
      event.stopPropagation()
      activateMode('custom', true)
      return
    }
  }
  if (
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight' ||
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    const idx = allModes.indexOf(curModel.mode as (typeof allModes)[number])
    if (idx < 0) return
    event.preventDefault()
    event.stopPropagation()
    const dir =
      event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    const next = allModes[(idx + dir + allModes.length) % allModes.length]
    activateMode(next, true)
  }
}
</script>
<template>
  <div
    v-if="model"
    ref="rootRef"
    class="handoff-tempo"
    role="group"
    :aria-label="t('mixtape.studio.precision.tempo')"
    @wheel.prevent="onTempoModeWheel"
    @keydown="onTempoKeydown"
  >
    <span :class="{ free: model.free }"
      >{{ Number(model.from.toFixed(1))
      }}<template v-if="target && (model.free || Math.abs(target - model.from) > 0.01)">
        {{ model.free ? ' / ' : ' → ' }} {{ Number(target.toFixed(1)) }}</template
      >
      BPM</span
    >
    <small v-if="automatic && !model.free && model.same">{{
      t('mixtape.studio.precision.steady')
    }}</small>
    <template v-else-if="automatic && !model.free"
      ><button
        v-for="mode in modes"
        :key="mode"
        type="button"
        :data-handoff-tempo="mode"
        :disabled="disabled"
        :aria-pressed="model.mode === mode"
        @click="apply(mode)"
      >
        <svg viewBox="0 0 20 12" aria-hidden="true" :class="{ down: model.from > model.to }">
          <path :d="mode === 'half' ? 'M1 10h9l9-8' : 'M1 10l18-8'" /></svg
        >{{ t('mixtape.studio.precision.' + mode) }}
      </button>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        data-handoff-tempo="custom"
        :title="t('mixtape.studio.tempoCustomHint')"
        :disabled="disabled"
        :aria-pressed="model.mode === 'custom'"
        @click="custom"
      >
        <svg viewBox="0 0 20 12" aria-hidden="true" :class="{ down: model.from > model.to }">
          <path d="M1 10h6l12-8M7 6v6" />
        </svg>
        {{ t('mixtape.studio.tempoCustom') }}
      </BubbleBoxTrigger>
    </template>
  </div>
</template>
<style scoped>
.handoff-tempo {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.handoff-tempo span,
.handoff-tempo small {
  font-size: 11px;
  color: var(--text-secondary);
}
.handoff-tempo {
  border-inline-start: 1px solid var(--border);
  padding-inline-start: 7px;
  font-variant-numeric: tabular-nums;
}
.handoff-tempo .free {
  color: var(--danger-text);
}
.handoff-tempo button {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  background: var(--bg);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 2px 5px;
  cursor: pointer;
}
.handoff-tempo button[aria-pressed='true'] {
  border-color: var(--studio-transition);
  color: var(--studio-transition);
}
svg {
  width: 15px;
  height: 10px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
}
.down {
  transform: scaleY(-1);
}
button:focus-visible {
  outline: 1px solid var(--studio-transition);
}
</style>
