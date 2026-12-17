<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { StudioTransitionPreset } from '../../composables/mixtape/clubCraftTransitionPresets'
import type {
  TransitionAdviceReason,
  TransitionAdvisorTone,
  TransitionPrescription
} from '../../composables/mixtape/studioTransitionAdvisor'

const props = defineProps<{
  prescriptions: readonly TransitionPrescription[]
  primaryReason?: TransitionAdviceReason
  bpmGapPct?: number
  tone?: TransitionAdvisorTone
  activePreset: StudioTransitionPreset | null
  unsynced?: boolean
  canUnsync?: boolean
  disabled: boolean
}>()

const emit = defineEmits<{
  apply: [prescription: TransitionPrescription, presetOnly: boolean]
  genreBridge: [spinback: boolean]
}>()

const { t } = useI18n()
const hostRef = ref<HTMLElement>()
const showGenreBridge = computed(() => (props.bpmGapPct ?? 0) >= 10 && Boolean(props.canUnsync))

function onAdvisorKeydown(event: KeyboardEvent) {
  if (props.disabled || event.ctrlKey || event.metaKey || event.altKey) return
  if (/^[1-3]$/.test(event.key)) {
    const rec = props.prescriptions[Number(event.key) - 1]
    if (rec) {
      event.preventDefault()
      event.stopPropagation()
      emit('apply', rec, event.shiftKey)
    }
    return
  }
  if (showGenreBridge.value && (event.key === '4' || event.code === 'KeyB')) {
    event.preventDefault()
    event.stopPropagation()
    emit('genreBridge', event.shiftKey)
    return
  }
  if (!['ArrowLeft', 'ArrowRight', '[', ']', 'Home', 'End'].includes(event.key)) return
  const host = event.currentTarget as HTMLElement | null
  if (!host) return
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button.advisor-chip:enabled')]
  if (buttons.length < 2) return
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  event.preventDefault()
  event.stopPropagation()
  const forward = event.key === 'ArrowRight' || event.key === ']'
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : ((idx < 0 ? 0 : idx) + (forward ? 1 : -1) + buttons.length) % buttons.length
  buttons[nextIdx]?.focus({ preventScroll: true })
}

function onAdvisorWheel(event: WheelEvent) {
  if (props.disabled) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const host = hostRef.value
  const buttons = [
    ...(host?.querySelectorAll<HTMLButtonElement>('button.advisor-chip:enabled') ?? [])
  ]
  if (buttons.length < 2) return
  const focusedIdx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const activeIdx = props.prescriptions.findIndex((rec) => rec.preset === props.activePreset)
  const baseIdx =
    focusedIdx >= 0
      ? focusedIdx
      : activeIdx >= 0
        ? activeIdx
        : showGenreBridge.value && props.unsynced
          ? props.prescriptions.length
          : 0
  const nextIdx = (baseIdx + (delta > 0 ? 1 : -1) + buttons.length) % buttons.length
  buttons[nextIdx]?.focus({ preventScroll: true })
  if (event.altKey) {
    const rec = props.prescriptions[nextIdx]
    if (rec) emit('apply', rec, event.shiftKey)
    else if (showGenreBridge.value && nextIdx === props.prescriptions.length) {
      emit('genreBridge', event.shiftKey)
    }
  }
}

function onChipKeydown(rec: TransitionPrescription, event: KeyboardEvent) {
  if (props.disabled) return
  if ((event.key === 'Enter' || event.key === ' ') && event.shiftKey) {
    event.preventDefault()
    event.stopPropagation()
    emit('apply', rec, true)
  }
}

function onBridgeKeydown(event: KeyboardEvent) {
  if (props.disabled) return
  if ((event.key === 'Enter' || event.key === ' ') && event.shiftKey) {
    event.preventDefault()
    event.stopPropagation()
    emit('genreBridge', true)
  }
}
</script>

