<script setup lang="ts">
import { computed, ref, onMounted, onScopeDispose, watch } from 'vue'
import type { ArrangementChanges, OrderClock } from '@shared/mixtapeSampleClips'
import { roundSampleSec as round } from '@shared/mixtapeSampleClips'
import { formatTransitionTime as time } from '@shared/playerTime'
import { arrangementTempoKey } from '@shared/mixtapeArrangement'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import { planInsertTime, insertClockTime } from '../../composables/mixtape/studioInsertTime'
import {
  readMixtapeGlobalTempoSnapshot,
  mixtapeGlobalTempoPlaylistId
} from '../../composables/mixtape/mixtapeGlobalTempoState'
import { sampleMixtapeMasterGridBpmAtSec } from '../../composables/mixtape/mixtapeMasterGrid'
import { useMixtapeShortcutLabels } from '../../composables/mixtape/useMixtapeShortcutLabels'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  ui: ReturnType<typeof useMixtapePageUi>
  blocked: boolean
  commit?: (change: ArrangementChanges, at: number, length: number) => Promise<boolean>
}>()
const emit = defineEmits<{ insert: [] }>()
const { mix, ui } = props
const { t } = mix
const { formatChord } = useMixtapeShortcutLabels()
const panel = ref<HTMLFormElement>()
const field = ref<HTMLInputElement>()
const at = ref(0)
const bpm = ref(0)
const bars = ref(true)
const count = ref(4)
const error = ref('')
const busy = ref(false)
const amount = computed(() =>
  round(bars.value ? (240 * count.value) / bpm.value : Number(count.value))
)
const valid = computed(
  () => Number.isFinite(amount.value) && amount.value >= 0.05 && amount.value <= 3600
)
const unavailable = computed(
  () =>
    props.blocked ||
    !props.commit ||
    !mix.timelineDurationSec.value ||
    mix.mixtapeItemsLoading.value ||
    mix.outputRunning.value ||
    mix.sampleClips.busy.value ||
    mix.sampleClips.failed.value ||
    mix.transportPreloading.value ||
    mix.bpmAnalysisActive.value ||
    ui.savingPositionLock.value ||
    ui.projectGainBusy.value ||
    mix.mixtapeDropBusy.value ||
    mixtapeGlobalTempoPlaylistId.value !== mix.mixtapePlaylistId.value
)
function close() {
  panel.value?.hidePopover()
  mix.timelineRootRef.value?.focus({ preventScroll: true })
}
function open() {
  if (!panel.value || busy.value || unavailable.value) return
  if (panel.value.matches(':popover-open')) return close()
  at.value = round(mix.playheadSec.value)
  ui.audition.close()
  mix.handleTransportStop()
  const clock = readMixtapeGlobalTempoSnapshot()
  bpm.value = sampleMixtapeMasterGridBpmAtSec(
    clock.bpmEnvelope,
    at.value,
    mix.tracks.value[0]?.bpm ?? 128
  )
  error.value = ''
  panel.value.showPopover()
  field.value?.select()
}
watch([count, bars], () => {
  error.value = ''
})
const presetChoices = computed(() => (bars.value ? [1, 2, 4, 8, 16, 32] : [0.5, 1, 2, 5, 10, 30]))
function stepCount(dir: 1 | -1, mode: 'fine' | 'normal' | 'coarse') {
  if (busy.value) return
  const base = Number(count.value)
  const safe = Number.isFinite(base) && base > 0 ? base : bars.value ? 4 : 1
  const step = bars.value
    ? mode === 'coarse'
      ? 8
      : mode === 'fine'
        ? 4
        : 1
    : mode === 'coarse'
      ? 5
      : mode === 'fine'
        ? 0.1
        : 1
  count.value = Number(Math.max(bars.value ? 1 : 0.1, safe + dir * step).toFixed(2))
}
function wheelCount(event: WheelEvent) {
  if (!event.deltaY) return
  stepCount(event.deltaY < 0 ? 1 : -1, event.shiftKey ? 'fine' : 'normal')
}
function wheelUnit(event: WheelEvent) {
  if (busy.value || !event.deltaY) return
  bars.value = event.deltaY < 0
}
function stepPresetChoice(direction: 1 | -1) {
  if (busy.value) return
  const list = presetChoices.value
  let bestIdx = 0
  let bestDist = Infinity
  const cur = Number(count.value) || 0
  for (let i = 0; i < list.length; i++) {
    const d = Math.abs(list[i] - cur)
    if (d < bestDist) {
      bestDist = d
      bestIdx = i
    }
  }
  const next = list[Math.max(0, Math.min(list.length - 1, bestIdx + direction))]
  if (next !== undefined) count.value = next
}
function wheelPresets(event: WheelEvent) {
  if (busy.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  stepPresetChoice(delta > 0 ? 1 : -1)
}
function onCountInputKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Home') {
    event.preventDefault()
    count.value = bars.value ? 4 : 1
    return
  }
  if (
    event.key === 'ArrowUp' ||
    event.key === 'ArrowDown' ||
    event.key === 'PageUp' ||
    event.key === 'PageDown'
  ) {
    event.preventDefault()
    const isCoarse = event.key === 'PageUp' || event.key === 'PageDown'
    const dir = event.key === 'ArrowUp' || event.key === 'PageUp' ? 1 : -1
    stepCount(dir, isCoarse ? 'coarse' : event.shiftKey ? 'fine' : 'normal')
  }
}
function onFormKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return
  }
  if (busy.value || event.isComposing || event.repeat || event.ctrlKey || event.metaKey) return
  const inInput = event.target instanceof HTMLInputElement
  if (!event.altKey && inInput) return
  if (event.code === 'KeyB') {
    event.preventDefault()
    bars.value = true
  } else if (event.code === 'KeyS') {
    event.preventDefault()
    bars.value = false
  } else if (event.code === 'KeyU') {
    event.preventDefault()
    bars.value = !bars.value
  } else if (event.key === '0' || event.code === 'KeyR') {
    event.preventDefault()
    count.value = bars.value ? 4 : 1
  } else if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    stepPresetChoice(event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
  } else if (/^[1-6]$/.test(event.key)) {
    const pick = presetChoices.value[Number(event.key) - 1]
    if (pick !== undefined) {
      event.preventDefault()
      count.value = pick
    }
  }
}
watch(mix.mixtapePlaylistId, () => panel.value?.hidePopover())
function keydown(e: KeyboardEvent) {
  if (
    e.code !== 'KeyI' ||
    !(e.ctrlKey || e.metaKey) ||
    e.shiftKey ||
    e.altKey ||
    e.defaultPrevented ||
    e.isComposing ||
    mix.trackContextMenuVisible.value ||
    mix.outputDialogVisible.value ||
    mix.beatAlignDialogVisible.value ||
    mix.autoGainDialogVisible.value ||
    mix.chapterDialogVisible.value ||
    document.querySelector(
      '[aria-modal=true],.dialog-visible,:popover-open,[data-harmonize-steps]'
    ) ||
    (e.target instanceof Element &&
      e.target.closest(
        'input,textarea,select,[role=slider],[role=dialog],[role=combobox],[contenteditable=true]'
      ))
  )
    return
  e.preventDefault()
  if (!e.repeat) open()
}
onMounted(() => window.addEventListener('keydown', keydown))
onScopeDispose(() => window.removeEventListener('keydown', keydown))
async function apply() {
  if (!valid.value || busy.value || unavailable.value || !props.commit) return
  const project = mix.mixtapePlaylistId.value
  const live = readMixtapeGlobalTempoSnapshot()
  const seconds = amount.value
  const point = at.value
  busy.value = true
  try {
    await Promise.all([
      ui.envelopeEditor.flushPendingMixEnvelopePersist(),
      ui.envelopeEditor.flushPendingVolumeMutePersist()
    ])
    const saved: OrderClock = await window.electron.ipcRenderer.invoke(
      'mixtape:project:get-bpm-envelope',
      { playlistId: project }
    )
    if (
      project !== mix.mixtapePlaylistId.value ||
      unavailable.value ||
      !panel.value?.matches(':popover-open')
    )
      return
    if (arrangementTempoKey(live) !== arrangementTempoKey(readMixtapeGlobalTempoSnapshot())) {
      error.value = t('mixtape.sampleSaveFailed')
      return
    }
    const plan = planInsertTime({
      at: point,
      bpm: bpm.value,
      length: seconds,
      rows: mix.laneTracks.value.flat(),
      clips: mix.sampleClips.clips.value,
      raw: mix.sampleClips.rawClips.value,
      lanes: ui.sampleClipProps.value.displayLanes,
      duration: mix.resolveTrackDurationSeconds,
      sourceDuration: mix.resolveTrackSourceDurationSeconds
    })
    if (typeof plan === 'string') {
      error.value = t('mixtape.studio.gapError_' + plan)
      return
    }
    plan.orderClock = { before: saved, after: insertClockTime(live, point, seconds) }
    if (await props.commit(plan, point, seconds)) {
      emit('insert')
      close()
      ui.showToast(t('mixtape.studio.gapSaved', { time: time(seconds) }))
    } else error.value = t('mixtape.sampleSaveFailed')
  } catch (cause) {
    console.error('[mixtape] insert time failed', cause)
    error.value = t('mixtape.sampleSaveFailed')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <BubbleBoxTrigger
    tag="button"
    wrapper-tag="span"
    type="button"
    class="gap-trigger"
    data-insert-time
    :disabled="unavailable || busy"
    :title="t('mixtape.studio.insertTime')"
    :shortcut="formatChord('Mod+I')"
    :aria-label="t('mixtape.studio.insertTime')"
    aria-haspopup="dialog"
    aria-controls="mixtape-insert-time"
    @click="open"
  >
    <svg
      viewBox="0 0 16 16"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      aria-hidden="true"
    >
      <path d="M1 3h3v10H1m14-10h-3v10h3M5 8h6M8 5v6" />
    </svg>
  </BubbleBoxTrigger>
  <form
    id="mixtape-insert-time"
    ref="panel"
    class="gap-form"
    popover="auto"
    role="dialog"
    :aria-label="t('mixtape.studio.insertTime')"
    @submit.prevent="apply"
    @keydown="onFormKeydown"
  >
    <header>
      <b>{{ t('mixtape.studio.insertTime') }}</b
      ><span
        ><template v-if="bpm > 0">{{ Number(bpm.toFixed(1)) }} BPM · </template
        >{{ t('mixtape.studio.gapAt', { time: time(at) }) }}</span
      >
    </header>
    <p>{{ t('mixtape.studio.gapHint') }}</p>
    <div class="gap-entry">
      <input
        ref="field"
        v-model.number="count"
        type="number"
        min="0.01"
        step="any"
        :disabled="busy"
        :aria-label="t('mixtape.studio.gapDuration')"
        @keydown="onCountInputKeydown"
        @dblclick="count = bars ? 4 : 1"
        @wheel.prevent="wheelCount"
      />
      <div class="gap-units" @wheel.prevent="wheelUnit">
        <button
          v-for="unit in [true, false]"
          :key="String(unit)"
          type="button"
          :aria-pressed="bars === unit"
          :disabled="busy"
          @click="bars = unit"
        >
          {{ t(unit ? 'mixtape.studio.gapBars' : 'mixtape.studio.gapSeconds') }}
        </button>
      </div>
      <output>{{ valid ? `${time(amount)} → ${time(at + amount)}` : '—' }}</output>
    </div>
    <div class="gap-presets" @wheel.prevent="wheelPresets">
      <button
        v-for="n in presetChoices"
        :key="n"
        :aria-pressed="count === n"
        type="button"
        :disabled="busy"
        @click="count = n"
      >
        {{ n }}
      </button>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <footer>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        :title="t('mixtape.studio.gapCancel')"
        shortcut="Esc"
        @click="close"
        >{{ t('mixtape.studio.gapCancel') }}</BubbleBoxTrigger
      ><BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="submit"
        :disabled="!valid || busy || unavailable"
        :title="t('mixtape.studio.gapApply')"
        shortcut="Enter"
      >
        {{ t('mixtape.studio.gapApply') }}
      </BubbleBoxTrigger>
    </footer>
  </form>
</template>

<style scoped lang="scss">
.gap-trigger {
  anchor-name: --insert-time;
  display: grid;
  place-items: center;
  width: 22px;
  height: 23px;
  border: 1px solid var(--border);
  color: var(--text);
  background: var(--bg);
  border-radius: 3px;
  padding: 0;
}
.gap-trigger:enabled:hover,
.gap-form button:enabled:hover {
  background: var(--hover);
  cursor: pointer;
}
.gap-trigger:disabled,
.gap-form button:disabled {
  opacity: 0.45;
}
.gap-form {
  position: fixed;
  inset: auto;
  margin: 0;
  position-anchor: --insert-time;
  left: clamp(6px, calc(anchor(center) - 130px), calc(100vw - 292px));
  bottom: calc(anchor(top) + 5px);
  box-sizing: border-box;
  width: min(286px, calc(100vw - 12px));
  max-height: calc(100vh - 14px);
  overflow: auto;
  color: var(--text);
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 5px;
  box-shadow: 0 4px 14px var(--mixtape-menu-shadow);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  padding: 10px;
  header,
  div,
  footer {
    display: flex;
    gap: 4px;
    align-items: center;
  }
  header {
    justify-content: space-between;
  }
  header span,
  p {
    font-size: 11px;
    color: var(--text-weak);
  }
  p {
    white-space: normal;
    line-height: 1.55;
    margin: 7px 0;
  }
  input,
  :deep(button),
  button {
    box-sizing: border-box;
    height: 24px;
    background: var(--bg);
    color: inherit;
    border: 1px solid var(--border);
    border-radius: 3px;
    font: inherit;
    padding: 0 7px;
  }
  input {
    width: 60px;
  }
  button[aria-pressed='true'],
  :deep(button[type='submit']),
  button[type='submit'] {
    border-color: var(--studio-amber);
    background: color-mix(in srgb, var(--studio-amber) 16%, var(--bg));
  }
  output {
    margin-left: auto;
    font-size: 11px;
    white-space: nowrap;
  }
  .gap-presets {
    margin-top: 6px;
    button {
      flex: 1;
    }
  }
  footer {
    justify-content: flex-end;
    margin-top: 10px;
  }
  [role='alert'] {
    color: var(--studio-amber);
  }
}
</style>
