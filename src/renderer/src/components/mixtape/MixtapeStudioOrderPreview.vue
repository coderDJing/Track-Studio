<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { SET_AUTO_ORDER_MODES, type SetAutoOrderMode } from '@shared/setAutoOrder'
import {
  defaultMixtapeOrderOptions,
  tempoDirections,
  orderTempoJoin,
  orderBpmTolerance
} from '@shared/mixtapeHarmonicOrder'
import { formatPlayerTime } from '@shared/playerTime'
import type { useMixtape } from '../../composables/useMixtape'
import type { useStudioTrackOrder } from '../../composables/mixtape/useStudioTrackOrder'
import { readMixtapeGlobalTempoSnapshot } from '../../composables/mixtape/mixtapeGlobalTempoState'
import type { StudioOrderPlan, StudioOrderRequest } from '../../composables/mixtape/studioOrderPlan'
import MixtapeOrderOptions from './MixtapeOrderOptions.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { useStudioMixPreview } from '../../composables/mixtape/useStudioMixPreview'
import { harmonyMove } from '@shared/mixtapeHarmony'
import { arrangementKey } from '@shared/mixtapeTrackPitch'
import { summarizeOrderComparison } from '../../composables/mixtape/orderComparisonStats'
import MixtapeHarmonyMode from './MixtapeHarmonyMode.vue'
import MixtapeHarmonyIcon from './MixtapeHarmonyIcon.vue'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'

import { readHarmonizeSync, harmonizeSyncKey } from '../../composables/mixtape/studioHarmonizeTempo'
import { studioHarmonize } from '../../composables/mixtape/studioHarmonize'
import {
  defaultMixSettings,
  mixSettingsKey,
  readMixSettings
} from '../../composables/mixtape/studioMixPoints'
import MixtapeMixPoints from './MixtapeMixPoints.vue'
import MixtapeHarmonizeSteps from './MixtapeHarmonizeSteps.vue'
import MixtapeSetJourneyGraph from './MixtapeSetJourneyGraph.vue'

