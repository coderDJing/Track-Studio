<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatPlayerTime } from '@shared/playerTime'
import { t } from '@renderer/utils/translate'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type {
  MixtapeExportPreflight,
  MixtapeFlightCheckIssue,
  MixtapeFlightCheckIssueKind
} from '@renderer/composables/mixtape/mixtapeExportFlightCheck'

const props = defineProps<{
  preflight: MixtapeExportPreflight
  busy?: boolean
}>()

const emit = defineEmits<{
  resolveClashes: []
  closeGaps: []
  prepareStems: []
  locate: [issue: MixtapeFlightCheckIssue, play: boolean]
}>()

const expanded = ref(false)
const activeFilter = ref<'all' | MixtapeFlightCheckIssueKind>('all')

watch(
  () => props.preflight.missingCount > 0,
  (hasFatal) => {
    if (hasFatal) expanded.value = true
  },
  { immediate: true }
)

const summaryBadges = computed(() => {
  const p = props.preflight
  const items: string[] = []
  if (p.missingCount > 0) {
    items.push(t('mixtape.studio.exportPreflightMissing', { count: p.missingCount }))
  }
  if (p.clashCount > 0) {
    items.push(t('mixtape.studio.exportPreflightClashes', { count: p.clashCount }))
  }
  if (p.gapCount > 0) {
    items.push(t('mixtape.studio.exportPreflightGaps', { count: p.gapCount }))
  }
  if (p.unreadyStemCount > 0) {
    items.push(t('mixtape.studio.exportPreflightUnreadyStems', { count: p.unreadyStemCount }))
  }
  if (p.stretchCount > 0) {
    items.push(t('mixtape.studio.exportPreflightStretch', { count: p.stretchCount }))
  }
  if (p.reviewFlagCount > 0) {
    items.push(t('mixtape.studio.exportPreflightReviews', { count: p.reviewFlagCount }))
  }
  return items
})

const filterOptions = computed(() => {
  const counts = new Map<MixtapeFlightCheckIssueKind, number>()
  for (const issue of props.preflight.issues) {
    counts.set(issue.kind, (counts.get(issue.kind) ?? 0) + 1)
  }
  if (counts.size < 2) return []
  const order: MixtapeFlightCheckIssueKind[] = [
    'missing',
    'clash',
    'gap',
    'unreadyStem',
    'bpmStretch',
    'reviewFlag'
  ]
  return [
    { id: 'all' as const, count: props.preflight.issues.length },
    ...order.filter((k) => (counts.get(k) ?? 0) > 0).map((id) => ({ id, count: counts.get(id)! }))
  ]
})

watch(filterOptions, (opts) => {
  if (activeFilter.value !== 'all' && !opts.some((opt) => opt.id === activeFilter.value)) {
    activeFilter.value = 'all'
  }
})

const visibleIssues = computed(() =>
  activeFilter.value === 'all'
    ? props.preflight.issues
    : props.preflight.issues.filter((issue) => issue.kind === activeFilter.value)
)

const hasError = computed(() => props.preflight.missingCount > 0)
const hasIssues = computed(() => summaryBadges.value.length > 0)

function onFilterWheel(event: WheelEvent) {
  const opts = filterOptions.value
  if (opts.length < 2) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = opts.findIndex((o) => o.id === activeFilter.value)
  const next = opts[((idx < 0 ? 0 : idx) + (delta > 0 ? 1 : -1) + opts.length) % opts.length]
  if (next) activeFilter.value = next.id
}