<template>
  <div
    v-if="prescriptions.length"
    ref="hostRef"
    class="transition-advisor"
    role="group"
    data-transition-advisor
    :aria-label="t('mixtape.studio.advisor.label')"
    @keydown="onAdvisorKeydown"
    @wheel.prevent="onAdvisorWheel"
  >
    <span class="advisor-label">★ {{ t('mixtape.studio.advisor.label') }}</span>
    <span
      v-if="primaryReason"
      class="advisor-diagnosis"
      data-advisor-diagnosis
      :data-tone="tone ?? 'match'"
    >
      {{ t('mixtape.studio.advisor.tag_' + primaryReason, { pct: (bpmGapPct ?? 0).toFixed(0) }) }}
    </span>
    <BubbleBoxTrigger
      v-for="(rec, idx) in prescriptions"
      :key="rec.preset"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="advisor-chip"
      :class="{ 'is-top': idx === 0 }"
      :data-advisor-preset="rec.preset"
      :aria-pressed="activePreset === rec.preset"
      :disabled="disabled"
      :shortcut="String(idx + 1)"
      :title="
        [
          t('mixtape.studio.advisor.reason_' + rec.reason, {
            preset: t('mixtape.audition.' + rec.preset),
            bars: rec.bars
          }),
          rec.releaseSync && canUnsync && !unsynced
            ? t('mixtape.studio.advisor.autoReleaseSyncHint')
            : ''
        ]
          .filter(Boolean)
          .join(' · ')
      "
      @click="emit('apply', rec, $event.shiftKey)"
      @keydown="onChipKeydown(rec, $event)"
    >
      <span v-if="rec.releaseSync" class="advisor-chip__unsync" aria-hidden="true">⚡</span>
      <span class="advisor-chip__name">{{ t('mixtape.audition.' + rec.preset) }}</span>
      <em class="advisor-chip__bars">{{ t('mixtape.transitionSize.bars', { n: rec.bars }) }}</em>
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      v-if="showGenreBridge"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="advisor-chip advisor-chip--bridge"
      data-advisor-genre-bridge
      :aria-pressed="Boolean(unsynced)"
      :disabled="disabled"
      shortcut="4"
      :title="
        t(
          unsynced
            ? 'mixtape.studio.advisor.genreBridgeActiveHint'
            : 'mixtape.studio.advisor.genreBridgeHint'
        )
      "
      @click="emit('genreBridge', $event.shiftKey)"
      @keydown="onBridgeKeydown"
    >
      <span class="advisor-chip__unsync" aria-hidden="true">{{ unsynced ? '✓' : '⚡' }}</span>
      <span class="advisor-chip__name">{{
        t(
          unsynced
            ? activePreset === 'backspinEcho'
              ? 'mixtape.studio.advisor.genreBridgeSpinbackActive'
              : 'mixtape.studio.advisor.genreBridgeActive'
            : 'mixtape.studio.advisor.genreBridge'
        )
      }}</span>
    </BubbleBoxTrigger>
  </div>
</template>

<style scoped>
.transition-advisor {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  padding: 2px 6px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
}
.advisor-label {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--studio-amber);
  white-space: nowrap;
  margin-inline-end: 1px;
}
.advisor-diagnosis {
  display: inline-flex;
  align-items: center;
  height: 17px;
  padding: 0 5px;
  border-radius: 9px;
  font-size: 10px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  margin-inline-end: 2px;
  color: var(--studio-sample);
  background: color-mix(in srgb, var(--studio-sample) 14%, var(--bg));
  border: 1px solid color-mix(in srgb, var(--studio-sample) 38%, var(--border));
}
.advisor-diagnosis[data-tone='warn'] {
  color: var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 14%, var(--bg));
  border-color: color-mix(in srgb, var(--studio-amber) 42%, var(--border));
}
.advisor-diagnosis[data-tone='lift'] {
  color: var(--studio-deck-b, var(--accent));
  background: color-mix(in srgb, var(--studio-deck-b, var(--accent)) 14%, var(--bg));
  border-color: color-mix(in srgb, var(--studio-deck-b, var(--accent)) 40%, var(--border));
}
.advisor-diagnosis[data-tone='cool'] {
  color: var(--studio-deck-a, var(--text-secondary));
  background: color-mix(in srgb, var(--studio-deck-a, var(--text-secondary)) 14%, var(--bg));
  border-color: color-mix(in srgb, var(--studio-deck-a, var(--text-secondary)) 38%, var(--border));
}
.advisor-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 20px;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.advisor-chip.is-top {
  border-color: color-mix(in srgb, var(--studio-amber) 48%, var(--border));
}
.advisor-chip:hover:enabled,
.advisor-chip:focus-visible {
  border-color: var(--studio-amber);
  background: var(--hover);
  outline: none;
}
.advisor-chip[aria-pressed='true'] {
  border-color: var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 18%, var(--bg-elev));
}
.advisor-chip__bars {
  font-style: normal;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}
.advisor-chip__unsync {
  font-size: 10px;
  line-height: 1;
  color: var(--studio-amber);
}
.advisor-chip--bridge {
  border-style: dashed;
  border-color: color-mix(in srgb, var(--studio-amber) 52%, var(--border));
}
.advisor-chip--bridge[aria-pressed='true'] {
  border-style: solid;
}
</style>
