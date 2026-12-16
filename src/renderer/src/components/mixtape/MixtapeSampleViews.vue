<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import type { SampleView } from '../../composables/mixtape/studioSampleViews'
const props = defineProps<{ id: string; views: Map<string, SampleView> }>()
const { t } = useI18n()
const rootRef = ref<HTMLElement>()
const options = [
  { id: 'full', label: 'sampleWaveFull', path: 'M2 8h2m1-3v6m3-9v12m3-9v6m1-3h2' },
  { id: 'pair', label: 'sampleWavePair', path: 'M2 5h3l1-2 2 4 2-2h4M2 11h2l2-2 2 4 2-2h4' },
  { id: 'stems', label: 'sampleWaveStems', path: 'M2 3h12M2 6h12M2 9h12M2 12h12' }
] as const
function change(view: SampleView) {
  if (view === 'full') props.views.delete(props.id)
  else props.views.set(props.id, view)
}
function onViewWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const current = props.views.get(props.id) ?? 'full'
  const idx = options.findIndex((opt) => opt.id === current)
  if (idx < 0) return
  const next = options[Math.max(0, Math.min(options.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next.id !== current) change(next.id)
}
function activateByIndex(idx: number) {
  const safe = (idx + options.length) % options.length
  const target = options[safe]
  if (!target) return
  change(target.id)
  rootRef.value
    ?.querySelector<HTMLButtonElement>(`[data-view="${target.id}"]`)
    ?.focus({ preventScroll: true })
}
function onViewsKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
  if (event.key >= '1' && event.key <= '3') {
    event.preventDefault()
    event.stopPropagation()
    activateByIndex(Number(event.key) - 1)
    return
  }
  if (
    event.key === 'Home' ||
    (!event.shiftKey && !event.repeat && (event.key === '0' || event.code === 'KeyR'))
  ) {
    event.preventDefault()
    event.stopPropagation()
    activateByIndex(0)
    return
  }
  if (event.key === 'End') {
    event.preventDefault()
    event.stopPropagation()
    activateByIndex(options.length - 1)
    return
  }
  if (
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight' ||
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    event.stopPropagation()
    const current = props.views.get(props.id) ?? 'full'
    const idx = Math.max(
      0,
      options.findIndex((opt) => opt.id === current)
    )
    const dir =
      event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    activateByIndex(idx + dir)
  }
}
</script>
<template>
  <div
    ref="rootRef"
    class="sample-views"
    @pointerdown.stop
    @mousedown.stop
    @wheel.prevent.stop="onViewWheel"
    @keydown="onViewsKeydown"
  >
    <BubbleBoxTrigger
      v-for="option of options"
      :key="option.id"
      tag="button"
      type="button"
      :title="t('mixtape.studio.' + option.label)"
      :aria-label="t('mixtape.studio.' + option.label)"
      :data-view="option.id"
      :aria-pressed="(views.get(id) ?? 'full') === option.id"
      @click.stop="change(option.id)"
    >
      <svg viewBox="0 0 16 16" aria-hidden="true"><path :d="option.path" /></svg>
    </BubbleBoxTrigger>
  </div>
</template>
<style scoped>
.sample-views {
  display: inline-flex;
  align-items: center;
  gap: 1px;
}
.sample-views button {
  display: grid;
  place-items: center;
  width: 16px;
  height: 12px;
  padding: 0;
  color: var(--text-secondary);
  background: var(--bg-elev);
  border: none;
  border-radius: 2px;
  cursor: pointer;
}
.sample-views button[aria-pressed='true'],
.sample-views button:hover {
  color: var(--studio-transition);
  background: color-mix(in srgb, var(--studio-transition) 15%, var(--bg));
}
.sample-views button:focus-visible {
  outline: 1px solid var(--studio-transition);
}
svg {
  width: 13px;
  height: 12px;
  stroke: currentColor;
  stroke-width: 1.5;
  fill: none;
}
</style>
