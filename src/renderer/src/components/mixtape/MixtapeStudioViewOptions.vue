<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue'
import { STUDIO_SAMPLE_LANE_LIMIT } from '@shared/mixtapeSampleClips'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import {
  studioCurveViews,
  type StudioCurveView
} from '../../composables/mixtape/studioTransitionControls'
import type { useStudioDisplay } from '../../composables/mixtape/useStudioDisplay'

const { display } = defineProps<{
  stemMode: boolean
  display: ReturnType<typeof useStudioDisplay>
}>()
const {
  stemView,
  showTrackFx,
  showTransitionFx,
  showGrid,
  collapseSamples,
  wheelZoom,
  showTrackTime,
  showInput
} = display
const { t } = useI18n()
const view = defineModel<StudioCurveView>('view', { required: true })
const markers = defineModel<boolean>('markers', { required: true })
const followTransition = defineModel<boolean>('followTransition', { required: true })
const keepZoom = defineModel<boolean>('keepZoom', { required: true })
const cues = defineModel<boolean>('cues', { required: true })
const phrases = defineModel<boolean>('phrases', { required: true })
const ruler = defineModel<boolean>('ruler', { required: true })
const panel = useTemplateRef<HTMLElement>('panel')
const hasCustomDisplay = computed(
  () =>
    view.value !== 'volume' ||
    stemView.value !== 1 ||
    !followTransition.value ||
    keepZoom.value ||
    !markers.value ||
    !cues.value ||
    !phrases.value ||
    !ruler.value ||
    !showGrid.value ||
    collapseSamples.value ||
    !showTrackFx.value ||
    !showTransitionFx.value ||
    showInput.value ||
    wheelZoom.value ||
    showTrackTime.value
)
function resetDisplayDefaults() {
  view.value = 'volume'
  stemView.value = 1
  followTransition.value = true
  keepZoom.value = false
  markers.value = true
  cues.value = true
  phrases.value = true
  ruler.value = true
  showGrid.value = true
  collapseSamples.value = false
  showTrackFx.value = true
  showTransitionFx.value = true
  showInput.value = false
  wheelZoom.value = false
  showTrackTime.value = false
}
const stemViewChoices = [1, 2, 4] as const
function wheelCurveView(event: WheelEvent) {
  if (!event.deltaY) return
  const index = studioCurveViews.indexOf(view.value)
  if (index < 0) return
  const next = studioCurveViews[index + (event.deltaY > 0 ? 1 : -1)]
  if (next) view.value = next
}
function wheelStemView(event: WheelEvent) {
  if (!event.deltaY) return
  const index = stemViewChoices.indexOf(stemView.value)
  if (index < 0) return
  const next = stemViewChoices[index + (event.deltaY > 0 ? 1 : -1)]
  if (next) stemView.value = next
}
function wheelSampleCount(event: WheelEvent) {
  if (!event.deltaY) return
  const min = Math.max(1, display.requiredSampleLanes.value)
  const current = Math.max(min, display.sampleLaneCount.value)
  const next = Math.max(
    min,
    Math.min(STUDIO_SAMPLE_LANE_LIMIT, current + (event.deltaY > 0 ? 1 : -1))
  )
  if (next !== current) display.setSampleCount(next)
}
function onPopoverToggle() {
  const el = panel.value
  if (!el?.matches(':popover-open')) return
  void nextTick(() => {
    el.querySelector<HTMLElement>('select:enabled,input:enabled,button:enabled')?.focus({
      preventScroll: true
    })
  })
}
function onPopoverKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    panel.value?.hidePopover()
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return
  const inSelect = document.activeElement instanceof HTMLSelectElement
  if (!event.shiftKey && !event.repeat && !inSelect) {
    if ((event.key === 'r' || event.key === 'R') && hasCustomDisplay.value) {
      event.preventDefault()
      resetDisplayDefaults()
      return
    }
    if (event.key >= '1' && event.key <= '3') {
      const picked = studioCurveViews[Number(event.key) - 1]
      if (picked) {
        event.preventDefault()
        view.value = picked
      }
      return
    }
    if (event.code === 'KeyG' || event.code === 'KeyB') {
      event.preventDefault()
      showGrid.value = !showGrid.value
      return
    }
    if (event.code === 'KeyM') {
      event.preventDefault()
      markers.value = !markers.value
      return
    }
    if (event.code === 'KeyC') {
      event.preventDefault()
      cues.value = !cues.value
      return
    }
    if (event.code === 'KeyP') {
      event.preventDefault()
      phrases.value = !phrases.value
      return
    }
  }
  const down = event.key === 'ArrowDown' || event.code === 'BracketRight' || event.key === ']'
  const up = event.key === 'ArrowUp' || event.code === 'BracketLeft' || event.key === '['
  if ((down || up || event.key === 'Home' || event.key === 'End') && !inSelect) {
    const el = panel.value
    if (!el) return
    const items = [
      ...el.querySelectorAll<HTMLElement>('select:enabled,input:enabled,button:enabled')
    ]
    if (!items.length) return
    event.preventDefault()
    const idx = items.indexOf(document.activeElement as HTMLElement)
    const nextIdx =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : idx < 0
            ? down
              ? 0
              : items.length - 1
            : (idx + (down ? 1 : -1) + items.length) % items.length
    items[nextIdx]?.focus({ preventScroll: true })
  }
}
</script>
<template>
  <BubbleBoxTrigger
    tag="button"
    type="button"
    class="display-menu"
    :class="{ 'has-custom': hasCustomDisplay }"
    popovertarget="studio-display-options"
    aria-haspopup="dialog"
    :aria-label="t('mixtape.studio.workspace.display')"
    :title="t('mixtape.studio.workspace.display')"
    @wheel.prevent="wheelCurveView"
  >
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M1 8s2.6-4.5 7-4.5S15 8 15 8s-2.6 4.5-7 4.5S1 8 1 8Z" />
      <circle cx="8" cy="8" r="2" />
    </svg>
  </BubbleBoxTrigger>
  <section
    id="studio-display-options"
    ref="panel"
    popover="auto"
    role="dialog"
    :aria-label="t('mixtape.studio.workspace.display')"
    @toggle="onPopoverToggle"
    @keydown.stop="onPopoverKeydown"
  >
    <strong>{{ t('mixtape.studio.workspace.display') }}</strong>
    <label class="curve-choice"
      >{{ t('mixtape.studio.curveView.label') }}
      <select v-model="view" @wheel.prevent="wheelCurveView">
        <option v-for="mode in studioCurveViews" :key="mode" :value="mode">
          {{ t('mixtape.studio.curveView.' + mode) }}
        </option>
      </select>
    </label>
    <label v-if="stemMode" class="curve-choice">
      {{ t('mixtape.studio.stemViewLabel') }}
      <select v-model="stemView" data-stem-view @wheel.prevent="wheelStemView">
        <option :value="1">{{ t('mixtape.studio.stemViewMerged') }}</option>
        <option :value="2">{{ t('mixtape.studio.stemViewPair') }}</option>
        <option :value="4">{{ t('mixtape.studio.stemViewFour') }}</option>
      </select>
    </label>
    <label
      ><input v-model="followTransition" type="checkbox" />{{
        t('mixtape.studio.followTransition')
      }}</label
    >
    <label><input v-model="keepZoom" type="checkbox" />{{ t('mixtape.studio.keepZoom') }}</label>
    <label><input v-model="markers" type="checkbox" />{{ t('mixtape.studio.markers') }}</label>
    <label><input v-model="cues" type="checkbox" />{{ t('mixtape.studio.cueMarkers') }}</label>
    <label
      ><input v-model="phrases" type="checkbox" />{{ t('mixtape.studio.workspace.phrases') }}</label
    >
    <label
      ><input v-model="ruler" type="checkbox" />{{ t('mixtape.studio.workspace.ruler') }}</label
    >
    <label
      ><input v-model="showGrid" type="checkbox" />{{ t('mixtape.studio.beatLines')
      }}<kbd>B</kbd></label
    >
    <label class="curve-choice">
      {{ t('mixtape.studio.sampleCount') }}
      <select
        class="sample-row-count"
        :value="Math.max(display.requiredSampleLanes.value, display.sampleLaneCount.value)"
        @change="display.setSampleCount(Number(($event.target as HTMLSelectElement).value))"
        @wheel.prevent="wheelSampleCount"
      >
        <option
          v-for="n in STUDIO_SAMPLE_LANE_LIMIT"
          :key="n"
          :value="n"
          :disabled="n < display.requiredSampleLanes.value"
        >
          {{ n }}
        </option>
      </select>
    </label>
    <label
      ><input v-model="collapseSamples" type="checkbox" />{{
        t('mixtape.studio.collapseSamples')
      }}</label
    >
    <label
      ><input v-model="showTrackFx" type="checkbox" />{{ t('mixtape.studio.showTrackFx') }}</label
    >
    <label
      ><input v-model="showTransitionFx" type="checkbox" />{{
        t('mixtape.studio.showTransitionFx')
      }}</label
    >
    <label><input v-model="showInput" type="checkbox" />{{ t('mixtape.studio.inputLane') }}</label>
    <label><input v-model="wheelZoom" type="checkbox" />{{ t('mixtape.studio.wheelZoom') }}</label>
    <label
      ><input v-model="showTrackTime" type="checkbox" :disabled="!ruler" />{{
        t('mixtape.studio.trackTime')
      }}</label
    >
    <button
      type="button"
      class="display-reset-btn"
      data-display-reset
      :disabled="!hasCustomDisplay"
      @click="resetDisplayDefaults"
    >
      {{ t('mixtape.studio.resetDisplay') }}
    </button>
  </section>
