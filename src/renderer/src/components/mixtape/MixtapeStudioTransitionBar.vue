<script setup lang="ts">
import { computed } from 'vue'
import MixtapeKeyCue from './MixtapeKeyCue.vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { openStudioTransitionContextMenu } from '../../composables/mixtape/useStudioTransitionContextMenu'
import { transitionMusicalClock } from '../../composables/mixtape/timelineBeatNavigation'
import { TIMELINE_SIDE_PADDING_PX } from '../../composables/mixtape/constants'
import {
  detectTransitionBassClash,
  detectTransitionClash
} from '../../composables/mixtape/studioTransitionClash'
import {
  canCopyStudioTransition,
  canPasteStudioTransition,
  copyStudioTransition,
  planPasteStudioTransition
} from '../../composables/mixtape/studioTransitionClipboard'
import type { TransitionDirectoryRow } from '../../composables/mixtape/transitionDirectory'
import type { MixtapeTrack } from '../../composables/mixtape/types'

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
    | 'applyStudioGenreBridge'
    | 'applySavedCurves'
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
  zoom: [row: TransitionDirectoryRow]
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
const activeEffects = computed(() =>
  studioCategory.value === 'effects' && !dockCollapsed.value ? active.value : null
)
function fxLabel(effects: string[], names: string) {
  const list = effects.map((effect) => t('mixtape.studio.transitionEffects.' + effect)).join(' / ')
  return t('mixtape.studio.headerEffects', { effects: list, names })
}
function openEffects(row: TransitionDirectoryRow) {
  props.studio.selectStudioTransition(row)
  props.studio.selectStudioCategory('effects')
}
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
    let bars = 0
    if (row.items.length === 2) {
      const clock = transitionMusicalClock(row.items[0], props.sourceDurationOf)
      const value = (clock.beatAt(row.end) - clock.beatAt(row.start)) / 4
      if (Number.isFinite(value) && value > 0) bars = Number(value.toFixed(1))
    }
    const width = Math.max(14, Math.min(props.viewportWidth, end) - clampedLeft)
    const fxList =
      row.items.length === 2
        ? (row.items[0].track.studioTransitionFx?.[row.items[1].track.id] ?? [])
        : []
    const trailingWidth =
      (width >= 96 ? 21 : 0) +
      (fxList.length > 0 && width >= 64 ? (fxList.length > 1 ? 30 : 23) : 0) +
      (row.items.length === 2 && width >= 108 ? 21 : 0) +
      (row.items.length === 2 && width >= 80 ? 21 : 0)
    const labelWidth = Math.max(0, width - trailingWidth)
    const durationOf = (track: MixtapeTrack) => {
      const matched = row.items.find((entry) => entry.track.id === track.id)
      if (matched && props.scale > 0 && matched.width > 0) return matched.width / props.scale
      return props.sourceDurationOf(track)
    }
    const vocalClash =
      row.items.length === 2 ? detectTransitionClash(row, props.sourceDurationOf, durationOf) : null
    const bassClash = row.items.length === 2 ? detectTransitionBassClash(row, durationOf) : null
    const hasClash =
      (vocalClash !== null && !vocalClash.resolved) || (bassClash !== null && !bassClash.resolved)
    let bpmSummary = ''
    let energySummary = ''
    if (row.items.length === 2) {
      const aBpm = Number(row.items[0].track.originalBpm ?? row.items[0].track.bpm)
      const bBpm = Number(row.items[1].track.originalBpm ?? row.items[1].track.bpm)
      if (Number.isFinite(aBpm) && aBpm > 0 && Number.isFinite(bBpm) && bBpm > 0) {
        const fmt = (v: number) =>
          Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1)
        bpmSummary =
          Math.abs(aBpm - bBpm) < 0.05 ? `${fmt(aBpm)} BPM` : `${fmt(aBpm)} → ${fmt(bBpm)} BPM`
      }
      const outEnergy = row.items[0].track.energyScore
      const inEnergy = row.items[1].track.energyScore
      if (
        typeof outEnergy === 'number' &&
        Number.isFinite(outEnergy) &&
        typeof inEnergy === 'number' &&
        Number.isFinite(inEnergy)
      ) {
        const outPct = Math.round(outEnergy * 100)
        const inPct = Math.round(inEnergy * 100)
        const diff = inPct - outPct
        const arrow = diff >= 8 ? '↑' : diff <= -8 ? '↓' : '→'
        energySummary = `${t('mixtape.studio.setJourneyEnergy')} ${outPct}% → ${inPct}% ${arrow}`
      }
    }
    return [
      {
        row,
        index,
        bars,
        hasClash,
        bpmSummary,
        energySummary,
        keyChange:
          row.items.length === 2
            ? row.items[0].track.studioKeyChanges?.[row.items[1].track.id]
            : undefined,
        fxList,
        offset: left - clampedLeft,
        left: clampedLeft,
        width,
        labelWidth,
        names: row.items.map(({ track }) => props.titleOf(track)).join(' → ')
      }
    ]
  })
)
function handleTransitionClick(row: TransitionDirectoryRow, event: MouseEvent) {
  if (slide.consumeClick()) return
  emit('select', row)
  if (event.altKey) emit('zoom', row)
}
function handleTransitionWheel(row: TransitionDirectoryRow, event: WheelEvent) {
  if (!event.altKey || props.busy || !event.deltaY) return
  event.preventDefault()
  event.stopPropagation()
  slide.step(row, event.deltaY < 0 ? 1 : -1)
}
function handleTransitionKeydown(row: TransitionDirectoryRow, event: KeyboardEvent) {
  if (event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      event.stopPropagation()
      slide.step(row, event.key === 'ArrowRight' ? 1 : -1)
    }
    return
  }
  const mod = event.ctrlKey || event.metaKey
  if (mod && !event.altKey && !event.shiftKey && !event.repeat) {
    if (event.code === 'KeyC' && canCopyStudioTransition(row, props.sourceDurationOf)) {
      event.preventDefault()
      event.stopPropagation()
      const names = row.items.map(({ track }) => props.titleOf(track)).join(' → ')
      copyStudioTransition(row, props.sourceDurationOf, names)
      return
    }
    if (
      event.code === 'KeyV' &&
      !props.busy &&
      !props.locked(row) &&
      canPasteStudioTransition(row, props.sourceDurationOf)
    ) {
      event.preventDefault()
      event.stopPropagation()
      const plan = planPasteStudioTransition(row, props.sourceDurationOf)
      if (plan && (plan.changes.length || plan.fx)) {
        props.studio.selectStudioTransition(row)
        props.studio.applySavedCurves(plan.changes, plan.fx)
      }
    }
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  const forwardNav =
    event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']'
  const backwardNav = event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '['
  if (forwardNav || backwardNav || event.key === 'Home' || event.key === 'End') {
    const bar = (event.currentTarget as HTMLElement | null)?.closest('.studio-transition-bar')
    if (!bar) return
    const buttons = [...bar.querySelectorAll<HTMLButtonElement>('.studio-transition-button')]
    const idx = buttons.indexOf(event.currentTarget as HTMLButtonElement)
    if (idx < 0) return
    const targetIdx =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : idx + (forwardNav ? 1 : -1)
    const nextBtn = buttons[targetIdx]
    const nextEntry = visible.value[targetIdx]
    if (!nextBtn || !nextEntry || targetIdx === idx) return
    event.preventDefault()
    event.stopPropagation()
    emit('select', nextEntry.row)
    nextBtn.focus({ preventScroll: true })
    return
  }
  if (event.key === ' ') {
    event.preventDefault()
    event.stopPropagation()
    if (!props.busy) emit('audition', row)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    event.stopPropagation()
    emit('select', row)
  } else if (event.key === 'z' || event.key === 'Z') {
    event.preventDefault()
    event.stopPropagation()
    emit('zoom', row)
  } else if (event.key === 'l' || event.key === 'L') {
    if (props.busy || row.items.length !== 2) return
    event.preventDefault()
    event.stopPropagation()
    emit('toggleLock', row)
  } else if (event.key === 'c' || event.key === 'C') {
    if (props.busy) return
    event.preventDefault()
    event.stopPropagation()
    props.studio.selectStudioTransition(row)
    props.studio.selectStudioCategory('curves')
  } else if (event.key === 's' || event.key === 'S') {
    if (props.busy || row.items.length !== 2) return
    event.preventDefault()
    event.stopPropagation()
    emit('stems', row)
  } else if (event.key === 'e' || event.key === 'E') {
    if (props.busy) return
    event.preventDefault()
    event.stopPropagation()
    openEffects(row)
  }
}
function openMenu(row: TransitionDirectoryRow, event: MouseEvent) {
  void openStudioTransitionContextMenu({
    row,
    event,
    locked: props.locked(row),
    busy: props.busy,
    isValid: () => props.rows.includes(row),
    onEdit: (target) => emit('select', target),
    onAudition: (target) => emit('audition', target),
    onZoom: (target) => emit('zoom', target),
    onCurves: (target) => {
      props.studio.selectStudioTransition(target)
      props.studio.selectStudioCategory('curves')
    },
    onStems: (target) => emit('stems', target),
    onEffects: (target) => {
      props.studio.selectStudioTransition(target)
      props.studio.selectStudioCategory('effects')
    },
    onPreset: (target, preset) => {
      props.studio.selectStudioTransition(target)
      void props.studio.applyStudioPreset(preset)
    },
    onGenreBridge: (target, spinback) => {
      props.studio.selectStudioTransition(target)
      void props.studio.applyStudioGenreBridge(spinback)
    },
    onCopy: canCopyStudioTransition(row, props.sourceDurationOf)
      ? (target) => {
          const names = target.items.map(({ track }) => props.titleOf(track)).join(' → ')
          copyStudioTransition(target, props.sourceDurationOf, names)
        }
      : undefined,
    canPaste: canPasteStudioTransition(row, props.sourceDurationOf),
    onPaste: (target) => {
      const plan = planPasteStudioTransition(target, props.sourceDurationOf)
      if (!plan || (!plan.changes.length && !plan.fx)) return
      props.studio.selectStudioTransition(target)
      props.studio.applySavedCurves(plan.changes, plan.fx)
    },
    onToggleLock: (target) => emit('toggleLock', target)
  })
}
</script>