function formatIssueLabel(issue: MixtapeFlightCheckIssue): string {
  switch (issue.kind) {
    case 'missing':
      return t('mixtape.studio.flightIssueMissing', { title: issue.trackTitle })
    case 'clash':
      return t('mixtape.studio.flightIssueClash', {
        first: issue.trackTitle,
        second: issue.nextTrackTitle ?? '',
        detail: issue.detailValue ?? ''
      })
    case 'gap':
      return t('mixtape.studio.flightIssueGap', {
        first: issue.trackTitle,
        second: issue.nextTrackTitle ?? '',
        gap: issue.detailValue ?? ''
      })
    case 'bpmStretch':
      return t('mixtape.studio.flightIssueStretch', {
        title: issue.trackTitle,
        stretch: issue.detailValue ?? ''
      })
    case 'unreadyStem':
      return t('mixtape.studio.flightIssueUnreadyStem', { title: issue.trackTitle })
    case 'reviewFlag':
      return t('mixtape.studio.flightIssueReview', {
        first: issue.trackTitle,
        second: issue.nextTrackTitle ?? ''
      })
  }
}

function onListKeydown(event: KeyboardEvent) {
  if (
    event.key !== 'ArrowDown' &&
    event.key !== 'ArrowUp' &&
    event.key !== 'Home' &&
    event.key !== 'End'
  )
    return
  const list = event.currentTarget as HTMLElement | null
  const buttons = [...(list?.querySelectorAll<HTMLButtonElement>('[data-flight-issue]') ?? [])]
  const active = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>(
    '[data-flight-issue]'
  )
  const idx = active ? buttons.indexOf(active) : -1
  if (idx < 0 || buttons.length < 2) return
  event.preventDefault()
  event.stopPropagation()
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : (idx + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
  buttons[nextIdx]?.focus({ preventScroll: true })
  buttons[nextIdx]?.scrollIntoView({ block: 'nearest' })
}
</script>

<template>
  <div
    class="export-preflight"
    :class="{ 'is-warn': hasIssues && !hasError, 'is-error': hasError }"
    data-export-preflight
  >
    <div class="export-preflight__header">
      <span class="export-preflight__text">
        {{
          hasIssues
            ? t('mixtape.studio.exportPreflightWarn', { items: summaryBadges.join(' · ') })
            : t('mixtape.studio.exportPreflightOk')
        }}
      </span>
      <div v-if="hasIssues" class="export-preflight__actions">
        <button
          v-if="preflight.clashCount > 0"
          type="button"
          class="export-preflight__btn"
          :disabled="busy"
          @click="emit('resolveClashes')"
        >
          {{ t('mixtape.studio.exportPreflightFixClashes') }}
        </button>
        <button
          v-if="preflight.gapCount > 0"
          type="button"
          class="export-preflight__btn"
          :disabled="busy"
          @click="emit('closeGaps')"
        >
          {{ t('mixtape.studio.exportPreflightFixGaps') }}
        </button>
        <button
          v-if="preflight.unreadyStemCount > 0"
          type="button"
          class="export-preflight__btn"
          data-flight-fix-stems
          :disabled="busy"
          @click="emit('prepareStems')"
        >
          {{ t('mixtape.studio.exportPreflightFixStems') }}
        </button>
        <button
          v-if="preflight.issues.length > 0"
          type="button"
          class="export-preflight__btn export-preflight__btn--ghost"
          data-flight-check-toggle
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        >
          {{
            t(
              expanded
                ? 'mixtape.studio.exportPreflightHideDetails'
                : 'mixtape.studio.exportPreflightDetails',
              { count: preflight.issues.length }
            )
          }}
        </button>
      </div>
    </div>
    <div
      v-if="expanded && filterOptions.length > 1"
      class="export-preflight__filters"
      role="group"
      @wheel.prevent="onFilterWheel"
    >
      <button
        v-for="opt in filterOptions"
        :key="opt.id"
        type="button"
        class="export-preflight__filter"
        :data-flight-filter="opt.id"
        :aria-pressed="activeFilter === opt.id"
        @click="activeFilter = opt.id"
      >
        {{ t('mixtape.studio.flightFilter_' + opt.id) }} · {{ opt.count }}
      </button>
    </div>
    <div
      v-if="expanded && visibleIssues.length > 0"
      class="export-preflight__list"
      role="list"
      @keydown="onListKeydown"
    >
      <BubbleBoxTrigger
        v-for="issue in visibleIssues"
        :key="issue.id"
        tag="button"
        type="button"
        class="export-preflight__issue"
        :class="{ 'is-error': issue.severity === 'error' }"
        :data-flight-issue="issue.id"
        :title="t('mixtape.studio.exportPreflightLocateHint')"
        @click="emit('locate', issue, $event.shiftKey)"
        @keydown.enter.stop.prevent="emit('locate', issue, $event.shiftKey)"
      >
        <span class="export-preflight__issue-time">{{ formatPlayerTime(issue.startSec) }}</span>
        <span class="export-preflight__issue-label">{{ formatIssueLabel(issue) }}</span>
      </BubbleBoxTrigger>
    </div>
  </div>
</template>

<style scoped lang="scss">
.export-preflight {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px 10px;
  border-radius: 5px;
  border: 1px solid color-mix(in srgb, var(--studio-sample, #2ea043) 45%, var(--border));
  background: color-mix(in srgb, var(--studio-sample, #2ea043) 10%, var(--bg-elev));
  color: var(--text);
  font-size: 12px;
  line-height: 1.4;
}

.export-preflight.is-warn {
  border-color: color-mix(in srgb, var(--studio-amber, #d97706) 55%, var(--border));
  background: color-mix(in srgb, var(--studio-amber, #d97706) 12%, var(--bg-elev));
}

.export-preflight.is-error {
  border-color: color-mix(in srgb, var(--danger, #dc2626) 55%, var(--border));
  background: color-mix(in srgb, var(--danger, #dc2626) 11%, var(--bg-elev));
}

.export-preflight__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.export-preflight__text {
  min-width: 0;
  flex: 1 1 180px;
}

.export-preflight__actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  flex-shrink: 0;
}

.export-preflight__btn {
  appearance: none;
  border: 1px solid color-mix(in srgb, var(--studio-amber, #d97706) 55%, var(--border));
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text);
  font-size: 11px;
  padding: 2px 8px;
  cursor: pointer;
  white-space: nowrap;
}

.export-preflight__btn--ghost {
  border-color: var(--border);
  color: var(--text-secondary);
}

.export-preflight__btn:hover:not(:disabled),
.export-preflight__btn:focus-visible {
  background: var(--hover);
  border-color: var(--accent);
  color: var(--text);
  outline: none;
}

.export-preflight__btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.export-preflight__filters {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding-top: 4px;
  border-top: 1px solid color-mix(in srgb, var(--border) 75%, transparent);
}

.export-preflight__filter {
  appearance: none;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  font: inherit;
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  padding: 1px 7px;
  cursor: pointer;
  white-space: nowrap;
}

.export-preflight__filter:hover,
.export-preflight__filter:focus-visible {
  background: var(--hover);
  color: var(--text);
  border-color: var(--accent);
  outline: none;
}

.export-preflight__filter[aria-pressed='true'] {
  color: var(--text);
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 15%, var(--bg-elev));
}

.export-preflight__list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: 136px;
  overflow-y: auto;
  padding-top: 4px;
  border-top: 1px solid color-mix(in srgb, var(--border) 75%, transparent);
}

.export-preflight__filters + .export-preflight__list {
  border-top: 0;
  padding-top: 0;
}

.export-preflight__issue {
  appearance: none;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 4px 6px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: color-mix(in srgb, var(--bg-elev) 72%, transparent);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}

.export-preflight__issue:hover,
.export-preflight__issue:focus-visible {
  background: var(--hover);
  border-color: var(--accent);
  outline: none;
}

.export-preflight__issue.is-error .export-preflight__issue-time {
  color: var(--danger, #dc2626);
}

.export-preflight__issue-time {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  color: var(--text-secondary);
}

.export-preflight__issue-label {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
