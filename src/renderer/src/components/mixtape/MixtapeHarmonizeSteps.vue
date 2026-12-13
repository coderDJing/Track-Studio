<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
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
</script>

<template>
  <div class="harmonize" data-harmonize-steps>
    <header>
      <strong>{{ t('mixtape.studio.harmonize') }}</strong>
      <span class="summary">{{ total }}</span>
      <span v-if="pitchCount">{{
        t('mixtape.harmonicOrder.applyOrderPitch', { n: pitchCount })
      }}</span>
      <div v-if="count > 1" class="variations">
        <button
          type="button"
          data-prev-order
          :disabled="busy"
          :aria-label="t('mixtape.studio.harmonizePrevProposal')"
          @click="choice = (choice - 1 + count) % count"
        >
          ‹
        </button>
        <button
          type="button"
          data-change-order
          :disabled="busy"
          @click="choice = (choice + 1) % count"
        >
          {{ t('mixtape.studio.harmonizeAnother') }} · {{ choice + 1 }}/{{ count }}
        </button>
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
        <button
          class="confirm"
          type="button"
          data-apply-mix
          :disabled="!ready"
          @click="emit('apply')"
        >
          {{ t('mixtape.studio.harmonizeApply') }}
        </button>
        <button type="button" :disabled="busy" data-close-mix @click="emit('close')">
          {{ t('common.close') }}
        </button>
      </div>
    </header>
    <div class="flow">
      <nav :aria-label="t('mixtape.studio.harmonize')">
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