</template>
<style scoped>
.display-menu {
  position: relative;
  display: grid;
  place-items: center;
  width: 25px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text-secondary);
  cursor: pointer;
  anchor-name: --studio-display;
}
.display-menu.has-custom::after {
  content: '';
  position: absolute;
  top: 2px;
  right: 2px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--studio-amber);
}
.display-menu:hover,
.display-menu:has(+ :popover-open) {
  background: var(--hover);
  color: var(--text);
}
svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
}
#studio-display-options {
  position: fixed;
  inset: auto;
  position-anchor: --studio-display;
  position-area: bottom span-left;
  justify-self: end;
  position-try-fallbacks: flip-inline;
  margin: 4px 0;
  padding: 9px 10px;
  min-width: 168px;
  max-height: calc(100vh - 100px);
  overflow: auto;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  box-shadow: 0 6px 18px var(--mixtape-menu-shadow);
  font: inherit;
  font-size: 12px;
}
strong {
  display: block;
  margin-bottom: 6px;
}
label {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 26px;
  cursor: pointer;
}
.curve-choice {
  justify-content: space-between;
  padding-bottom: 5px;
  margin-bottom: 3px;
  border-bottom: 1px solid var(--border);
}
select {
  color: var(--text);
  background: var(--bg);
  font: inherit;
  border: 1px solid var(--border);
  border-radius: 3px;
  padding: 2px 4px;
}
kbd {
  margin-inline-start: auto;
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
}
input {
  accent-color: var(--accent);
  margin: 0;
}
.display-reset-btn {
  display: block;
  width: 100%;
  margin-top: 8px;
  padding: 4px 8px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.display-reset-btn:enabled:hover {
  color: var(--text);
  background: var(--hover);
  border-color: var(--accent);
}
.display-reset-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
