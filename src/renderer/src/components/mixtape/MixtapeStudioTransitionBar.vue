<script setup lang="ts">
import { computed } from 'vue'
import MixtapeKeyCue from './MixtapeKeyCue.vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import rightClickMenu from '../rightClickMenu'
import type { IMenu } from 'src/types/globals'
import { TIMELINE_SIDE_PADDING_PX } from '../../composables/mixtape/constants'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import type { MixtapeTrack } from '../../composables/mixtape/types'
import type { StudioTransitionPreset } from '../../composables/mixtape/clubCraftTransitionPresets'
import { hasStudioStemAssets } from '../../composables/mixtape/mixtapeStudioStem'

const props = defineProps<{
  studio: Pick<
    ReturnType<typeof import('../../composables/mixtape/useMixtapeStudioUi').useMixtapeStudioUi>,
    | 'transitionEffects'
    | 'tempo'
    | 'slide'
    | 'studioTransition'
    | 'studioCategory'
    | 'stemPreparation'
    | 'dockCollapsed'
    | 'selectStudioTransition'
    | 'selectStudioCategory'
    | 'applyStudioPreset'
  >
  busy: boolean
  rows: TransitionDirectoryRow[]
  scale: number
  scrollLeft: number
  viewportWidth: number
  titleOf: (track: MixtapeTrack) => string
  sourceDurationOf: (track: MixtapeTrack) => number
  locked: (row: TransitionDirectoryRow) => boolean
}>()
const emit = defineEmits<{
  stems: [row: TransitionDirectoryRow]
  toggleLock: [row: TransitionDirectoryRow]
  select: [row: TransitionDirectoryRow]
  audition: [row: TransitionDirectoryRow]
}>()
const { t } = useI18n()
const {
  slide,
  studioTransition: active,
  studioCategory,
  stemPreparation,
  dockCollapsed
} = props.studio
const activeStems = computed(() =>
  studioCategory.value === 'stems' && !dockCollapsed.value ? active.value : null
)
function stemLabel(row: TransitionDirectoryRow, names: string) {
  const selected = activeStems.value === row
  const label = t(selected ? 'mixtape.studio.headerTone' : 'mixtape.studio.headerStems', { names })
  const state = selected && stemPreparation.value
  return state
    ? label + ' · ' + t('mixtape.studio.stems.' + state.stage, { percent: state.percent })
    : label
}
const visible = computed(() =>
  props.rows.flatMap((row, index) => {
    const left = TIMELINE_SIDE_PADDING_PX + row.start * props.scale - props.scrollLeft
    const end = TIMELINE_SIDE_PADDING_PX + row.end * props.scale - props.scrollLeft
    if (end <= 0 || left >= props.viewportWidth) return []
    const clampedLeft = Math.max(0, left)
    return [
      {
        row,
        index,
        keyChange:
          row.items.length === 2
            ? row.items[0].track.studioKeyChanges?.[row.items[1].track.id]
            : undefined,
        offset: left - clampedLeft,
        left: clampedLeft,
        width: Math.max(14, Math.min(props.viewportWidth, end) - clampedLeft),
        names: row.items.map(({ track }) => props.titleOf(track)).join(' → ')
      }
    ]
  })
)
async function openMenu(row: TransitionDirectoryRow, event: MouseEvent) {
  const isPair = row.items.length === 2
  const isLocked = props.locked(row)
  const menuArr: IMenu[][] = [
    [{ menuName: 'mixtape.studio.editTransition' }, { menuName: 'mixtape.audition.menu' }]
  ]
  if (isPair) {
    menuArr.push([
      { menuName: 'mixtape.studio.curveTone' },
      { menuName: 'mixtape.studio.curveStems' },
      { menuName: 'mixtape.studio.curveEffects' }
    ])
    if (!isLocked && !props.busy) {
      const hasStems = row.items.every(({ track }) => hasStudioStemAssets(track))
      const stemItems: IMenu[] = hasStems
        ? [{ menuName: 'mixtape.audition.stemBlend' }, { menuName: 'mixtape.audition.stemSwap' }]
        : []
      menuArr.push([
        { menuName: 'mixtape.audition.crossfade' },
        { menuName: 'mixtape.audition.bassSwap' },
        ...stemItems
      ])
    }
    if (!props.busy) {
      menuArr.push([{ menuName: isLocked ? 'mixtape.pairLocked' : 'mixtape.lockPairShort' }])
    }
  }
  const result = await rightClickMenu({
    menuArr,
    clickEvent: event,
    isValid: () => props.rows.includes(row)
  })
  if (result === 'cancel') return
  const action = result.menuName
  if (action === 'mixtape.studio.editTransition') {
    emit('select', row)
  } else if (action === 'mixtape.audition.menu') {
    emit('audition', row)
  } else if (action === 'mixtape.studio.curveTone') {
    props.studio.selectStudioTransition(row)
    props.studio.selectStudioCategory('curves')
  } else if (action === 'mixtape.studio.curveStems') {
    emit('stems', row)
  } else if (action === 'mixtape.studio.curveEffects') {
    props.studio.selectStudioTransition(row)
    props.studio.selectStudioCategory('effects')
  } else if (action === 'mixtape.pairLocked' || action === 'mixtape.lockPairShort') {
    emit('toggleLock', row)
  } else if (action.startsWith('mixtape.audition.')) {
    const preset = action.slice('mixtape.audition.'.length) as StudioTransitionPreset
    props.studio.selectStudioTransition(row)
    props.studio.applyStudioPreset(preset)
  }
}
</script>

