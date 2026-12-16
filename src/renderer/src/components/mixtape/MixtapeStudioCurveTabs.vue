<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import { MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM } from '../../composables/mixtape/gainEnvelope'
import type { MixParamId } from '../../composables/mixtape/useMixtapeMixParamUi'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import type { MixtapeEnvelopeParamId } from '../../composables/mixtape/types'
import {
  studioStemParams,
  studioToneParams,
  type StudioTransitionCategory
} from '../../composables/mixtape/studioTransitionControls'

const props = defineProps<{
  center: number
  param: MixParamId
  category: StudioTransitionCategory
  row?: TransitionDirectoryRow | null
}>()
const emit = defineEmits<{
  select: [param: MixParamId]
  category: [category: StudioTransitionCategory]
}>()
const { t } = useI18n()
const rootRef = ref<HTMLElement>()

function hasParamEdit(paramId: MixtapeEnvelopeParamId) {
  const items = props.row?.items
  if (!items?.length) return false
  const field = MIXTAPE_ENVELOPE_TRACK_FIELD_BY_PARAM[paramId]
  return items.some(({ track }) => track[field]?.some((point) => Math.abs(point.gain - 1) > 0.001))
}
const hasStemEdit = computed(() => studioStemParams.some((stem) => hasParamEdit(stem)))
const hasFxEdit = computed(() => {
  const items = props.row?.items
  if (!items || items.length !== 2) return false
  const [out, into] = items
  return !!(
    out.track.studioTransitionFx?.[into.track.id]?.length ||
    out.track.studioKeyChanges?.[into.track.id]
  )
})
const tabItems = [
  { kind: 'category' as const, id: 'stems' as const },
  ...studioToneParams.map((option) => ({ kind: 'param' as const, id: option.id })),
  { kind: 'category' as const, id: 'effects' as const }
]
const activeTabIndex = computed(() => {
  if (props.category === 'stems') return 0
  if (props.category === 'effects') return tabItems.length - 1
  const toneIndex = studioToneParams.findIndex((option) => option.id === props.param)
  return toneIndex >= 0 ? toneIndex + 1 : 1
})
function activateTabByIndex(index: number, focus = false) {
  const safe = (index + tabItems.length) % tabItems.length
  const target = tabItems[safe]
  if (target.kind === 'category') emit('category', target.id)
  else emit('select', target.id)
  if (focus) {
    rootRef.value?.querySelectorAll<HTMLButtonElement>('button')[safe]?.focus({
      preventScroll: true
    })
  }
}
function handleTabsWheel(event: WheelEvent) {
  const dir = event.deltaY > 0 ? 1 : event.deltaY < 0 ? -1 : 0
  if (!dir) return
  activateTabByIndex(activeTabIndex.value + dir)
}
function handleTabsKeydown(event: KeyboardEvent) {
  if (event.ctrlKey || event.metaKey || event.altKey) return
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
    const dir =
      event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']' ? 1 : -1
    activateTabByIndex(activeTabIndex.value + dir, true)
    return
  }
  if (event.key === 'Home' || event.key === '0' || event.code === 'KeyS') {
    event.preventDefault()
    event.stopPropagation()
    activateTabByIndex(0, true)
  } else if (event.key === 'End' || event.key === '5' || event.code === 'KeyE') {
    event.preventDefault()
    event.stopPropagation()
    activateTabByIndex(tabItems.length - 1, true)
  } else if (event.code === 'KeyV') {
    const volIdx = tabItems.findIndex((item) => item.kind === 'param' && item.id === 'volume')
    if (volIdx >= 0) {
      event.preventDefault()
      event.stopPropagation()
      activateTabByIndex(volIdx, true)
    }
  } else if (event.code === 'KeyC') {
    const toneIndex = studioToneParams.findIndex((option) => option.id === props.param)
    event.preventDefault()
    event.stopPropagation()
    activateTabByIndex(toneIndex >= 0 ? toneIndex + 1 : 1, true)
  } else if (event.key >= '1' && event.key <= '4') {
    const idx = Number(event.key)
    if (tabItems[idx]) {
      event.preventDefault()
      event.stopPropagation()
      activateTabByIndex(idx, true)
    }
  }
}
</script>

<template>
  <div
    ref="rootRef"
    class="studio-curve-tabs"
    role="group"
    :aria-label="t('mixtape.audition.curves')"
    :style="{ '--curve-tabs-center': center + 'px' }"
    @mousedown.stop
    @wheel.prevent.stop="handleTabsWheel"
    @keydown="handleTabsKeydown"
  >
    <BubbleBoxTrigger
      tag="button"
      type="button"
      :class="{ 'has-edit': hasStemEdit }"
      :aria-pressed="category === 'stems'"
      :title="t('mixtape.studio.curveStems')"
      shortcut="S"
      @click="emit('category', 'stems')"
    >
      {{ t('mixtape.studio.curveStems') }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      v-for="(option, idx) in studioToneParams"
      :key="option.id"
      tag="button"
      type="button"
      :class="{ 'has-edit': hasParamEdit(option.id) }"
      :aria-pressed="category === 'curves' && param === option.id"
      :title="t(option.label)"
      :shortcut="String(idx + 1)"
      @click="emit('select', option.id)"
    >
      {{ t(option.label) }}
    </BubbleBoxTrigger>
    <BubbleBoxTrigger
      tag="button"
      type="button"
      :class="{ 'has-edit': hasFxEdit }"
      :aria-pressed="category === 'effects'"
      :title="t('mixtape.studio.curveEffects')"
      shortcut="E"
      @click="emit('category', 'effects')"
    >
      {{ t('mixtape.studio.curveEffects') }}
    </BubbleBoxTrigger>
  </div>
</template>

<style scoped>
.studio-curve-tabs {
  --curve-tabs-width: 300px;
  box-sizing: border-box;
  position: absolute;
  z-index: 9;
  inset-block-start: calc(var(--studio-row-inset) + 1px);
  left: clamp(
    calc(var(--curve-tabs-width) / 2 + 5px),
    var(--curve-tabs-center),
    calc(100% - var(--curve-tabs-width) / 2 - 5px)
  );
  width: var(--curve-tabs-width);
  transform: translateX(-50%);
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  padding: 1px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg-elev);
}
.studio-curve-tabs button {
  position: relative;
  min-width: 0;
  padding: 0 2px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 11px;
  line-height: 16px;
  cursor: pointer;
}
.studio-curve-tabs button.has-edit::after {
  content: '';
  position: absolute;
  top: 2px;
  right: 3px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--studio-amber);
}
.studio-curve-tabs button:hover {
  color: var(--text);
  background: var(--hover);
}
.studio-curve-tabs button[aria-pressed='true'] {
  color: var(--text);
  background: color-mix(in srgb, var(--studio-amber) 36%, var(--bg-elev));
}
</style>
