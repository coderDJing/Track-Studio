<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMixtapeShortcutLabels } from '../../composables/mixtape/useMixtapeShortcutLabels'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import {
  formatCueOverlapTime,
  type MixtapeCueOverlapPlan
} from '../../composables/mixtape/mixtapeCueOverlap'

const props = defineProps<{
  summary?: MixtapeCueOverlapPlan
  pitchCount: number
  count: number
  sync: boolean
  busy: boolean
  ready: boolean
}>()
const choice = defineModel<number>('choice', { required: true })
const step = defineModel<number>({ required: true })
const emit = defineEmits<{ apply: []; close: [] }>()
const { t } = useI18n()
const { isMac, formatChord } = useMixtapeShortcutLabels()
const steps = ['harmonizeIntro', 'harmonizeOrder', 'harmonizeMix']
const total = computed(() => {
  const plan = props.summary
  return plan && (plan.valid || plan.unchanged)
    ? t('mixtape.studio.harmonizeTotal', {
        n: plan.trackCount,
        joins: plan.rows.filter((r) => r.join).length,
        time: formatCueOverlapTime(plan.durationSec)
      })
    : ''
})
function onProposalWheel(event: WheelEvent) {
  if (props.busy || props.count < 2) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  choice.value = (choice.value + (delta > 0 ? 1 : -1) + props.count) % props.count
}
function onStepWheel(event: WheelEvent) {
  if (props.busy) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const next = Math.max(0, Math.min(steps.length - 1, step.value + (delta > 0 ? 1 : -1)))
  if (next !== step.value) step.value = next
}
function onStepNavKeydown(event: KeyboardEvent) {
  if (props.busy || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
    return
  event.preventDefault()
  event.stopPropagation()
  const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight'
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? steps.length - 1
        : Math.max(0, Math.min(steps.length - 1, step.value + (forward ? 1 : -1)))
  if (next !== step.value) step.value = next
  const nav = event.currentTarget as HTMLElement | null
  nav?.querySelector<HTMLButtonElement>(`button[data-step="${next}"]`)?.focus({
    preventScroll: true
  })
}
function onHarmonizeKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.repeat) return
  const command = isMac.value ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (command && !event.altKey && event.key === 'Enter' && props.ready && !props.busy) {
    event.preventDefault()
    emit('apply')
    return
  }
  if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key === 'Escape' && !props.busy) {
    event.preventDefault()
    emit('close')
    return
  }
  if (
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    props.busy ||
    (event.target instanceof Element &&
      event.target.closest('input,select,textarea,[contenteditable="true"]'))
  )
    return
  if (/^[1-3]$/.test(event.key)) {
    const nextStep = Number(event.key) - 1
    if (nextStep >= 0 && nextStep < steps.length && nextStep !== step.value) {
      event.preventDefault()
      step.value = nextStep
    }
    return
  }
  if (event.key === 'PageUp' || event.key === 'PageDown') {
    const nextStep = Math.max(
      0,
      Math.min(steps.length - 1, step.value + (event.key === 'PageDown' ? 1 : -1))
    )
    if (nextStep !== step.value) {
      event.preventDefault()
      step.value = nextStep
    }
    return
  }
  if (props.count < 2) return
  if (event.key === '[' || event.code === 'BracketLeft') {
    event.preventDefault()
    choice.value = (choice.value - 1 + props.count) % props.count
  } else if (event.key === ']' || event.code === 'BracketRight') {
    event.preventDefault()
    choice.value = (choice.value + 1) % props.count
  } else if ((event.key === '0' || event.key === 'Home') && choice.value !== 0) {
    event.preventDefault()
    choice.value = 0
  } else if (event.key === 'End' && choice.value !== props.count - 1) {
    event.preventDefault()
    choice.value = props.count - 1
  }
}
</script>

