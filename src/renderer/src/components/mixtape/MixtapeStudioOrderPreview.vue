<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { SET_AUTO_ORDER_MODES, type SetAutoOrderMode } from '@shared/setAutoOrder'
import { defaultMixtapeOrderOptions } from '@shared/mixtapeHarmonicOrder'
import { formatPlayerTime } from '@shared/playerTime'
import type { useMixtape } from '../../composables/useMixtape'
import type { useStudioTrackOrder } from '../../composables/mixtape/useStudioTrackOrder'
import { readMixtapeGlobalTempoSnapshot } from '../../composables/mixtape/mixtapeGlobalTempoState'
import type { StudioOrderPlan, StudioOrderRequest } from '../../composables/mixtape/studioOrderPlan'
import MixtapeOrderOptions from './MixtapeOrderOptions.vue'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'

const { mix, order } = defineProps<{
  mix: ReturnType<typeof useMixtape>
  order: ReturnType<typeof useStudioTrackOrder>
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const options = ref({ ...defaultMixtapeOrderOptions })
const mode = ref<SetAutoOrderMode>('steady')
const plan = shallowRef<StudioOrderPlan>()
const failed = ref(false)
const saving = ref(false)
const input = computed(() => {
  const layout = order.rows.value.map(({ item }) => ({
    track: item.track,
    startSec: item.startSec,
    laneIndex: item.laneIndex,
    startX: 0,
    width: 0
  }))
  const request: StudioOrderRequest = {
    layout,
    lanes: mix.laneIndices.value.length,
    tempo: readMixtapeGlobalTempoSnapshot(),
    duration: Object.fromEntries(
      layout.map(({ track }) => [track.id, mix.resolveTrackSourceDurationSeconds(track)])
    ),
    options: options.value,
    mode: mode.value
  }
  return JSON.stringify(request)
})
watch(
  [input, mix.mixtapePlaylistId],
  ([data], _old, cleanup) => {
    plan.value = undefined
    failed.value = false
    const worker = new Worker(
      new URL('../../workers/mixtapeStudioOrder.worker.ts', import.meta.url),
      { type: 'module' }
    )
    cleanup(() => worker.terminate())
    worker.onmessage = (e: MessageEvent<StudioOrderPlan>) => {
      plan.value = e.data
      worker.terminate()
    }
    worker.onerror = (e) => {
      console.error('[mixtape] order preview failed', e.message)
      failed.value = true
      worker.terminate()
    }
    worker.postMessage(JSON.parse(data))
  },
  { immediate: true }
)
async function apply() {
  if (!plan.value || saving.value) return
  saving.value = true
  try {
    if (
      await order.commit(plan.value, mix.mixtapePlaylistId.value, readMixtapeGlobalTempoSnapshot())
    )
      emit('close')
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <section class="order-preview" :aria-label="t('playlist.setAutoOrderPreview')">
    <header>
      <strong>{{ t('playlist.setAutoOrderPreview') }}</strong>
      <label
        >{{ t('playlist.setAutoOrderEnergy') }}
        <select v-model="mode">
          <option v-for="value in SET_AUTO_ORDER_MODES" :key="value" :value="value">
            {{ t('playlist.setAutoOrderModes.' + value) }}
          </option>
        </select>
      </label>
      <MixtapeOrderOptions v-model="options" />
      <button
        class="apply"
        type="button"
        :disabled="!plan?.changed || plan.unsafeTempo || !order.available.value || saving"
        @click="apply"
      >
        {{
          plan?.pitchCount
            ? t('mixtape.harmonicOrder.applyOrderPitch', { n: plan.pitchCount })
            : t('playlist.setAutoOrderApply')
        }}
      </button>
      <button type="button" @click="emit('close')">{{ t('common.close') }}</button>
    </header>
    <p v-if="failed || !plan || plan.unsafeTempo || !plan.changed" role="status">
      {{
        t(
          failed
            ? 'mixtape.studio.orderFailed'
            : !plan
              ? 'common.loading'
              : plan.unsafeTempo
                ? 'mixtape.harmonicOrder.tempo'
                : 'playlist.setAutoOrderUnchanged'
        )
      }}
    </p>
    <table v-if="plan?.rows.length">
      <thead>
        <tr>
          <th>#</th>
          <th>{{ t('columns.title') }}</th>
          <th>{{ t('mixtape.harmonicOrder.proposedTime') }}</th>
          <th>{{ t('columns.key') }}</th>
          <th>BPM</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, i) in plan.rows" :key="row.id">
          <td>
            <span v-if="row.from !== i + 1">{{ row.from }} → </span>{{ i + 1 }}
          </td>
          <td>
            {{ row.title }} <small v-if="row.locked">{{ t('mixtape.harmonicOrder.linked') }}</small>
          </td>
          <td>{{ formatPlayerTime(row.at) }}</td>
          <td>
            <MixtapeStudioKeyBadge :musical-key="row.key || ''" /><small v-if="row.pitchDelta"
              >{{ row.pitchDelta > 0 ? '+' : '' }}{{ row.pitchDelta }}</small
            >
          </td>
          <td>{{ mix.formatTrackBpm(row.bpm) }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
<style scoped>
.order-preview {
  font-size: 12px;
  color: var(--text);
  background: var(--bg);
}
header {
  display: flex;
  align-items: center;
  gap: 7px;
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 4px 8px;
  background: var(--bg-elev);
  border-bottom: 1px solid var(--border);
}
label {
  display: flex;
  gap: 6px;
  align-items: center;
  color: var(--text-secondary);
}
button,
select {
  background: var(--bg);
  color: var(--text);
  font: inherit;
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 2px 6px;
}
.apply {
  margin-inline-start: auto;
}
button:disabled {
  opacity: 0.5;
}
p {
  margin: 5px 8px;
  color: var(--text-secondary);
}
table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}
td,
th {
  text-align: start;
  padding: 3px 8px;
  border-bottom: 1px solid var(--border);
}
td span,
small,
th {
  color: var(--text-secondary);
}
</style>
