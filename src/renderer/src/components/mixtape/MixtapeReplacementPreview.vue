<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import type { useStudioReplacement } from '../../composables/mixtape/useStudioReplacement'
import { formatTransitionTime } from '@shared/playerTime'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
const props = defineProps<{ replacement: ReturnType<typeof useStudioReplacement> }>()
const { plan, busy, apply, cancel, listen, hearing } = props.replacement
const { t } = useI18n()
const sides = ['entry', 'exit'] as const
function canListen(side: (typeof sides)[number]) {
  const current = plan.value
  return Boolean(
    current && !busy.value && current[side].row && !current[side].missing && !current.needsStems
  )
}
function toggleSpaceListen() {
  if (hearing('entry')) {
    void listen('entry')
    return
  }
  if (hearing('exit')) {
    void listen('exit')
    return
  }
  if (canListen('entry')) void listen('entry')
  else if (canListen('exit')) void listen('exit')
}
function stepListenSide(dir: -1 | 1) {
  const preferred = dir < 0 ? 'entry' : 'exit'
  const fallback = dir < 0 ? 'exit' : 'entry'
  const next = canListen(preferred) ? preferred : canListen(fallback) ? fallback : null
  if (next && !hearing(next)) void listen(next)
}
function onLocationsWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  stepListenSide(delta > 0 ? 1 : -1)
}
function onKeyDown(e: KeyboardEvent) {
  const current = plan.value
  if (!current || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
  const target = e.target as HTMLElement | null
  if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return
  if (e.key === 'Escape') {
    if (busy.value) return
    e.preventDefault()
    cancel()
  } else if (e.key === 'Enter') {
    if (busy.value || !current.allowed || target?.closest('button, a')) return
    e.preventDefault()
    void apply()
  } else if ((e.code === 'Space' || e.key === ' ') && !target?.closest('button, a')) {
    if (
      !e.repeat &&
      (canListen('entry') || canListen('exit') || hearing('entry') || hearing('exit'))
    ) {
      e.preventDefault()
      toggleSpaceListen()
    }
  } else if ((e.key === '1' || e.key === 'Home') && canListen('entry')) {
    e.preventDefault()
    void listen('entry')
  } else if ((e.key === '2' || e.key === 'End') && canListen('exit')) {
    e.preventDefault()
    void listen('exit')
  } else if (
    !e.repeat &&
    (e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight' ||
      e.code === 'BracketLeft' ||
      e.code === 'BracketRight' ||
      e.key === '[' ||
      e.key === ']')
  ) {
    if (!canListen('entry') && !canListen('exit')) return
    e.preventDefault()
    stepListenSide(e.key === 'ArrowRight' || e.code === 'BracketRight' || e.key === ']' ? 1 : -1)
  }
}
onMounted(() => window.addEventListener('keydown', onKeyDown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeyDown))
</script>
<template>
  <section v-if="plan" class="replace-review" :aria-label="t('mixtape.studio.replacement.menu')">
    <div class="names">
      <span>{{ t('mixtape.studio.replacement.menu') }}</span>
      <BubbleBoxTrigger
        tag="strong"
        only-when-overflow
        :title="plan.p.title + ' → ' + plan.track.title"
        >{{ plan.p.title }} → {{ plan.track.title }}</BubbleBoxTrigger
      >
      <div v-if="plan.bpmSummary || plan.keySummary" class="replace-meta">
        <b v-if="plan.bpmSummary">{{ plan.bpmSummary }}</b>
        <b v-if="plan.keySummary">{{ plan.keySummary }}</b>
      </div>
    </div>
    <div class="locations" @wheel.prevent="onLocationsWheel">
      <div v-for="(side, idx) in sides" :key="side" class="side">
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          :disabled="busy || !plan[side].row || !!plan[side].missing || plan.needsStems"
          :aria-pressed="hearing(side)"
          :title="t('mixtape.studio.replacement.' + side)"
          :shortcut="String(idx + 1)"
          @click="listen(side)"
        >
          <span aria-hidden="true">{{ hearing(side) ? '■' : '▶' }}</span>
          {{ t('mixtape.studio.replacement.' + side) }}
        </BubbleBoxTrigger>
        <small :class="{ short: plan[side].missing }">{{
          plan[side].missing
            ? t('mixtape.studio.replacement.short', {
                seconds: Number(plan[side].missing.toFixed(2))
              })
            : plan[side].row
              ? formatTransitionTime(plan[side].row.start) +
                ' – ' +
                formatTransitionTime(plan[side].row.end)
              : t('mixtape.studio.replacement.none')
        }}</small>
      </div>
    </div>
    <span v-if="plan.linkedSamples">{{
      t('mixtape.studio.replacement.linked', { count: plan.linkedSamples })
    }}</span>
    <span v-if="plan.needsStems" role="status">{{ t('mixtape.studio.replacement.stems') }}</span>
    <div class="decision">
      <BubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        :disabled="busy"
        :title="t('common.cancel')"
        shortcut="Esc"
        @click="cancel"
        >{{ t('common.cancel') }}</BubbleBoxTrigger
      >
      <BubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        class="confirm"
        :disabled="busy || !plan.allowed"
        :title="t('mixtape.studio.replacement.apply')"
        shortcut="Enter"
        @click="apply"
      >
        {{ t('mixtape.studio.replacement.apply') }}
      </BubbleBoxTrigger>
    </div>
  </section>
</template>
<style scoped>
.replace-review {
  flex: none;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px 16px;
  padding: 7px 12px;
  border-block: 1px solid var(--border);
  border-inline-start: 3px solid var(--studio-transition);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 12px;
}
.names {
  display: grid;
  min-width: 90px;
  max-width: 38%;
  gap: 2px;
}
.names span,
.side small {
  color: var(--text-secondary);
  font-size: 10px;
}
.names strong {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.replace-meta {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 1px;
}
.replace-meta b {
  font-weight: 500;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  padding: 0 5px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text-secondary);
}
.locations,
.decision {
  display: flex;
  gap: 8px;
  align-items: center;
}
.decision {
  margin-inline-start: auto;
}
.side {
  display: grid;
  gap: 2px;
}
.side small {
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.side small.short {
  color: var(--studio-amber);
}
:deep(button) {
  cursor: pointer;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  padding: 3px 8px;
  font: inherit;
}
:deep(button:hover:enabled),
:deep(button[aria-pressed='true']) {
  border-color: var(--studio-transition);
}
:deep(button:focus-visible) {
  outline: 1px solid var(--focus-border, var(--accent));
}
:deep(.confirm) {
  background: var(--accent);
  color: white;
}
:deep(button:disabled) {
  opacity: 0.48;
  cursor: default;
}
</style>