<template>
  <div class="harmonize" data-harmonize-steps @keydown="onHarmonizeKeydown">
    <header>
      <strong>{{ t('mixtape.studio.harmonize') }}</strong>
      <span class="summary">{{ total }}</span>
      <span v-if="pitchCount">{{
        t('mixtape.harmonicOrder.applyOrderPitch', { n: pitchCount })
      }}</span>
      <div v-if="count > 1" class="variations" @wheel.prevent="onProposalWheel">
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          data-prev-order
          :disabled="busy"
          :title="t('mixtape.studio.harmonizePrevProposal')"
          shortcut="["
          :aria-label="t('mixtape.studio.harmonizePrevProposal')"
          @click="choice = (choice - 1 + count) % count"
        >
          ‹
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          data-change-order
          :disabled="busy"
          :title="t('mixtape.studio.harmonizeAnother')"
          shortcut="]"
          @click="choice = (choice + 1) % count"
        >
          {{ t('mixtape.studio.harmonizeAnother') }} · {{ choice + 1 }}/{{ count }}
        </BubbleBoxTrigger>
        <button v-if="choice" type="button" data-first-order :disabled="busy" @click="choice = 0">
          {{ t('mixtape.studio.harmonizeFirst') }}
        </button>
      </div>
      <div class="actions">
        <button v-if="step > 0" type="button" :disabled="busy" data-prev @click="step--">
          {{ t('mixtape.studio.harmonizePrevious') }}
        </button>
        <button v-if="step < 2" type="button" :disabled="busy" data-next @click="step++">
          {{ t('mixtape.studio.harmonizeNext') }}
        </button>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          class="confirm"
          type="button"
          data-apply-mix
          :disabled="!ready"
          :title="t('mixtape.studio.harmonizeApply')"
          :shortcut="formatChord('Mod+Enter')"
          @click="emit('apply')"
        >
          {{ t('mixtape.studio.harmonizeApply') }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          :disabled="busy"
          data-close-mix
          :title="t('common.close')"
          shortcut="Esc"
          @click="emit('close')"
        >
          {{ t('common.close') }}
        </BubbleBoxTrigger>
      </div>
    </header>
    <div class="flow">
      <nav
        :aria-label="t('mixtape.studio.harmonize')"
        @wheel.prevent="onStepWheel"
        @keydown="onStepNavKeydown"
      >
        <button
          v-for="(key, i) in steps"
          :key="key"
          :data-step="i"
          type="button"
          :disabled="busy"
          :aria-current="step === i ? 'step' : undefined"
          @click="step = i"
        >
          <span>{{ i + 1 }}</span
          >{{ t('mixtape.studio.' + key) }}
        </button>
      </nav>
      <fieldset :disabled="busy">
        <slot />
        <p v-if="step !== 2">
          {{ t(sync ? 'mixtape.studio.harmonizeDefault' : 'mixtape.studio.harmonizeIndependent') }}
        </p>
      </fieldset>
    </div>
  </div>
</template>

<style scoped>
.harmonize {
  container-type: inline-size;
  border-bottom: 1px solid var(--border);
}
header,
.actions,
nav button {
  display: flex;
  align-items: center;
  gap: 6px;
}
header {
  position: sticky;
  top: 0;
  z-index: 3;
  padding: 5px 9px;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev);
}
.actions {
  margin-inline-start: auto;
  flex-wrap: wrap;
}
.variations {
  display: flex;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}
.summary,
p {
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
p {
  margin: 6px 0 0;
}
button {
  background: var(--bg);
  color: var(--text);
  font: inherit;
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 3px 7px;
  cursor: pointer;
}
button:hover:enabled {
  background: var(--bg-hover);
  border-color: var(--accent);
}
button:disabled {
  opacity: 0.48;
  cursor: default;
}
button:focus-visible {
  outline: 1px solid var(--accent);
}
.confirm:enabled,
nav button[aria-current] {
  background: color-mix(in srgb, var(--accent) 16%, var(--bg));
  border-color: var(--accent);
}
.flow {
  display: grid;
  grid-template-columns: 134px minmax(0, 1fr);
}
nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 7px;
  background: var(--bg-elev);
  border-inline-end: 1px solid var(--border);
}
nav button {
  border-color: transparent;
  background: transparent;
  padding: 5px 7px;
  text-align: start;
}
nav span {
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}
nav [aria-current] span {
  color: var(--accent);
  font-weight: 600;
}
fieldset {
  margin: 0;
  border: 0;
  padding: 9px 12px;
  min-width: 0;
  max-width: 1060px;
}
@container (max-width:740px) {
  .flow {
    display: block;
  }
  nav {
    flex-direction: row;
    padding: 4px 8px;
    flex-wrap: wrap;
    border-inline-end: none;
  }
  nav button {
    padding: 3px 7px;
  }
  fieldset {
    padding: 7px 8px;
  }
}
@container (max-width:480px) {
  .actions {
    margin-inline-start: 0;
    gap: 4px;
  }
  .actions button {
    padding: 3px 4px;
  }
}
</style>