<template>
  <div class="studio-transition-bar" :aria-label="t('mixtape.studio.transitions')">
    <span
      v-for="{
        row,
        index,
        bars,
        hasClash,
        bpmSummary,
        energySummary,
        left,
        width,
        labelWidth,
        names,
        keyChange,
        fxList,
        offset
      } in visible"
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
          'is-compact': labelWidth < 34
        }"
        :title="
          [
            hasClash ? t('mixtape.studio.transitionBarClashHint') : '',
            bars > 0 ? t('mixtape.transitionSize.bars', { n: bars }) : '',
            bpmSummary,
            energySummary,
            studio.tempo.independent(row) ? t('mixtape.studio.syncOff') : '',
            row.items.length === 2 && !locked(row)
              ? t('mixtape.studio.precision.slideHint', { names })
              : t('mixtape.studio.editTransitionNamed', { number: index + 1, names })
          ]
            .filter(Boolean)
            .join(' · ')
        "
        :aria-label="t('mixtape.studio.editTransitionNamed', { number: index + 1, names })"
        :aria-pressed="active === row"
        @pointerdown="slide.begin(row, $event)"
        @wheel="handleTransitionWheel(row, $event)"
        @keydown="handleTransitionKeydown(row, $event)"
        @click="handleTransitionClick(row, $event)"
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
        <span v-if="hasClash" class="studio-transition-clash-dot" aria-hidden="true" />
        <span v-if="labelWidth >= 34" class="studio-transition-number">
          {{
            labelWidth >= 66
              ? t('mixtape.studio.transitionNumber', { number: index + 1 })
              : index + 1
          }}
        </span>
        <span v-if="bars > 0 && labelWidth >= 108" class="studio-transition-bars">
          {{ t('mixtape.transitionSize.bars', { n: bars }) }}
        </span>
        <span v-if="labelWidth >= 155 && row.keys.every(Boolean)" class="studio-transition-keys">{{
          row.keys.join(' → ')
        }}</span>
        <span v-if="labelWidth >= 220" class="studio-transition-names">{{ names }}</span>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        v-if="width >= 96"
        tag="button"
        type="button"
        wrapper-tag="span"
        class="bar-play"
        data-transition-bar-play
        :disabled="busy"
        :title="t('mixtape.studio.auditionTransition')"
        :aria-label="t('mixtape.studio.auditionTransition')"
        @click.stop="emit('audition', row)"
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4.5 3.2 12.8 8l-8.3 4.8z" fill="currentColor" stroke="none" />
        </svg>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        v-if="fxList.length > 0 && width >= 64"
        tag="button"
        type="button"
        wrapper-tag="span"
        class="bar-fx"
        :disabled="busy"
        :aria-pressed="activeEffects === row"
        :title="fxLabel(fxList, names)"
        :aria-label="fxLabel(fxList, names)"
        @click.stop="openEffects(row)"
      >
        {{ fxList.length > 1 ? `FX·${fxList.length}` : 'FX' }}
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
.bar-play,
.bar-fx,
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
.bar-fx {
  width: auto;
  min-width: 22px;
  padding: 0 4px;
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--studio-transition);
  border-color: color-mix(in srgb, var(--studio-transition) 55%, var(--border));
  background: color-mix(in srgb, var(--studio-transition) 12%, var(--bg-elev));
}
.bar-fx[aria-pressed='true'],
.bar-fx:enabled:hover {
  color: var(--text);
  border-color: var(--studio-transition);
  background: color-mix(in srgb, var(--studio-transition) 28%, var(--bg-elev));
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
.bar-play:enabled:hover {
  color: var(--accent);
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
}
.bar-play:disabled,
.bar-fx:disabled,
.bar-stems:disabled,
.bar-lock:disabled {
  cursor: default;
  opacity: 0.55;
}
.bar-lock[aria-pressed='true'] {
  color: var(--studio-sample);
  border-color: currentColor;
}
.bar-play:focus-visible,
.bar-fx:focus-visible,
.bar-stems:focus-visible,
.bar-lock:focus-visible {
  outline: 1px solid var(--text);
  outline-offset: -2px;
}
.bar-play svg,
.bar-stems svg,
.bar-lock svg {
  width: 11px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
}
.studio-transition-bars,
.studio-transition-keys {
  flex: none;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.studio-transition-bars {
  opacity: 0.85;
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
.studio-transition-clash-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--studio-amber);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--bg) 70%, transparent);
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
