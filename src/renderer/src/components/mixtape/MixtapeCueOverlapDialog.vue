<script setup lang="ts">
import MixtapeMixPoints from './MixtapeMixPoints.vue'
import {
  defaultMixSettings,
  mixSettingsKey,
  readMixSettings
} from '../../composables/mixtape/studioMixPoints'
import DialogActionFooter from '@renderer/components/DialogActionFooter.vue'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import hotkeys from 'hotkeys-js'
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { v4 as uuidV4 } from 'uuid'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import utils from '@renderer/utils/utils'
import { t } from '@renderer/utils/translate'
import { resolveSongHotCueLabel } from '@shared/hotCues'
import {
  formatCueOverlapTime,
  formatCueOverlapPointTime,
  isCueBoundarySlot,
  type CueBoundary,
  type MixtapeCueOverlapSettings,
  type MixtapeCueOverlapPlan
} from '@renderer/composables/mixtape/mixtapeCueOverlap'
import {
  CUE_OVERLAP_QUICK_BPMS,
  listCueOverlapErrorRowIndices,
  nudgeCueOverlapBpm,
  resolveCueOverlapQuickBpmShortcut,
  stepCueOverlapErrorRowIndex,
  stepCueOverlapQuickBpm
} from '@renderer/composables/mixtape/cueOverlapNavigation'

const props = defineProps<{
  isCurrentProject: () => boolean
  automatic?: boolean
  monitor?: import('../../composables/mixtape/useStudioMixPreview').StudioMixMonitor
  initialBpm: number
  buildPlan: (settings: MixtapeCueOverlapSettings) => MixtapeCueOverlapPlan
  confirm: (settings: MixtapeCueOverlapSettings) => Promise<void>
}>()
const emit = defineEmits<{ close: [] }>()
useConfirmDialogPresence()
const scope = uuidV4()
const dialogRef = ref<HTMLElement | null>(null)
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const { formatChord } = useMixtapeShortcutLabels()
const startCue = ref<CueBoundary>(0),
  endCue = ref<CueBoundary>(1)
const bpm = ref(props.initialBpm)
const quickBpms = CUE_OVERLAP_QUICK_BPMS
const focusedErrorRowIdx = ref(-1)
const handleBpmKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Home') {
    event.preventDefault()
    bpm.value = props.initialBpm
    return
  }
  if (
    event.key !== 'ArrowUp' &&
    event.key !== 'ArrowDown' &&
    event.key !== 'PageUp' &&
    event.key !== 'PageDown'
  )
    return
  event.preventDefault()
  const isCoarse = event.key === 'PageUp' || event.key === 'PageDown'
  const direction: 1 | -1 = event.key === 'ArrowUp' || event.key === 'PageUp' ? 1 : -1
  bpm.value = nudgeCueOverlapBpm(
    Number(bpm.value),
    props.initialBpm,
    direction,
    isCoarse ? 'coarse' : event.shiftKey ? 'fine' : 'normal'
  )
}
const handleBpmWheel = (event: WheelEvent) => {
  if (busy.value) return
  bpm.value = nudgeCueOverlapBpm(
    Number(bpm.value),
    props.initialBpm,
    event.deltaY < 0 ? 1 : -1,
    event.shiftKey ? 'fine' : 'normal'
  )
}
const mix = ref({ ...(readMixSettings() ?? defaultMixSettings) })
const remember = ref(true)
const dialogTitle = computed(() =>
  t(props.automatic ? 'mixtape.studio.autoMixTitle' : 'mixtape.cueOverlapTitle')
)
const busy = ref(false),
  error = ref('')