<template>
  <div class="studio-transition-bar" :aria-label="t('mixtape.studio.transitions')">
    <span
      v-for="{ row, index, left, width, names, keyChange, offset } in visible"
      :key="row.start"
      class="studio-transition-anchor"
      :style="{ left: left + 'px', width: width + 'px' }"
    >
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="studio-transition-button"
        :class="{
          'is-compatible': row.compatible,
          'is-independent': studio.tempo.independent(row),
          'is-locked': locked(row),
          'is-compact': width < 40
        }"
        :title="
          (studio.tempo.independent(row) ? t('mixtape.studio.syncOff') + ' · ' : '') +
          (row.items.length === 2 && !locked(row)
            ? t('mixtape.studio.precision.slideHint', { names })
            : t('mixtape.studio.editTransitionNamed', { number: index + 1, names }))
        "
        :aria-label="t('mixtape.studio.editTransitionNamed', { number: index + 1, names })"
        :aria-pressed="active === row"
        @pointerdown="slide.begin(row, $event)"
        @keydown.shift.left.stop.prevent="slide.step(row, -1)"
        @keydown.shift.right.stop.prevent="slide.step(row, 1)"
        @click="!slide.consumeClick() && emit('select', row)"
        @dblclick="emit('audition', row)"
        @contextmenu.stop.prevent="openMenu(row, $event)"
      >
        <svg class="studio-transition-edit-icon" viewBox="0 0 16 16" aria-hidden="true">
          <template v-if="locked(row)">
            <rect x="3" y="7" width="10" height="7" rx="1" />
            <path d="M5 7V5a3 3 0 0 1 6 0v2" />
          </template>
          <path v-else-if="studio.tempo.independent(row)" d="M2 5h7L7 3M14 11H7l2 2M3 14 13 2" />
          <path v-else d="m3 11-.7 2.7L5 13l7.5-7.5-2-2L3 11zm6-6 2 2" />
        </svg>
        <span v-if="width >= 40" class="studio-transition-number">
          {{
            width >= 74 ? t('mixtape.studio.transitionNumber', { number: index + 1 }) : index + 1
          }}
        </span>
        <span v-if="width >= 150 && row.keys.every(Boolean)" class="studio-transition-keys">{{
          row.keys.join(' → ')
        }}</span>
        <span v-if="width >= 225" class="studio-transition-names">{{ names }}</span>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        v-if="row.items.length === 2 && width >= 108"
        tag="button"
        type="button"
        wrapper-tag="span"
        class="bar-stems"
        :class="{ 'is-preparing': activeStems === row && stemPreparation?.stage === 'preparing' }"
        :style="
          activeStems === row && stemPreparation?.stage === 'preparing'
            ? { '--stem-progress': stemPreparation.percent + '%' }
            : undefined
        "
        :disabled="busy"
        :aria-pressed="activeStems === row"
        :title="stemLabel(row, names)"
        :aria-label="stemLabel(row, names)"
        @click.stop="emit('stems', row)"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5v6M6 2v12M10 4v8M14 6v4" /></svg>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        v-if="row.items.length === 2 && width >= 80"
        tag="button"
        type="button"
        wrapper-tag="span"
        wrapper-class="bar-lock-wrap"
        class="bar-lock"
        :disabled="busy"
        :aria-pressed="locked(row)"
        :title="
          t(locked(row) ? 'mixtape.unlockPair' : 'mixtape.lockPair', {
            first: titleOf(row.items[0].track),
            second: titleOf(row.items[1].track)
          })
        "
        :aria-label="t(locked(row) ? 'mixtape.pairLocked' : 'mixtape.lockPairShort')"
        @click.stop="emit('toggleLock', row)"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="3" y="7" width="10" height="7" rx="1" />
          <path :d="locked(row) ? 'M5 7V5a3 3 0 0 1 6 0v2' : 'M5 7V5a3 3 0 0 1 5.7-1'" />
        </svg>
      </bubbleBoxTrigger>
      <MixtapeKeyCue
        v-if="keyChange"
        :change="keyChange"
        :row="row"
        :control="active === row ? studio.transitionEffects.value?.keyControl : undefined"
        :source-duration-of="sourceDurationOf"
        :scale="scale"
        :offset="offset"
        :width="width"
        :busy="busy || !!studio.transitionEffects.value?.busy"
      />
    </span>
  </div>
