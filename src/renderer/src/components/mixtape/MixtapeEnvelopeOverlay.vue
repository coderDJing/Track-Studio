<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import ContextMenuIcon from '../ContextMenuIcon.vue'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import MixtapeTrackEnvelopeCurve from './MixtapeTrackEnvelopeCurve.vue'
import type { MixtapeGainEnvelopeEditor } from '@renderer/composables/mixtape/useGainEnvelopeEditor'
import type { EnvelopeSegmentShape } from '@renderer/composables/mixtape/gainEnvelopeEditing'
import type { TimelineTrackLayout } from '@renderer/composables/mixtape/types'

const props = defineProps<{
  editor: MixtapeGainEnvelopeEditor
  item: TimelineTrackLayout
  curve: boolean
  segmentMode: boolean
}>()
const { t } = useI18n()
const dots = computed(() => props.editor.resolveActiveEnvelopePointDots(props.item))
const bends = computed(() => props.editor.resolveEnvelopeBendHandles(props.item))
const ghost = computed(() => props.editor.resolveActiveGhostPointDot(props.item))
const range = computed(() => props.editor.resolveEnvelopeRangeStyle(props.item))
const guide = computed(() =>
  props.editor.snapGuide.value?.trackId === props.item.track.id
    ? props.editor.snapGuide.value
    : null
)
const menu = computed(() =>
  props.editor.envelopeContextMenu.value?.trackId === props.item.track.id
    ? props.editor.envelopeContextMenu.value
    : null
)
const dbLabel = (db: number) => `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`
const setMenuPointDb = (db: number) => {
  props.editor.setSelectedEnvelopeDb(db)
}
const segmentShapeOptions: ReadonlyArray<{
  shape: EnvelopeSegmentShape
  labelKey: string
  path: string
}> = [
  { shape: 'linear', labelKey: 'mixtape.envelopeShapeLinear', path: 'M2 10 L14 2' },
  { shape: 'easeIn', labelKey: 'mixtape.envelopeShapeEaseIn', path: 'M2 10 Q11 10 14 2' },
  { shape: 'easeOut', labelKey: 'mixtape.envelopeShapeEaseOut', path: 'M2 10 Q5 2 14 2' },
  { shape: 'sCurve', labelKey: 'mixtape.envelopeShapeSCurve', path: 'M2 10 C8 10 8 2 14 2' },
  { shape: 'sharp', labelKey: 'mixtape.envelopeShapeSharp', path: 'M2 10 L12 10 L14 2' }
]
const menuEl = ref<HTMLElement | null>(null)
let focusRestoreEl: HTMLElement | null = null
watch(menu, (next) => {
  if (next) {
    focusRestoreEl = document.activeElement instanceof HTMLElement ? document.activeElement : null
    void nextTick(() => menuEl.value?.focus({ preventScroll: true }))
  }
})
onBeforeUnmount(() => {
  focusRestoreEl = null
})
const dismissMenu = () => {
  props.editor.closeEnvelopeContextMenu()
  focusRestoreEl?.focus({ preventScroll: true })
  focusRestoreEl = null
}
const handlePointDoubleClick = (point: (typeof dots.value)[number]) => {
  if (!point.isBoundary) {
    props.editor.deleteSelectedEnvelopePoint()
    return
  }
  if (Math.abs(point.gainDb) > 0.05) {
    props.editor.setSelectedEnvelopeDb(0)
  }
}
const handlePointWheel = (point: (typeof dots.value)[number], event: WheelEvent) => {
  if (!event.deltaY) return
  const step = (event.deltaY < 0 ? 1 : -1) * (event.shiftKey ? 0.1 : 0.5)
  props.editor.stepEnvelopePointWheel(props.item, point.index, step)
}
const handlePointKeydown = (point: (typeof dots.value)[number], event: KeyboardEvent) => {
  if (event.ctrlKey || event.metaKey) return
  if (event.altKey && !event.shiftKey && (event.key === 'Home' || event.key === 'End')) {
    const stage = (event.currentTarget as HTMLElement | null)?.closest(
      '.lane-track__envelope-points'
    )
    const buttons = stage?.querySelectorAll<HTMLButtonElement>('.lane-track__envelope-point')
    if (!buttons?.length) return
    const targetIdx = event.key === 'Home' ? 0 : buttons.length - 1
    const targetBtn = buttons[targetIdx]
    if (!targetBtn) return
    event.preventDefault()
    event.stopPropagation()
    props.editor.selectEnvelopePoint(props.item, targetIdx)
    targetBtn.focus({ preventScroll: true })
    return
  }
  if (event.altKey) return
  if (
    event.key === '[' ||
    event.key === ']' ||
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight'
  ) {
    const forward = event.key === ']' || event.code === 'BracketRight'
    const nextIdx = point.index + (forward ? 1 : -1)
    const stage = (event.currentTarget as HTMLElement | null)?.closest(
      '.lane-track__envelope-points'
    )
    const buttons = stage?.querySelectorAll<HTMLButtonElement>('.lane-track__envelope-point')
    const targetBtn = buttons?.[nextIdx]
    if (!targetBtn) return
    event.preventDefault()
    event.stopPropagation()
    props.editor.selectEnvelopePoint(props.item, nextIdx)
    targetBtn.focus({ preventScroll: true })
    return
  }
  if (
    event.key === 'ArrowUp' ||
    event.key === 'ArrowDown' ||
    event.key === 'PageUp' ||
    event.key === 'PageDown'
  ) {
    event.preventDefault()
    event.stopPropagation()
    const isPage = event.key === 'PageUp' || event.key === 'PageDown'
    const dir = event.key === 'ArrowUp' || event.key === 'PageUp' ? 1 : -1
    const stepDb = dir * (isPage ? 3 : event.shiftKey ? 0.1 : 0.5)
    props.editor.stepEnvelopePointWheel(props.item, point.index, stepDb)
    return
  }
  if (event.key === '0' || event.key === 'Home' || event.key === 'r' || event.key === 'R') {
    event.preventDefault()
    event.stopPropagation()
    if (props.editor.selectEnvelopePoint(props.item, point.index)) {
      props.editor.setSelectedEnvelopeDb(0)
    }
    return
  }
  if (event.key === 'm' || event.key === 'M') {
    event.preventDefault()
    event.stopPropagation()
    if (
      props.editor.selectEnvelopePoint(props.item, point.index) &&
      props.editor.selectedEnvelopeValue.value
    ) {
      props.editor.setSelectedEnvelopeDb(props.editor.selectedEnvelopeValue.value.min)
    }
    return
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && !point.isBoundary) {
    event.preventDefault()
    event.stopPropagation()
    if (props.editor.selectEnvelopePoint(props.item, point.index)) {
      props.editor.deleteSelectedEnvelopePoint()
    }
  }
}
const handleMenuKeydown = (event: KeyboardEvent) => {
  const currentMenu = menu.value
  if (!currentMenu) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    dismissMenu()
    return
  }
  const isNext = event.key === 'ArrowDown' || event.code === 'BracketRight' || event.key === ']'
  const isPrev = event.key === 'ArrowUp' || event.code === 'BracketLeft' || event.key === '['
  if (isNext || isPrev || event.key === 'Home' || event.key === 'End') {
    const root = menuEl.value
    if (!root) return
    const items = [...root.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:enabled')]
    if (!items.length) return
    event.preventDefault()
    event.stopPropagation()
    const idx = items.indexOf(document.activeElement as HTMLButtonElement)
    const nextIdx =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : idx < 0
            ? isNext
              ? 0
              : items.length - 1
            : (idx + (isNext ? 1 : -1) + items.length) % items.length
    items[nextIdx]?.focus({ preventScroll: true })
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (currentMenu.kind === 'segment') {
    const digit = Number.parseInt(event.key, 10)
    if (digit >= 1 && digit <= segmentShapeOptions.length) {
      event.preventDefault()
      event.stopPropagation()
      props.editor.setEnvelopeSegmentShape(
        props.item,
        currentMenu.index,
        segmentShapeOptions[digit - 1].shape
      )
    }
    return
  }
  const sel = props.editor.selectedEnvelopeValue.value
  if (!sel) return
  if ((event.key === '0' || event.key === 'r' || event.key === 'R') && Math.abs(sel.db) > 0.05) {
    event.preventDefault()
    event.stopPropagation()
    setMenuPointDb(0)
  } else if ((event.key === 'm' || event.key === 'M') && sel.db > sel.min + 0.05) {
    event.preventDefault()
    event.stopPropagation()
    setMenuPointDb(sel.min)
  } else if ((event.key === 'Delete' || event.key === 'Backspace') && sel.removable) {
    event.preventDefault()
    event.stopPropagation()
    props.editor.deleteSelectedEnvelopePoint()
  }
}
</script>

<template>
  <div v-if="curve && !segmentMode" class="envelope-waveform-shade"></div>
  <MixtapeTrackEnvelopeCurve
    :visible="curve && !segmentMode"
    :polygon="editor.resolveActiveEnvelopePolygon(item)"
    :polyline="editor.resolveActiveEnvelopePolyline(item)"
    :hover-line="editor.resolveEnvelopeHoverLine(item)"
  />
  <div
    class="lane-track__envelope-points"
    :class="{ 'is-segment-mute-mode': segmentMode }"
    :style="{ cursor: segmentMode ? 'crosshair' : editor.resolveEnvelopeCursor(item) }"
    @pointerdown.stop.prevent="editor.handleEnvelopeStageMouseDown(item, $event)"
    @pointermove="editor.handleEnvelopeStageMouseMove(item, $event)"
    @pointerleave="editor.handleEnvelopeStageMouseLeave()"
    @dblclick.stop.prevent="editor.handleEnvelopeStageDoubleClick(item, $event)"
    @contextmenu="editor.handleEnvelopeStageContextMenu(item, $event)"
    @mousedown.stop
  >
    <template v-if="curve && !segmentMode">
      <div v-if="range" class="envelope-range" :style="range"></div>
      <div v-if="guide" class="envelope-snap-guide" :style="{ left: `${guide.x}%` }"></div>
      <div
        v-if="ghost"
        class="lane-track__envelope-ghost-point"
        :style="{ left: `${ghost.x}%`, top: `${ghost.y}%` }"
      ></div>
      <bubbleBoxTrigger
        v-for="bend in bends"
        :key="bend.index"
        tag="button"
        type="button"
        class="envelope-bend-handle"
        :style="{ left: `${bend.x}%`, top: `${bend.y}%` }"
        :aria-label="t('mixtape.envelopeBendHandle')"
        :title="t('mixtape.envelopeBendHandle')"
        @pointerdown.stop.prevent="editor.handleEnvelopeBendMouseDown(item, bend.index, $event)"
        @mousedown.stop.prevent
        @dblclick.stop.prevent="editor.resetEnvelopeBend(item, bend.index)"
        @keydown.enter.stop.prevent="editor.resetEnvelopeBend(item, bend.index)"
        @keydown.space.stop.prevent="editor.resetEnvelopeBend(item, bend.index)"
        @contextmenu.stop.prevent="editor.handleEnvelopeBendContextMenu(item, bend.index, $event)"
      />
      <div
        v-for="point in dots"
        :key="point.index"
        class="lane-track__envelope-point-wrap"
        :style="{ left: `${point.x}%`, top: `${point.y}%` }"
      >
        <button
          class="lane-track__envelope-point"
          type="button"
          :class="{
            'is-active': point.isActive,
            'is-selected': point.isSelected,
            'is-hovered': point.isHovered,
            'is-boundary': point.isBoundary
          }"
          :aria-label="`${point.sec.toFixed(3)} s, ${dbLabel(point.gainDb)}`"
          :aria-pressed="point.isSelected"
          @pointerdown.stop.prevent="editor.handleEnvelopePointMouseDown(item, point.index, $event)"
          @mousedown.stop.prevent
          @dblclick.stop.prevent="handlePointDoubleClick(point)"
          @wheel.prevent.stop="handlePointWheel(point, $event)"
          @keydown="handlePointKeydown(point, $event)"
          @contextmenu.stop.prevent="
            editor.handleEnvelopePointContextMenu(item, point.index, $event)
          "
        ></button>
        <div
          v-if="point.isActive || point.isSelected || point.isHovered"
          class="lane-track__envelope-point-label"
          :class="{
            'is-above': point.y > 18,
            'is-below': point.y <= 18,
            'is-align-left': point.x < 8,
            'is-align-right': point.x > 92
          }"
        >
          {{ point.sec.toFixed(3) }} s · {{ dbLabel(point.gainDb) }}
        </div>
      </div>
      <div
        v-if="menu"
        ref="menuEl"
        class="envelope-point-menu"
        role="menu"
        tabindex="-1"
        :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
        @pointerdown.stop
        @mousedown.stop
        @dblclick.stop
        @keydown="handleMenuKeydown"
      >
        <template v-if="menu.kind === 'segment'">
          <button
            v-for="(option, optionIndex) in segmentShapeOptions"
            :key="option.shape"
            role="menuitem"
            type="button"
            class="envelope-shape-menuitem"
            @click.stop="editor.setEnvelopeSegmentShape(item, menu.index, option.shape)"
          >
            <svg class="envelope-shape-icon" viewBox="0 0 16 12" aria-hidden="true">
              <path
                :d="option.path"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
            {{ t(option.labelKey) }}
            <span>{{ optionIndex + 1 }}</span>
          </button>
        </template>
        <template v-else>
          <button
            role="menuitem"
            type="button"
            :disabled="
              !editor.selectedEnvelopeValue.value ||
              Math.abs(editor.selectedEnvelopeValue.value.db) <= 0.05
            "
            @click.stop="setMenuPointDb(0)"
          >
            {{ t('mixtape.envelopeResetPoint') }} <span>0 dB</span>
          </button>
          <button
            role="menuitem"
            type="button"
            :disabled="
              !editor.selectedEnvelopeValue.value ||
              editor.selectedEnvelopeValue.value.db <= editor.selectedEnvelopeValue.value.min + 0.05
            "
            @click.stop="
              editor.selectedEnvelopeValue.value &&
              setMenuPointDb(editor.selectedEnvelopeValue.value.min)
            "
          >
            {{ t('mixtape.envelopeMutePoint') }}
            <span>{{
              editor.selectedEnvelopeValue.value
                ? `${editor.selectedEnvelopeValue.value.min} dB`
                : '-∞'
            }}</span>
          </button>
          <button
            role="menuitem"
            type="button"
            :disabled="!editor.selectedEnvelopeValue.value?.removable"
            @click.stop="editor.deleteSelectedEnvelopePoint()"
          >
            <ContextMenuIcon action="mixtape.envelopeDelete" />
            {{ t('mixtape.envelopeDelete') }} <span>Delete</span>
          </button>
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped lang="scss">
.envelope-waveform-shade {
  position: absolute;
  inset: 0;
  background: color-mix(in srgb, var(--waveform-bg) 30%, transparent);
  pointer-events: none;
  z-index: 1;
}
.lane-track__envelope-points {
  position: absolute;
  left: calc(-1 * var(--lane-track-border-width));
  width: calc(100% + var(--lane-track-border-width) * 2);
  top: 4px;
  bottom: 4px;
  height: calc(100% - 8px);
  z-index: 3;
  touch-action: none;
  user-select: none;
}
.lane-track__envelope-point-wrap {
  position: absolute;
  width: 0;
  height: 0;
  z-index: 5;
}
.envelope-bend-handle {
  position: absolute;
  z-index: 4;
  width: 8px;
  height: 8px;
  padding: 0;
  transform: translate(-50%, -50%) rotate(45deg);
  border: 1px solid var(--mix-envelope-line-color);
  border-radius: 1px;
  background: var(--waveform-bg);
  cursor: ns-resize;
}
.envelope-bend-handle::before {
  position: absolute;
  inset: -5px;
  content: '';
}
.lane-track__envelope-point {
  position: absolute;
  width: 8px;
  height: 8px;
  padding: 0;
  appearance: none;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  border: 1px solid var(--mixtape-point-border);
  background: var(--mixtape-point-bg);
  pointer-events: auto;
  cursor: grab;
  overflow: visible;
  opacity: 0;
}
.lane-track__envelope-points:hover .lane-track__envelope-point {
  opacity: 1;
}
.lane-track__envelope-point::before {
  content: '';
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 24px;
  height: 24px;
  border-radius: 50%;
}
.lane-track__envelope-point.is-active {
  opacity: 1;
  cursor: grabbing;
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 30%, transparent);
}
.lane-track__envelope-point.is-boundary {
  background: var(--mixtape-point-boundary-bg);
}
.lane-track__envelope-ghost-point {
  position: absolute;
  width: 8px;
  height: 8px;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background: var(--mixtape-point-ghost-bg);
  border: 1px solid var(--mixtape-point-ghost-border);
  pointer-events: none;
}
.lane-track__envelope-point-label {
  position: absolute;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--mixtape-point-label-bg);
  color: var(--mixtape-point-label-text);
  white-space: nowrap;
  pointer-events: none;
  font-variant-numeric: tabular-nums;
}
.lane-track__envelope-point-label.is-above {
  bottom: 10px;
  transform: translateX(-50%);
}
.lane-track__envelope-point-label.is-below {
  top: 10px;
  transform: translateX(-50%);
}
.lane-track__envelope-point-label.is-align-left {
  left: 0;
  transform: none;
}
.lane-track__envelope-point-label.is-align-right {
  right: 0;
  transform: none;
}
.envelope-range {
  position: absolute;
  inset-block: 0;
  background: color-mix(in srgb, var(--accent) 14%, transparent);
  border-inline: 1px solid var(--accent);
  pointer-events: none;
}
.envelope-snap-guide {
  position: absolute;
  inset-block: 0;
  width: 0;
  border-left: 1px dashed var(--accent);
  pointer-events: none;
}
.lane-track__envelope-point.is-selected,
.lane-track__envelope-point.is-hovered,
.lane-track__envelope-point:focus-visible {
  opacity: 1;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 25%, transparent);
}
.lane-track__envelope-point:focus-visible {
  outline: 1px solid var(--accent);
}
.lane-track__envelope-point {
  transition: opacity 0.1s ease;
}
.lane-track__envelope-point-label {
  font-size: 11px;
  z-index: 6;
}
.envelope-point-menu {
  position: absolute;
  z-index: 10;
  background: var(--bg-elev);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 3px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.24);
  min-width: 124px;
}
.envelope-point-menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  white-space: nowrap;
  color: var(--text);
  background: transparent;
  border: 0;
  border-radius: 3px;
  padding: 4px 8px;
  font-size: 12px;
  cursor: pointer;
}
.envelope-point-menu button:hover {
  background: var(--hover);
}
.envelope-point-menu button:disabled {
  opacity: 0.4;
  cursor: default;
}
.envelope-point-menu span {
  margin-left: auto;
  color: var(--text-secondary);
}
.envelope-shape-icon {
  width: 16px;
  height: 12px;
  flex-shrink: 0;
  color: var(--accent);
}
</style>