// 与 SET 时长共用已选槽位；只有用户确认后才保存本次选择。
try {
  const saved: unknown = JSON.parse(
    localStorage.getItem('frkb_set_duration_cue_slots_v1') || 'null'
  )
  if (Array.isArray(saved) && saved.length === 2) {
    if (saved[0] === 'start' || isCueBoundarySlot(saved[0])) startCue.value = saved[0]
    if (saved[1] === 'end' || isCueBoundarySlot(saved[1])) endCue.value = saved[1]
    if (typeof startCue.value === 'number' && startCue.value === endCue.value) endCue.value = 'end'
  }
} catch {}
const scrollbarOptions = {
  scrollbars: { autoHide: 'leave' as const, autoHideDelay: 50, clickScroll: true },
  overflow: { x: 'hidden', y: 'scroll' } as const
}
const tableScrollbarOptions = {
  ...scrollbarOptions,
  overflow: { x: 'scroll', y: 'scroll' } as const
}
const settings = computed(() => ({
  startCue: startCue.value,
  endCue: endCue.value,
  bpm: Number(bpm.value),
  mix: props.automatic ? { ...mix.value } : undefined
}))
const plan = computed(() => (props.isCurrentProject() ? props.buildPlan(settings.value) : null))
const errorRowIndices = computed(() => listCueOverlapErrorRowIndices(plan.value?.rows ?? []))
function jumpToNextErrorRow(direction: 1 | -1 = 1) {
  const rows = plan.value?.rows ?? []
  const nextIdx = stepCueOverlapErrorRowIndex(rows, focusedErrorRowIdx.value, direction)
  if (nextIdx < 0) return
  focusedErrorRowIdx.value = nextIdx
  void nextTick(() => {
    dialogRef.value
      ?.querySelector<HTMLElement>(`tr[data-cue-overlap-row="${nextIdx}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  })
}
const startOptions = computed(() => [
  { label: t('playlist.setDurationTrackStart'), value: 'start' },
  ...Array.from({ length: 8 }, (_, value) => ({
    label: `Hot Cue ${resolveSongHotCueLabel(value)}`,
    value,
    disabled: endCue.value === value
  }))
])
const endOptions = computed(() => [
  ...Array.from({ length: 8 }, (_, value) => ({
    label: `Hot Cue ${resolveSongHotCueLabel(value)}`,
    value,
    disabled: startCue.value === value
  })),
  { label: t('playlist.setDurationTrackEnd'), value: 'end' }
])
const canSwapCueSlots = computed(
  () => isCueBoundarySlot(startCue.value) && isCueBoundarySlot(endCue.value)
)
function swapCueSlots() {
  if (busy.value || !canSwapCueSlots.value) return
  const prevStart = startCue.value
  startCue.value = endCue.value
  endCue.value = prevStart
}
function wheelCueOption(side: 'start' | 'end', event: WheelEvent) {
  if (busy.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const list = (side === 'start' ? startOptions.value : endOptions.value).filter(
    (o) => !('disabled' in o && o.disabled)
  )
  const current = side === 'start' ? startCue.value : endCue.value
  const idx = list.findIndex((o) => o.value === current)
  const next =
    list[Math.max(0, Math.min(list.length - 1, (idx < 0 ? 0 : idx) + (delta > 0 ? 1 : -1)))]
  if (!next || next.value === current) return
  if (side === 'start') startCue.value = next.value as CueBoundary
  else endCue.value = next.value as CueBoundary
}
function handleDialogKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Escape') {
    event.preventDefault()
    cancel()
    return
  }
  if (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key === 'Enter'
  ) {
    event.preventDefault()
    void apply()
    return
  }
  if (
    props.automatic ||
    busy.value ||
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey
  )
    return
  if (
    event.target instanceof HTMLElement &&
    event.target.closest('input,select,textarea,[role="combobox"]')
  )
    return
  if (
    errorRowIndices.value.length > 0 &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    event.preventDefault()
    jumpToNextErrorRow(event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
    return
  }
  if (event.shiftKey) return
  if (!plan.value?.hasLocks) {
    const presetBpm = resolveCueOverlapQuickBpmShortcut(event.key)
    if (presetBpm !== null) {
      event.preventDefault()
      bpm.value = presetBpm
      return
    }
  }
  if (event.code === 'KeyS' && canSwapCueSlots.value) {
    event.preventDefault()
    swapCueSlots()
  } else if (event.code === 'KeyR' && !plan.value?.hasLocks) {
    event.preventDefault()
    bpm.value = props.initialBpm
  }
}
function wheelQuickBpms(event: WheelEvent) {
  if (busy.value || plan.value?.hasLocks) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const cur = Number(bpm.value) || props.initialBpm
  const next = stepCueOverlapQuickBpm(cur, props.initialBpm, delta > 0 ? 1 : -1)
  if (Math.abs(next - cur) >= 0.01) bpm.value = next
}
const cancel = () => {
  if (!busy.value) closeWithAnimation(() => emit('close'))
}
const apply = async () => {
  if (busy.value || !plan.value?.valid) return
  busy.value = true
  error.value = ''
  try {
    await props.confirm(settings.value)
    try {
      if (props.automatic) {
        if (remember.value) localStorage.setItem(mixSettingsKey, JSON.stringify(mix.value))
      } else
        localStorage.setItem(
          'frkb_set_duration_cue_slots_v1',
          JSON.stringify([startCue.value, endCue.value])
        )
    } catch {}
    closeWithAnimation(() => emit('close'))
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    error.value = t(
      message.includes('MISSING_FILE')
        ? 'mixtape.cueOverlapMissingFile'
        : message.includes('CHANGED')
          ? 'mixtape.cueOverlapChanged'
          : 'mixtape.cueOverlapFailed'
    )
    busy.value = false
  }
}
watch(settings, () => {
  error.value = ''
  focusedErrorRowIdx.value = -1
})
onMounted(() => {
  dialogRef.value?.focus({ preventScroll: true })
  hotkeys('Esc', scope, cancel)
  utils.setHotkeysScpoe(scope)
})
onUnmounted(() => {
  utils.delHotkeysScope(scope)
})
</script>

<template>
  <div
    ref="dialogRef"
    class="dialog unselectable"
    :class="{ 'dialog-visible': dialogVisible }"
    role="dialog"
    tabindex="-1"
    aria-modal="true"
    :aria-label="dialogTitle"
    @keydown="handleDialogKeydown"
  >
    <div v-dialog-drag="'.dialog-title'" class="inner cue-overlap-dialog">
      <div class="dialog-title dialog-header">
        <span>{{ dialogTitle }}</span>
      </div>
      <OverlayScrollbarsComponent
        class="cue-overlap-dialog__body-scroll"
        :options="scrollbarOptions"
        element="div"
      >
        <div class="cue-overlap-dialog__content">
          <MixtapeMixPoints
            v-if="plan && automatic"
            v-model="mix"
            v-model:remember="remember"
            :monitor="monitor"
            :plan="plan"
            :busy="busy"
          />
          <template v-else-if="plan">
            <p class="cue-overlap-dialog__hint">
              {{ t(plan.hasLocks ? 'mixtape.cueOverlapLockNotice' : 'mixtape.cueOverlapHint') }}
            </p>
            <div class="cue-overlap-dialog__settings" :class="{ 'keeps-tempo': plan.hasLocks }">
              <label @wheel.prevent="wheelCueOption('start', $event)"
                ><span>{{ t('playlist.setDurationStartCue') }}</span>
                <BaseSelect
                  v-model="startCue"
                  :options="startOptions"
                  :aria-label="t('playlist.setDurationStartCue')"
                  width="100%"
                  :disabled="busy"
                  :show-bubble="false"
                />
              </label>
              <label @wheel.prevent="wheelCueOption('end', $event)"
                ><span class="cue-overlap-dialog__end-label">
                  <span>{{ t('playlist.setDurationEndCue') }}</span>
                  <button
                    v-if="canSwapCueSlots"
                    type="button"
                    class="cue-overlap-dialog__swap-cues"
                    :disabled="busy"
                    @click.prevent="swapCueSlots"
                  >
                    ⇄
                  </button>
                </span>
                <BaseSelect
                  v-model="endCue"
                  :options="endOptions"
                  :aria-label="t('playlist.setDurationEndCue')"
                  width="100%"
                  :disabled="busy"
                  :show-bubble="false"
                />
              </label>
              <label v-if="!plan.hasLocks"
                ><span>{{ t('mixtape.cueOverlapBpm') }}</span>
                <input
                  v-model="bpm"
                  type="number"
                  min="1.01"
                  max="999"
                  step="0.01"
                  :disabled="busy"
                  :aria-label="t('mixtape.cueOverlapBpm')"
                  @keydown="handleBpmKeydown"
                  @dblclick="bpm = initialBpm"
                  @wheel.prevent="handleBpmWheel"
                />
              </label>
            </div>
            <div
              v-if="!plan.hasLocks"
              class="cue-overlap-dialog__quick-bpms"
              @wheel.prevent="wheelQuickBpms"
            >
              <button
                v-for="preset in quickBpms"
                :key="preset"
                type="button"
                class="cue-overlap-dialog__bpm-pill"
                :aria-pressed="Math.abs(Number(bpm) - preset) < 0.01"
                :disabled="busy"
                @click="bpm = preset"
              >
                {{ preset }} BPM
              </button>
              <button
                v-if="Math.abs(Number(bpm) - initialBpm) >= 0.01"
                type="button"
                class="cue-overlap-dialog__bpm-pill"
                :disabled="busy"
                @click="bpm = initialBpm"
              >
                ↺ {{ Number(initialBpm).toFixed(1) }}
              </button>
            </div>
            <div v-if="!plan.hasLocks" class="cue-overlap-dialog__notice">
              <p>{{ t('mixtape.cueOverlapBoundaryNotice') }}</p>
              <p>{{ t('mixtape.cueOverlapTempoNotice') }}</p>
            </div>
            <h3 class="cue-overlap-dialog__section-title">{{ t('mixtape.cueOverlapPreview') }}</h3>
            <div class="cue-overlap-dialog__summary">
              <strong>{{
                t('mixtape.cueOverlapDuration', {
                  duration:
                    plan.valid || plan.unchanged ? formatCueOverlapTime(plan.durationSec) : '—'
                })
              }}</strong>
              <span>{{ t('playlist.setDurationTrackCount', { count: plan.trackCount }) }}</span>
              <span v-if="plan.missingStartCount">{{
                t('mixtape.cueOverlapStartFallback', { count: plan.missingStartCount })
              }}</span>
              <span v-if="plan.missingEndCount">{{
                t('mixtape.cueOverlapEndFallback', { count: plan.missingEndCount })
              }}</span>
              <button
                v-if="errorRowIndices.length > 0"
                type="button"
                class="cue-overlap-dialog__error-jump"
                data-cue-overlap-error-jump
                @click="jumpToNextErrorRow($event.shiftKey ? -1 : 1)"
                @wheel.prevent="jumpToNextErrorRow($event.deltaY > 0 ? 1 : -1)"
              >
                ⚠ {{ errorRowIndices.length }}
              </button>
            </div>
            <p class="cue-overlap-dialog__preview-hint">
              {{
                t(plan.hasLocks ? 'mixtape.cueOverlapLockPreview' : 'mixtape.cueOverlapPreviewHint')
              }}
            </p>
            <OverlayScrollbarsComponent
              class="cue-overlap-dialog__table-wrap"
              :options="tableScrollbarOptions"
              element="div"
            >
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{{ t('mixtape.cueOverlapTrack') }}</th>
                    <th>{{ t('mixtape.cueOverlapPosition') }}</th>
                    <th>{{ t('mixtape.cueOverlapStartPoint') }}</th>
                    <th>{{ t('mixtape.cueOverlapEndPoint') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(row, index) in plan.rows"
                    :key="row.id"
                    :data-cue-overlap-row="index"
                    :class="{
                      'has-error': row.error,
                      'is-focused-error': row.error && focusedErrorRowIdx === index
                    }"
                  >
                    <td>{{ index + 1 }}</td>
                    <td>
                      <bubbleBoxTrigger
                        tag="span"
                        :title="row.title"
                        class="cue-overlap-dialog__track"
                        >{{ row.title }}</bubbleBoxTrigger
                      >
                      <span v-if="row.error" class="cue-overlap-dialog__error">{{
                        t(`mixtape.cueOverlapError_${row.error}`)
                      }}</span>
                    </td>
                    <td>
                      <span
                        v-if="
                          !row.error &&
                          row.previousStartSec !== undefined &&
                          Math.abs(row.startSec - row.previousStartSec) > 0.0001
                        "
                        class="cue-overlap-dialog__previous"
                        >{{ formatCueOverlapPointTime(row.previousStartSec) }} → </span
                      >{{ row.error ? '—' : formatCueOverlapPointTime(row.startSec) }}
                    </td>
                    <td>
                      {{
                        row.keepIn
                          ? t('mixtape.cueOverlapKept')
                          : row.error
                            ? '—'
                            : formatCueOverlapPointTime(row.inSec)
                      }}
                      <span
                        v-if="
                          !row.keepIn && !row.error && (row.missingStart || startCue === 'start')
                        "
                        class="cue-overlap-dialog__boundary"
                        >{{ t('mixtape.cueOverlapUsesStart') }}</span
                      >
                    </td>
                    <td>
                      {{
                        row.keepOut
                          ? t('mixtape.cueOverlapKept')
                          : row.error
                            ? '—'
                            : formatCueOverlapPointTime(row.outSec)
                      }}
                      <span
                        v-if="!row.keepOut && !row.error && (row.missingEnd || endCue === 'end')"
                        class="cue-overlap-dialog__boundary"
                        >{{ t('mixtape.cueOverlapUsesEnd') }}</span
                      >
                    </td>
                  </tr>
                </tbody>
              </table>
            </OverlayScrollbarsComponent>
            <p
              v-if="plan.unchanged && !plan.rows.some((row) => row.error)"
              class="cue-overlap-dialog__preview-hint"
            >
              {{ t('mixtape.cueOverlapUnchanged') }}
            </p>
            <p
              v-else-if="!plan.valid && !plan.rows.some((row) => row.error)"
              class="cue-overlap-dialog__error"
            >
              {{ t('mixtape.cueOverlapInvalid') }}
            </p>
          </template>
          <p v-else role="alert" class="cue-overlap-dialog__error">
            {{ t('mixtape.cueOverlapChanged') }}
          </p>
          <p v-if="plan && error" role="alert" class="cue-overlap-dialog__error">{{ error }}</p>
        </div>
      </OverlayScrollbarsComponent>
      <DialogActionFooter
        :action-label="
          t(
            busy
              ? 'mixtape.cueOverlapApplying'
              : automatic
                ? 'mixtape.studio.autoMixApply'
                : 'mixtape.cueOverlapApply'
          )
        "
        :action-shortcut="formatChord('Mod+Enter')"
        :action-disabled="busy || !plan?.valid"
        :cancel-disabled="busy"
        @confirm="apply"
        @cancel="cancel"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.cue-overlap-dialog {
  width: min(820px, calc(100vw - 48px));
  max-height: calc(100vh - 48px);
  display: flex;
  flex-direction: column;
  color: var(--text);
}
.cue-overlap-dialog__content {
  padding: 18px 24px;
}
.cue-overlap-dialog__hint {
  margin: 0 0 18px;
  line-height: 1.6;
  color: var(--text-secondary);
}
.cue-overlap-dialog__settings {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}
.cue-overlap-dialog__settings.keeps-tempo {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.cue-overlap-dialog__settings label {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 8px;
}
.cue-overlap-dialog__settings :deep(.base-select) {
  box-sizing: border-box;
  height: 30px;
}
.cue-overlap-dialog__settings input {
  box-sizing: border-box;
  width: 100%;
  height: 30px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text);
}
.cue-overlap-dialog__notice {
  margin: 16px 0;
  padding: 12px 14px;
  background: var(--bg-elev);
  font-size: 12px;
  border: 1px solid var(--border);
  border-radius: 4px;
  line-height: 1.6;
  color: var(--text-secondary);
}
.cue-overlap-dialog__summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  margin-bottom: 14px;
  font-size: 12px;
}
.cue-overlap-dialog__table-wrap {
  max-height: 270px;
  border-radius: 4px;
  border: 1px solid var(--border);
}
table {
  color: var(--text);
  width: 100%;
  min-width: 620px;
  border-collapse: collapse;
  font-size: 12px;
  table-layout: fixed;
}
th,
td {
  padding: 8px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
  font-variant-numeric: tabular-nums;
}
th {
  position: sticky;
  top: 0;
  background: var(--bg-elev);
  z-index: 1;
}
th:first-child {
  width: 28px;
}
th:nth-child(2) {
  width: 36%;
}
.cue-overlap-dialog__track {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cue-overlap-dialog__error {
  display: block;
  margin: 5px 0 0;
  color: var(--danger-text);
  line-height: 1.5;
}
.has-error {
  background: color-mix(in srgb, var(--danger-text) 7%, var(--bg));
}
.has-error.is-focused-error {
  outline: 1px solid var(--danger-text);
  outline-offset: -1px;
  background: color-mix(in srgb, var(--danger-text) 15%, var(--bg));
}
.cue-overlap-dialog__error-jump {
  height: 20px;
  padding: 0 7px;
  border: 1px solid color-mix(in srgb, var(--danger-text) 50%, var(--border));
  border-radius: 999px;
  background: color-mix(in srgb, var(--danger-text) 10%, var(--bg-elev));
  color: var(--danger-text);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  cursor: pointer;

  &:hover {
    background: color-mix(in srgb, var(--danger-text) 18%, var(--bg-elev));
  }
}
.cue-overlap-dialog__body-scroll {
  min-height: 0;
}
.cue-overlap-dialog__notice p {
  margin: 0;
}
.cue-overlap-dialog__notice p + p {
  margin-top: 8px;
}
.cue-overlap-dialog__section-title {
  margin: 18px 0 10px;
  font-size: 14px;
}
.cue-overlap-dialog__preview-hint {
  margin: 0 0 10px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}
.cue-overlap-dialog__previous {
  color: var(--text-secondary);
}
.cue-overlap-dialog__boundary {
  display: block;
  margin-top: 4px;
  font-size: 11px;
  color: var(--text-secondary);
}
.cue-overlap-dialog__settings input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
@media (max-width: 600px) {
  .cue-overlap-dialog__settings,
  .cue-overlap-dialog__settings.keeps-tempo {
    grid-template-columns: 1fr;
  }
  .cue-overlap-dialog__content {
    padding: 16px;
  }
}
.cue-overlap-dialog__end-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.cue-overlap-dialog__swap-cues {
  height: 18px;
  padding: 0 5px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;

  &:hover:enabled {
    color: var(--accent);
    border-color: var(--accent);
    background: var(--hover);
  }
}
.cue-overlap-dialog__quick-bpms {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.cue-overlap-dialog__bpm-pill {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;

  &:hover:enabled {
    color: var(--text);
    background: var(--hover);
  }

  &[aria-pressed='true'] {
    color: var(--accent);
    border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
    background: color-mix(in srgb, var(--accent) 12%, var(--bg-elev));
  }
}
</style>
