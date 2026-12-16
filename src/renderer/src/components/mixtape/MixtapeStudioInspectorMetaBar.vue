<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { summarizeInspectorTransitionMeta } from '../../composables/mixtape/studioInspectorSummary'
import type {
  ClashResolveMode,
  detectTransitionBassClash,
  detectTransitionClash
} from '../../composables/mixtape/studioTransitionClash'

defineProps<{
  meta: ReturnType<typeof summarizeInspectorTransitionMeta>
  transitionClash: ReturnType<typeof detectTransitionClash>
  bassClash: ReturnType<typeof detectTransitionBassClash>
  resolveDisabled: boolean
}>()

const emit = defineEmits<{
  resolveClash: [mode: ClashResolveMode]
}>()

const { t } = useI18n()

function onMetaKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (!['ArrowLeft', 'ArrowRight', '[', ']', 'Home', 'End'].includes(event.key)) return
  const host = event.currentTarget as HTMLElement | null
  if (!host) return
  const buttons = [
    ...host.querySelectorAll<HTMLButtonElement>('button.studio-resolve-clash:enabled')
  ]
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
</script>

<template>
  <div class="studio-inspector-meta" @keydown="onMetaKeydown">
    <BubbleBoxTrigger
      v-if="meta.overlapText"
      tag="span"
      class="studio-inspector-pill"
      :title="t('mixtape.studio.inspectorOverlapHint', { sec: meta.overlapSec.toFixed(1) })"
      >{{ meta.overlapText }}</BubbleBoxTrigger
    >
    <BubbleBoxTrigger
      v-if="meta.bpmText"
      tag="span"
      class="studio-inspector-pill"
      :class="{ 'is-warn': meta.bpmWarn }"
      :title="t('mixtape.studio.inspectorBpmHint')"
      >{{ meta.bpmText }}</BubbleBoxTrigger
    >
    <BubbleBoxTrigger
      v-if="meta.keyText"
      tag="span"
      class="studio-inspector-pill"
      :class="{
        'is-compatible': meta.compatible === true,
        'is-clash': meta.compatible === false
      }"
      :title="
        t(
          meta.compatible === false
            ? 'mixtape.studio.inspectorKeyClashHint'
            : 'mixtape.studio.inspectorKeyCompatibleHint'
        )
      "
      >{{ meta.keyText }}</BubbleBoxTrigger
    >
    <BubbleBoxTrigger
      v-if="meta.energyText"
      tag="span"
      class="studio-inspector-pill"
      :class="{
        'is-energy-lift': meta.energyTrend === 'lift',
        'is-energy-cool': meta.energyTrend === 'cool'
      }"
      data-transition-energy
      :title="t('mixtape.studio.inspectorEnergyHint')"
      >{{ meta.energyText }}</BubbleBoxTrigger
    >
    <BubbleBoxTrigger
      v-if="transitionClash"
      tag="span"
      class="studio-inspector-pill"
      :class="transitionClash.resolved ? 'is-compatible' : 'is-warn'"
      data-transition-clash
      :title="
        transitionClash.resolved
          ? t('mixtape.studio.transitionClashResolvedHint', {
              method: t(
                transitionClash.resolvedBy === 'stem'
                  ? 'mixtape.studio.transitionClashMethodStem'
                  : 'mixtape.studio.transitionClashMethodEq'
              ),
              out: transitionClash.outgoingLabel,
              in: transitionClash.incomingLabel
            })
          : t('mixtape.studio.transitionClashHint', {
              out: transitionClash.outgoingLabel,
              in: transitionClash.incomingLabel,
              sec: transitionClash.totalSec.toFixed(1)
            })
      "
      >{{
        transitionClash.resolved
          ? t('mixtape.studio.transitionClashResolved')
          : t('mixtape.studio.transitionClashBadge', {
              sec: transitionClash.totalSec.toFixed(1)
            })
      }}</BubbleBoxTrigger
    >
    <BubbleBoxTrigger
      v-if="transitionClash && !transitionClash.resolved"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="studio-resolve-clash"
      data-resolve-clash
      :disabled="resolveDisabled"
      :title="
        t(
          transitionClash.hasStems
            ? 'mixtape.studio.transitionClashResolveStemHint'
            : 'mixtape.studio.transitionClashResolveEqHint'
        )
      "
      @click="emit('resolveClash', transitionClash.hasStems ? 'vocalStem' : 'midCarve')"
    >
      {{
        t(
          transitionClash.hasStems
            ? 'mixtape.studio.transitionClashResolveStem'
            : 'mixtape.studio.transitionClashResolveEq'
        )
      }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      v-if="bassClash && !bassClash.resolved"
      tag="span"
      class="studio-inspector-pill is-warn studio-clash-badge"
      data-bass-clash-badge
      :title="t('mixtape.studio.transitionBassClashHint', { sec: bassClash.spanSec.toFixed(1) })"
      >{{
        t('mixtape.studio.transitionBassClashBadge', { sec: bassClash.spanSec.toFixed(1) })
      }}</BubbleBoxTrigger
    >
    <BubbleBoxTrigger
      v-if="bassClash && !bassClash.resolved"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="studio-resolve-clash"
      data-resolve-bass-clash
      :disabled="resolveDisabled"
      :title="
        t(
          bassClash.hasStems
            ? 'mixtape.studio.transitionBassClashResolveStemHint'
            : 'mixtape.studio.transitionBassClashResolveEqHint'
        )
      "
      @click="emit('resolveClash', 'bassSwap')"
    >
      {{ t('mixtape.studio.transitionBassClashResolve') }}
    </BubbleBoxTrigger>
  </div>
</template>

<style scoped>
.studio-inspector-meta {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}
.studio-inspector-pill {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text-weak);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.studio-inspector-pill.is-compatible {
  color: var(--studio-transition);
  border-color: color-mix(in srgb, var(--studio-transition) 45%, var(--border));
  background: color-mix(in srgb, var(--studio-transition) 10%, var(--bg-elev));
}
.studio-inspector-pill.is-warn,
.studio-inspector-pill.is-clash {
  color: var(--studio-amber);
  border-color: color-mix(in srgb, var(--studio-amber) 48%, var(--border));
  background: color-mix(in srgb, var(--studio-amber) 12%, var(--bg-elev));
}
.studio-inspector-pill.is-energy-lift {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
  background: color-mix(in srgb, var(--accent) 10%, var(--bg-elev));
}
.studio-inspector-pill.is-energy-cool {
  color: var(--studio-transition);
  border-color: color-mix(in srgb, var(--studio-transition) 42%, var(--border));
  background: color-mix(in srgb, var(--studio-transition) 8%, var(--bg-elev));
}
.studio-resolve-clash {
  color: var(--studio-amber);
  border-color: color-mix(in srgb, var(--studio-amber) 58%, var(--border));
  background: color-mix(in srgb, var(--studio-amber) 10%, var(--bg));
}
.studio-resolve-clash:hover:enabled {
  background: color-mix(in srgb, var(--studio-amber) 20%, var(--bg));
}
</style>