</template>

<style scoped>
.studio-transition-bar {
  position: relative;
  height: var(--studio-transition-height);
  flex: none;
  overflow: hidden;
  background: var(--bg-elev);
  box-shadow: inset 0 -1px var(--border);
}
.studio-transition-anchor {
  position: absolute;
  display: flex;
  inset-block: 2px 3px;
}
.bar-stems,
.bar-lock {
  flex: none;
  display: grid;
  place-items: center;
  width: 20px;
  margin-inline-start: 1px;
  padding: 0;
  background: var(--bg-elev);
  color: var(--text-secondary);
  border: 1px solid var(--border);
  border-radius: 2px;
  cursor: pointer;
}
.bar-stems[aria-pressed='true'],
.bar-stems:enabled:hover {
  color: var(--studio-amber);
  border-color: currentColor;
  background: color-mix(in srgb, currentColor 12%, var(--bg-elev));
}
.bar-stems.is-preparing {
  background: linear-gradient(
    to right,
    color-mix(in srgb, currentColor 35%, var(--bg-elev)) var(--stem-progress),
    var(--bg-elev) var(--stem-progress)
  );
}
.bar-stems:disabled,
.bar-lock:disabled {
  cursor: default;
  opacity: 0.55;
}
.bar-lock[aria-pressed='true'] {
  color: var(--studio-sample);
  border-color: currentColor;
}
.bar-stems:focus-visible,
.bar-lock:focus-visible {
  outline: 1px solid var(--text);
  outline-offset: -2px;
}
.bar-stems svg,
.bar-lock svg {
  width: 11px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
}
.studio-transition-keys {
  flex: none;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.studio-transition-button {
  min-width: 0;
  --transition-color: var(--studio-transition);
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  height: 100%;
  overflow: hidden;
  padding: 0 3px;
  color: var(--text);
  border: 1px solid var(--transition-color);
  border-radius: 3px;
  background: color-mix(in srgb, var(--transition-color) 35%, var(--bg-elev));
  font-size: 10px;
  cursor: pointer;
}
.studio-transition-button.is-compatible {
  border-inline-start: 3px solid var(--studio-sample);
}
.studio-transition-button.is-independent {
  --transition-color: var(--danger-text);
}
.studio-transition-button.is-locked {
  --transition-color: var(--studio-sample);
}
.studio-transition-button.is-compact {
  padding-inline: 1px;
}
.studio-transition-button:hover {
  background: color-mix(in srgb, var(--transition-color) 50%, var(--bg-elev));
}
.studio-transition-button:focus-visible {
  outline: 1px solid var(--text);
  outline-offset: -2px;
}
.studio-transition-button[aria-pressed='true'] {
  box-shadow: inset 0 0 0 1px var(--text);
}
.studio-transition-edit-icon {
  flex: none;
  width: 10px;
  height: 10px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.studio-transition-number {
  flex: none;
  font-weight: 600;
  white-space: nowrap;
}
.studio-transition-names {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