const { mix, order, harmonize } = defineProps<{
  harmonize?: boolean
  mix: ReturnType<typeof useMixtape>
  order: ReturnType<typeof useStudioTrackOrder>
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const options = ref({ ...defaultMixtapeOrderOptions })
const mode = ref<SetAutoOrderMode>('steady')
const proposals = shallowRef<StudioOrderPlan[]>([])
const choice = ref(0)
const rawPlan = computed(() => proposals.value[choice.value])
const settings = ref({ ...(readMixSettings() ?? defaultMixSettings) })
const remember = ref(true)
const sync = ref(readHarmonizeSync())
const result = computed(() =>
  harmonize && rawPlan.value
    ? studioHarmonize(rawPlan.value, {
        tracks: mix.tracks.value,
        tempo: readMixtapeGlobalTempoSnapshot(),
        settings: settings.value,
        sync: sync.value,
        resolveSourceDuration: mix.resolveTrackSourceDurationSeconds,
        protectedIds: new Set(
          mix.sampleClips.clips.value.flatMap((c) => (c.trackId ? [c.trackId] : []))
        )
      })
    : undefined
)
const plan = computed(() => result.value?.plan ?? rawPlan.value)
const monitor = { audio: mix.transitionAudio, tracks: () => result.value?.tracks ?? [] }
const step = ref(0)
const canSave = computed(
  () =>
    plan.value?.changed &&
    !plan.value.unsafeTempo &&
    (!harmonize || !!result.value?.plan) &&
    order.available.value &&
    !saving.value
)

const joins = computed(
  () =>
    plan.value?.rows.map((row, i, rows) =>
      harmonyMove(rows[i - 1]?.key || '', row.key || '', order.harmony.value)
    ) ?? []
)
const supported = computed(() =>
  order.harmony.value === 'mood'
    ? (['same', 'drop', 'boost', 'relative', 'energy', 'diagonal', 'semitone', 'parallel'] as const)
    : (['same', 'drop', 'boost', 'relative'] as const)
)
const targetGap = computed(() => orderBpmTolerance(options.value.keyPriority))
const tempoJoins = computed(
  () =>
    plan.value?.rows.map((row, i, rows) =>
      orderTempoJoin(rows[i - 1]?.bpm, row.bpm, options.value)
    ) ?? []
)
const reversals = computed(() => tempoJoins.value.filter((join) => join?.reversed).length)
const overGap = computed(() => tempoJoins.value.filter((join) => join?.excess).length)
const trackEnergyById = computed(() => {
  const map = new Map<string, number>()
  for (const track of mix.tracks.value) {
    if (typeof track.energyScore === 'number' && Number.isFinite(track.energyScore)) {
      map.set(track.id, Math.round(track.energyScore * 100))
    }
  }
  return map
})
const previewJourneyItems = computed(() => {
  const rows = plan.value?.rows
  if (!rows || rows.length < 2) return []
  const byId = new Map(mix.tracks.value.map((track) => [track.id, track]))
  return rows.map((row, index) => {
    const track = byId.get(row.id)
    const move = joins.value[index]
    const tempoJoin = tempoJoins.value[index]
    return {
      id: row.id,
      order: index + 1,
      title: row.title,
      bpm: Number(row.bpm) || 120,
      key: row.key || '',
      energy: track?.energyScore,
      hasAlert: move === 'distant' || !!tempoJoin?.excess,
      selected: focusedRowId.value === row.id,
      playing: !!harmonize && active.value === index - 1
    }
  })
})
const focusedRowId = ref('')
const previewRoot = ref<HTMLElement>()
function focusPreviewRow(id: string) {
  focusedRowId.value = id
  const rowEl = previewRoot.value?.querySelector<HTMLElement>(
    `tr[data-order-row="${CSS.escape(id)}"]`
  )
  rowEl?.scrollIntoView({ block: 'nearest' })
}
function playPreviewRow(id: string) {
  focusPreviewRow(id)
  if (!harmonize || !result.value?.plan || saving.value) return
  const index = plan.value?.rows.findIndex((row) => row.id === id) ?? -1
  if (index > 0 && result.value.mix.rows[index]?.join) {
    toggle(index - 1)
  }
}
const comparison = computed(() => {
  if (!plan.value || order.rows.value.length < 2) return null
  const beforeRows = order.rows.value.map(({ item }) => ({
    key: arrangementKey(item.track),
    bpm: item.track.originalBpm ?? item.track.bpm
  }))
  const afterRows = plan.value.rows.map((row) => ({
    key: row.key,
    bpm: row.bpm
  }))
  return summarizeOrderComparison(beforeRows, afterRows, order.harmony.value)
})
const failed = ref(false)
const saving = ref(false)
const {
  toggle,
  active,
  loading,
  failed: auditionFailed
} = useStudioMixPreview({
  get plan() {
    return step.value !== 2 && result.value?.plan ? result.value.mix : undefined
  },
  get busy() {
    return saving.value
  },
  monitor
})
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
    options: { ...options.value, harmony: order.harmony.value },
    offerVariations: harmonize,
    mode: mode.value
  }
  return JSON.stringify(request)
})
watch(
  [input, mix.mixtapePlaylistId],
  ([data], _old, cleanup) => {
    proposals.value = []
    choice.value = 0
    failed.value = false
    const worker = new Worker(
      new URL('../../workers/mixtapeStudioOrder.worker.ts', import.meta.url),
      { type: 'module' }
    )
    let current = true
    cleanup(() => {
      current = false
      worker.terminate()
    })
    worker.onmessage = (e: MessageEvent<StudioOrderPlan>) => {
      if (current)
        proposals.value = [e.data, ...e.data.alternatives.map((p) => ({ ...p, alternatives: [] }))]
      worker.terminate()
    }
    worker.onerror = (e) => {
      console.error('[mixtape] order preview failed', e.message)
      if (current) failed.value = true
      worker.terminate()
    }
    worker.postMessage(JSON.parse(data))
  },
  { immediate: true }
)
async function apply() {
  if (!plan.value || !canSave.value) return
  const prefs = harmonize && remember.value ? JSON.stringify(settings.value) : undefined
  const syncPref = sync.value ? 'on' : 'off'
  saving.value = true
  try {
    if (
      await order.commit(plan.value, mix.mixtapePlaylistId.value, readMixtapeGlobalTempoSnapshot())
    ) {
      if (prefs) {
        try {
          localStorage.setItem(mixSettingsKey, prefs)
          localStorage.setItem(harmonizeSyncKey, syncPref)
        } catch (error) {
          console.error('[mixtape] could not store transition settings', error)
        }
      }
      emit('close')
    }
  } finally {
    saving.value = false
  }
}
function stepSelectOption<T>(
  list: readonly T[],
  current: T,
  delta: -1 | 1,
  applyValue: (next: T) => void
) {
  const index = list.indexOf(current)
  if (index < 0) return
  const next = list[index + delta]
  if (next !== undefined) applyValue(next)
}
function onOrderKeyDown(e: KeyboardEvent) {
  if (e.defaultPrevented || saving.value) return
  const target = e.target as HTMLElement | null
  if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
    return
  }
  if (
    (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === '[' || e.key === ']') &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    proposals.value.length > 1
  ) {
    e.preventDefault()
    const delta = e.key === 'ArrowLeft' || e.key === '[' ? -1 : 1
    choice.value = (choice.value + delta + proposals.value.length) % proposals.value.length
    return
  }
  if ((e.key === 'Home' || e.key === 'End') && plan.value?.rows.length) {
    e.preventDefault()
    const rows = plan.value.rows
    focusPreviewRow(e.key === 'Home' ? rows[0].id : rows[rows.length - 1].id)
    return
  }
  if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && plan.value?.rows.length) {
    e.preventDefault()
    const rows = plan.value.rows
    const currentIndex = rows.findIndex((row) => row.id === focusedRowId.value)
    const delta = e.key === 'ArrowUp' ? -1 : 1
    const nextIndex =
      currentIndex < 0
        ? delta > 0
          ? 0
          : rows.length - 1
        : Math.max(0, Math.min(rows.length - 1, currentIndex + delta))
    focusPreviewRow(rows[nextIndex].id)
    return
  }
  if (
    harmonize &&
    step.value !== 2 &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    (e.key === ' ' || e.key === 'Enter') &&
    !target?.closest('button') &&
    result.value?.plan
  ) {
    const rows = plan.value?.rows ?? []
    const focused = focusedRowId.value
    const fallbackRow = rows.find((_, idx) => idx > 0 && result.value?.mix.rows[idx]?.join)
    const targetId = focused || fallbackRow?.id
    if (targetId) {
      e.preventDefault()
      playPreviewRow(targetId)
      return
    }
  }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && canSave.value) {
    e.preventDefault()
    void apply()
    return
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
  if (!e.shiftKey && !harmonize && /^[1-9]$/.test(e.key) && plan.value?.rows.length) {
    const row = plan.value.rows[Number(e.key) - 1]
    if (row) {
      e.preventDefault()
      focusPreviewRow(row.id)
    }
    return
  }
  if (!e.shiftKey && (e.key === 'h' || e.key === 'H')) {
    e.preventDefault()
    order.setHarmony(order.harmony.value === 'fuzzy' ? 'mood' : 'fuzzy')
  } else if (!e.shiftKey && (e.key === 'e' || e.key === 'E')) {
    e.preventDefault()
    const idx = SET_AUTO_ORDER_MODES.indexOf(mode.value)
    mode.value = SET_AUTO_ORDER_MODES[(idx + 1) % SET_AUTO_ORDER_MODES.length]
  } else if (!e.shiftKey && (e.key === 'b' || e.key === 'B')) {
    e.preventDefault()
    const idx = tempoDirections.indexOf(options.value.tempoDirection ?? 'free')
    options.value = {
      ...options.value,
      tempoDirection: tempoDirections[(idx + 1) % tempoDirections.length]
    }
  } else if (e.key === 'j' || e.key === 'J') {
    const alertRows = previewJourneyItems.value.filter((item) => item.hasAlert)
    if (!alertRows.length) return
    e.preventDefault()
    const curIdx = alertRows.findIndex((item) => item.id === focusedRowId.value)
    const dir = e.shiftKey ? -1 : 1
    const nextIdx =
      curIdx < 0
        ? dir > 0
          ? 0
          : alertRows.length - 1
        : (curIdx + dir + alertRows.length) % alertRows.length
    focusPreviewRow(alertRows[nextIdx].id)
  }
}
onMounted(() => window.addEventListener('keydown', onOrderKeyDown))
onBeforeUnmount(() => window.removeEventListener('keydown', onOrderKeyDown))
</script>
<template>
  <section
    ref="previewRoot"
    class="order-preview"
    :aria-label="t(harmonize ? 'mixtape.studio.harmonize' : 'playlist.setAutoOrderPreview')"
  >
    <MixtapeHarmonizeSteps
      v-if="harmonize"
      v-model="step"
      v-model:choice="choice"
      :busy="saving"
      :ready="!!canSave"
      :summary="result?.mix"
      :sync="sync"
      :count="proposals.length"
      :pitch-count="plan?.pitchCount ?? 0"
      @apply="apply"
      @close="emit('close')"
    >
      <template v-if="step === 0">
        <MixtapeHarmonyMode
          :model-value="order.harmony.value"
          @update:model-value="order.setHarmony"
        />
        <p>{{ t('mixtape.studio.harmonyHint_' + order.harmony.value) }}</p>
        <div class="move-legend">
          <span v-for="key in supported" :key="key"
            ><MixtapeHarmonyIcon :move="key" /> {{ t('mixtape.studio.move_' + key) }}</span
          >
        </div>
      </template>
      <template v-else-if="step === 1">
        <div class="direction">
          <label
            >{{ t('playlist.setAutoOrderEnergy') }}
            <select
              v-model="mode"
              @wheel.prevent="
                stepSelectOption(SET_AUTO_ORDER_MODES, mode, $event.deltaY > 0 ? 1 : -1, (v) => {
                  mode = v
                })
              "
            >
              <option v-for="value in SET_AUTO_ORDER_MODES" :key="value" :value="value">
                {{ t('playlist.setAutoOrderModes.' + value) }}
              </option>
            </select>
          </label>
          <label
            >BPM
            <select
              v-model="options.tempoDirection"
              data-tempo-direction
              :aria-label="t('mixtape.studio.bpmDirection')"
              @wheel.prevent="
                stepSelectOption(
                  tempoDirections,
                  options.tempoDirection,
                  $event.deltaY > 0 ? 1 : -1,
                  (v) => {
                    options.tempoDirection = v
                  }
                )
              "
            >
              <option v-for="dir in tempoDirections" :key="dir" :value="dir">
                {{ t('mixtape.studio.tempo_' + dir) }}
              </option>
            </select>
          </label>
        </div>
        <MixtapeOrderOptions v-model="options" inline />
      </template>
      <MixtapeMixPoints
        v-else-if="result"
        v-model="settings"
        v-model:remember="remember"
        v-model:sync="sync"
        harmonize
        :plan="result.mix"
        :busy="saving"
        :monitor="monitor"
      />
    </MixtapeHarmonizeSteps>
    <header v-else>
      <strong>{{ t('playlist.setAutoOrderPreview') }}</strong>
      <label
        >{{ t('playlist.setAutoOrderEnergy') }}
        <select
          v-model="mode"
          @wheel.prevent="
            stepSelectOption(SET_AUTO_ORDER_MODES, mode, $event.deltaY > 0 ? 1 : -1, (v) => {
              mode = v
            })
          "
        >
          <option v-for="value in SET_AUTO_ORDER_MODES" :key="value" :value="value">
            {{ t('playlist.setAutoOrderModes.' + value) }}
          </option>
        </select>
      </label>
      <label
        >BPM
        <select
          v-model="options.tempoDirection"
          data-tempo-direction
          :aria-label="t('mixtape.studio.bpmDirection')"
          @wheel.prevent="
            stepSelectOption(
              tempoDirections,
              options.tempoDirection,
              $event.deltaY > 0 ? 1 : -1,
              (v) => {
                options.tempoDirection = v
              }
            )
          "
        >
          <option v-for="dir in tempoDirections" :key="dir" :value="dir">
            {{ t('mixtape.studio.tempo_' + dir) }}
          </option>
        </select>
      </label>
      <MixtapeHarmonyMode
        :model-value="order.harmony.value"
        @update:model-value="order.setHarmony"
      />
      <MixtapeOrderOptions v-model="options" />
      <button class="apply" type="button" :disabled="!canSave" @click="apply">
        {{
          plan?.pitchCount
            ? t('mixtape.harmonicOrder.applyOrderPitch', { n: plan.pitchCount })
            : t('playlist.setAutoOrderApply')
        }}
      </button>
      <button type="button" :disabled="saving" @click="emit('close')">
        {{ t('common.close') }}
      </button>
    </header>

    <p v-if="harmonize && result && !result.plan" role="alert">
      {{ t('mixtape.studio.harmonizeReview') }}
    </p>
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
    <p v-if="comparison && plan?.changed" class="order-compare" data-order-compare>
      <span
        :class="{
          improved: comparison.after.harmonicMatches > comparison.before.harmonicMatches
        }"
      >
        {{
          t('mixtape.studio.orderCompareMatch', {
            before: comparison.before.harmonicMatches,
            after: comparison.after.harmonicMatches,
            total: comparison.after.pairCount
          })
        }}
      </span>
      <span
        v-if="comparison.before.keyConflicts > 0 || comparison.after.keyConflicts > 0"
        :class="{
          improved: comparison.after.keyConflicts < comparison.before.keyConflicts,
          outside: comparison.after.keyConflicts > comparison.before.keyConflicts
        }"
      >
        {{
          t('mixtape.studio.orderCompareConflict', {
            before: comparison.before.keyConflicts,
            after: comparison.after.keyConflicts
          })
        }}
      </span>
      <span
        v-if="comparison.before.avgBpmDelta !== null && comparison.after.avgBpmDelta !== null"
        :class="{
          improved: comparison.after.avgBpmDelta < comparison.before.avgBpmDelta
        }"
      >
        {{
          t('mixtape.studio.orderCompareBpm', {
            before: comparison.before.avgBpmDelta,
            after: comparison.after.avgBpmDelta
          })
        }}
      </span>
    </p>
    <p v-if="targetGap || reversals" class="tempo-goal" role="status">
      <span v-if="targetGap">{{ t('mixtape.studio.bpmGoal', { n: targetGap }) }}</span>
      <span v-if="overGap" class="outside">{{
        t('mixtape.studio.tempoExceptions', { n: overGap })
      }}</span>
      <span v-if="reversals" class="outside">{{
        t('mixtape.studio.tempoReversed', { n: reversals })
      }}</span>
    </p>
    <p v-if="auditionFailed" role="alert">{{ t('mixtape.studio.autoMixPreviewError') }}</p>
    <MixtapeSetJourneyGraph
      v-if="previewJourneyItems.length >= 2 && (!harmonize || step !== 2)"
      :items="previewJourneyItems"
      @locate="focusPreviewRow"
      @play="playPreviewRow"
    />
    <table v-if="plan?.rows.length && (!harmonize || step !== 2)">
      <thead>
        <tr>
          <th v-if="harmonize">{{ t('mixtape.studio.harmonizeMix') }}</th>
          <th>#</th>
          <th>{{ t('columns.title') }}</th>
          <th>{{ t('mixtape.harmonicOrder.proposedTime') }}</th>
          <th>{{ t('columns.key') }}</th>
          <th>{{ t('mixtape.studio.trackPair') }}</th>
          <th>BPM</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, i) in plan.rows"
          :key="row.id"
          :data-order-row="row.id"
          :class="{
            'is-focused': focusedRowId === row.id,
            'is-auditioning': harmonize && active === i - 1
          }"
          @click="focusedRowId = row.id"
          @dblclick="playPreviewRow(row.id)"
        >
          <td v-if="harmonize" class="listen">
            <BubbleBoxTrigger
              v-if="i && result?.plan && result.mix.rows[i]?.join"
              tag="button"
              type="button"
              :disabled="saving"
              :data-order-listen="i"
              :aria-pressed="active === i - 1"
              :title="
                t(active === i - 1 ? 'mixtape.studio.autoMixStop' : 'mixtape.studio.autoMixListen')
              "
              :aria-label="
                t(
                  active === i - 1 ? 'mixtape.studio.autoMixStop' : 'mixtape.studio.autoMixListen'
                ) +
                ' · ' +
                row.title
              "
              @click="toggle(i - 1)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <circle
                  v-if="active === i - 1 && loading"
                  r="5"
                  cx="8"
                  cy="8"
                  stroke="currentColor"
                  fill="none"
                  stroke-dasharray="3 2"
                />
                <path v-else :d="active === i - 1 ? 'M4 4H12V12H4Z' : 'M4 2L14 8L4 14Z'" /></svg
              >{{ result.mix.rows[i].join!.bars }}
            </BubbleBoxTrigger>
          </td>
          <td class="order-num">
            <span v-if="row.from !== i + 1">{{ row.from }} → </span>{{ i + 1 }}
          </td>
          <td class="order-title-cell">
            <BubbleBoxTrigger
              tag="span"
              class="order-title"
              :title="
                trackEnergyById.has(row.id)
                  ? `${row.title} · ${t('mixtape.studio.setJourneyEnergy')} ${trackEnergyById.get(row.id)}%`
                  : row.title
              "
              only-when-overflow
              >{{ row.title }}</BubbleBoxTrigger
            >
            <small v-if="row.locked">{{ t('mixtape.harmonicOrder.linked') }}</small>
          </td>
          <td class="order-num">{{ formatPlayerTime(row.at) }}</td>
          <td class="order-num">
            <MixtapeStudioKeyBadge :musical-key="row.key || ''" /><small v-if="row.pitchDelta"
              >{{ row.pitchDelta > 0 ? '+' : '' }}{{ row.pitchDelta }}</small
            >
          </td>
          <td class="order-num">
            <template v-if="joins[i]"
              ><MixtapeHarmonyIcon :move="joins[i]!" />
              {{ t('mixtape.studio.move_' + joins[i]) }}</template
            >
          </td>
          <td class="speed">
            {{ mix.formatTrackBpm(row.bpm) }}
            <small
              v-if="tempoJoins[i] && (targetGap || options.tempoDirection !== 'free')"
              :class="{ outside: tempoJoins[i]?.cost }"
              >{{ tempoJoins[i]!.reversed ? '↕ ' : '' }}{{ tempoJoins[i]!.delta > 0 ? '+' : ''
              }}{{ tempoJoins[i]!.delta }}</small
            >
          </td>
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
.move-legend {
  display: flex;
  gap: 4px 14px;
  flex-wrap: wrap;
  margin-block: 8px;
  color: var(--text-secondary);
}
.move-legend span {
  white-space: nowrap;
}
.direction {
  display: flex;
  gap: 8px 24px;
  flex-wrap: wrap;
}
[role='alert'] {
  color: var(--danger-text);
}
header {
  display: flex;
  flex-wrap: wrap;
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
button:enabled {
  cursor: pointer;
}
button:enabled:hover {
  background: var(--hover);
}
button:disabled {
  opacity: 0.5;
}
p {
  margin: 5px 8px;
  color: var(--text-secondary);
}
.listen {
  width: 48px;
}
tbody tr.is-focused {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
tbody tr.is-auditioning {
  background: color-mix(in srgb, var(--studio-transition) 14%, transparent);
}
.listen button {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  color: var(--text-secondary);
  cursor: pointer;
  white-space: nowrap;
}
.listen button[aria-pressed='true'],
.listen button:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.listen svg {
  width: 14px;
  height: 14px;
  fill: currentColor;
}
@media (max-width: 740px) {
  td,
  th {
    padding-inline: 4px;
  }
}
.tempo-goal {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.speed,
.order-num {
  white-space: nowrap;
}
.speed small {
  margin-left: 5px;
}
.outside {
  color: var(--warning-text);
  font-weight: 600;
}
.order-compare {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  margin: 0;
  padding: 5px 10px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--accent) 6%, var(--bg-elev));
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}
.order-compare .improved {
  color: var(--accent-text, var(--accent));
  font-weight: 600;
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
.order-title-cell {
  max-width: 280px;
}
.order-title {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  vertical-align: bottom;
  color: var(--text);
}
td span,
small,
th {
  color: var(--text-secondary);
}
</style>
