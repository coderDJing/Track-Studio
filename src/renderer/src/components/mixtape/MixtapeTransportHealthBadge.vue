<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import type { useMixtapeStudioUi } from '../../composables/mixtape/useMixtapeStudioUi'
import {
  evaluateLiveMixtapeFlightCheck,
  locateMixtapeFlightCheckIssue
} from '../../composables/mixtape/useMixtapeDialogsLayerBindings'

const { mix, pageUi, studio, disabled } = defineProps<{
  mix: ReturnType<typeof useMixtape>
  pageUi: ReturnType<typeof useMixtapePageUi>
  studio: ReturnType<typeof useMixtapeStudioUi>
  disabled?: boolean
}>()

const emit = defineEmits<{
  output: []
}>()

const { t } = useI18n()
const cursorIndex = ref(-1)

watch(
  () => mix.mixtapePlaylistId.value,
  () => {
    cursorIndex.value = -1
  }
)

const report = computed(() => {
  if (mix.tracks.value.length < 2) return null
  return evaluateLiveMixtapeFlightCheck(mix, pageUi, studio)
})

const summaryText = computed(() => {
  const p = report.value
  if (!p || !p.issues.length) return ''
  const parts: string[] = []
  if (p.missingCount > 0)
    parts.push(t('mixtape.studio.exportPreflightMissing', { count: p.missingCount }))
  if (p.clashCount > 0)
    parts.push(t('mixtape.studio.exportPreflightClashes', { count: p.clashCount }))
  if (p.gapCount > 0) parts.push(t('mixtape.studio.exportPreflightGaps', { count: p.gapCount }))
  if (p.unreadyStemCount > 0)
    parts.push(t('mixtape.studio.exportPreflightUnreadyStems', { count: p.unreadyStemCount }))
  if (p.stretchCount > 0)
    parts.push(t('mixtape.studio.exportPreflightStretch', { count: p.stretchCount }))
  if (p.reviewFlagCount > 0)
    parts.push(t('mixtape.studio.exportPreflightReviews', { count: p.reviewFlagCount }))
  return parts.join(' · ')
})

const tooltipTitle = computed(() => {
  if (!report.value) return ''
  if (!report.value.issues.length) return t('mixtape.studio.transportHealthOkHint')
  return t('mixtape.studio.transportHealthWarnHint', { items: summaryText.value })
})

function handleClick(event: MouseEvent) {
  if (disabled || !report.value) return
  if (!report.value.issues.length) {
    emit('output')
    return
  }
  cycleIssue(event.shiftKey ? -1 : 1, event.altKey)
}

function cycleIssue(direction: -1 | 1, play: boolean) {
  const list = report.value?.issues ?? []
  if (!list.length) return
  if (cursorIndex.value < 0) {
    cursorIndex.value = direction > 0 ? 0 : list.length - 1
  } else {
    cursorIndex.value = (cursorIndex.value + direction + list.length) % list.length
  }
  const target = list[cursorIndex.value]
  if (target) locateMixtapeFlightCheckIssue(mix, studio, target, play)
}

function handleWheel(event: WheelEvent) {
  if (disabled || !report.value?.issues.length || !event.deltaY) return
  cycleIssue(event.deltaY < 0 ? -1 : 1, false)
}
</script>

<template>
  <BubbleBoxTrigger
    v-if="report"
    tag="button"
    wrapper-tag="span"
    type="button"
    class="transport-health-badge"
    :class="{
      'is-ok': report.issues.length === 0,
      'is-warn': report.issues.length > 0 && report.missingCount === 0,
      'is-error': report.missingCount > 0
    }"
    :data-transport-health="report.issues.length > 0 ? 'issues' : 'ok'"
    :disabled="disabled"
    :title="tooltipTitle"
    :aria-label="tooltipTitle"
    @click="handleClick"
    @wheel.prevent="handleWheel"
    @contextmenu.prevent="emit('output')"
  >
    <template v-if="report.issues.length > 0">
      <span class="transport-health-badge__icon" aria-hidden="true">!</span>
      <span>{{ report.issues.length }}</span>
    </template>
    <span v-else aria-hidden="true">✓</span>
  </BubbleBoxTrigger>
</template>

<style scoped>
.transport-health-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  min-width: 23px;
  height: 23px;
  padding: 0 6px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.transport-health-badge.is-ok {
  color: var(--studio-sample, #2ea043);
  border-color: color-mix(in srgb, var(--studio-sample, #2ea043) 42%, var(--border));
  background: color-mix(in srgb, var(--studio-sample, #2ea043) 10%, var(--bg));
}

.transport-health-badge.is-warn {
  color: var(--studio-amber, #d97706);
  border-color: color-mix(in srgb, var(--studio-amber, #d97706) 55%, var(--border));
  background: color-mix(in srgb, var(--studio-amber, #d97706) 13%, var(--bg));
}

.transport-health-badge.is-error {
  color: var(--danger-text, #dc2626);
  border-color: color-mix(in srgb, var(--danger-text, #dc2626) 58%, var(--border));
  background: color-mix(in srgb, var(--danger-text, #dc2626) 13%, var(--bg));
}

.transport-health-badge:hover:not(:disabled),
.transport-health-badge:focus-visible {
  background: var(--hover);
  border-color: var(--accent);
  outline: none;
}

.transport-health-badge:disabled {
  opacity: 0.45;
  cursor: default;
}

.transport-health-badge__icon {
  font-weight: 700;
}
</style>
