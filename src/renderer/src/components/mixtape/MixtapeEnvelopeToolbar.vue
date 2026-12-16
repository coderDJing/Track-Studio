<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMixtapeShortcutLabels } from '@renderer/composables/mixtape/useMixtapeShortcutLabels'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import type { MixtapeGainEnvelopeEditor } from '@renderer/composables/mixtape/useGainEnvelopeEditor'
import type { useStudioCurveNavigation } from '@renderer/composables/mixtape/useStudioCurveNavigation'
import type { useStudioClearCurves } from '@renderer/composables/mixtape/useStudioClearCurves'
import type { EnvelopeRangeShape } from '@renderer/composables/mixtape/gainEnvelopeEditing'
import type { EnvelopeTool } from '@renderer/composables/mixtape/gainEnvelopeInteraction'

const props = defineProps<{
  editor: MixtapeGainEnvelopeEditor
  disabled: boolean
  expanded: boolean
  curveActions?: ReturnType<typeof useStudioClearCurves> &
    ReturnType<typeof useStudioCurveNavigation>
}>()
const emit = defineEmits<{ (event: 'toggle-expanded'): void }>()
const { t } = useI18n()
const { undoShortcut, redoShortcut, formatChord } = useMixtapeShortcutLabels()
const toolHint = (tool: EnvelopeTool) =>
  t(`mixtape.envelopeToolHint_${tool}`, { modifier: formatChord('Mod') })
const tools: EnvelopeTool[] = ['edit', 'line', 'range', 'curve']
const rangeShapes: EnvelopeRangeShape[] = ['fadeIn', 'fadeOut', 'dip', 'boost', 'cut', 'flat']
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer)
})
const copyCurve = () => {
  props.editor.copyTrackEnvelopeCurve()
  copied.value = true
  if (copiedTimer) clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => {
    copied.value = false
  }, 1200)
}
const stepGain = (delta: number) => {
  const current = props.editor.selectedEnvelopeValue.value
  if (!current || props.disabled || props.editor.isEnvelopeGestureActive.value) return
  const next = Math.min(current.max, Math.max(current.min, Number((current.db + delta).toFixed(1))))
  props.editor.setSelectedEnvelopeDb(next)
}
const handleGainKeydown = (event: KeyboardEvent) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    stepGain(event.shiftKey ? 0.1 : 1)
  } else if (event.key === 'ArrowDown') {
    event.preventDefault()
    stepGain(event.shiftKey ? -0.1 : -1)
  } else if (event.key === 'PageUp') {
    event.preventDefault()
    stepGain(3)
  } else if (event.key === 'PageDown') {
    event.preventDefault()
    stepGain(-3)
  } else if (event.key === 'Home') {
    event.preventDefault()
    props.editor.setSelectedEnvelopeDb(0)
  }
}
const setGain = (event: Event) => {
  const input = event.target as HTMLInputElement
  props.editor.setSelectedEnvelopeDb(input.valueAsNumber)
  input.value = props.editor.selectedEnvelopeValue.value?.db.toFixed(1) ?? ''
}
const wheelGain = (event: WheelEvent) => {
  if (!event.deltaY) return
  const step = event.shiftKey ? 0.1 : 1
  stepGain(event.deltaY < 0 ? step : -step)
}
const resetGain = () => {
  if (props.disabled || props.editor.isEnvelopeGestureActive.value) return
  props.editor.setSelectedEnvelopeDb(0)
}
const onToolWheel = (event: WheelEvent) => {
  if (props.disabled) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = tools.indexOf(props.editor.envelopeTool.value)
  if (idx < 0) return
  const next = tools[Math.max(0, Math.min(tools.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next !== props.editor.envelopeTool.value) props.editor.setEnvelopeTool(next)
}
const onToolKeydown = (event: KeyboardEvent) => {
  if (props.disabled || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (/^[1-4]$/.test(event.key)) {
    const next = tools[Number(event.key) - 1]
    if (next && next !== props.editor.envelopeTool.value) {
      event.preventDefault()
      event.stopPropagation()
      props.editor.setEnvelopeTool(next)
    }
    return
  }
  if (!['ArrowLeft', 'ArrowRight', '[', ']', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  event.stopPropagation()
  const idx = Math.max(0, tools.indexOf(props.editor.envelopeTool.value))
  const forward = event.key === 'ArrowRight' || event.key === ']'
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? tools.length - 1
        : Math.max(0, Math.min(tools.length - 1, idx + (forward ? 1 : -1)))
  const next = tools[nextIdx]
  if (next && next !== props.editor.envelopeTool.value) props.editor.setEnvelopeTool(next)
}
const onQuickLevelsWheel = (event: WheelEvent) => {
  const current = props.editor.selectedEnvelopeValue.value
  if (!current || props.disabled || props.editor.isEnvelopeGestureActive.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const presets = [0, -3, -6, current.min]
  let nearestIdx = 0
  let bestDist = Infinity
  for (let i = 0; i < presets.length; i++) {
    const dist = Math.abs(presets[i] - current.db)
    if (dist < bestDist) {
      bestDist = dist
      nearestIdx = i
    }
  }
  const next = presets[Math.max(0, Math.min(presets.length - 1, nearestIdx + (delta > 0 ? 1 : -1)))]
  if (next !== undefined && Math.abs(next - current.db) > 0.05) {
    props.editor.setSelectedEnvelopeDb(next)
  }
}
const onPillRowKeydown = (event: KeyboardEvent) => {
  if (props.disabled || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
  if (!['ArrowLeft', 'ArrowRight', '[', ']', 'Home', 'End'].includes(event.key)) return
  const host = event.currentTarget as HTMLElement | null
  if (!host) return
  const buttons = [...host.querySelectorAll<HTMLButtonElement>('button:enabled')]
  if (buttons.length < 2) return
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (idx < 0) return
  event.preventDefault()
  event.stopPropagation()
  const forward = event.key === 'ArrowRight' || event.key === ']'
  const nextIdx =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : (idx + (forward ? 1 : -1) + buttons.length) % buttons.length
  buttons[nextIdx]?.focus({ preventScroll: true })
}
const onToolbarKeydown = (event: KeyboardEvent) => {
  if (
    props.disabled ||
    event.defaultPrevented ||
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  )
    return
  if (event.target instanceof HTMLInputElement) return
  if (event.code === 'KeyS') {
    event.preventDefault()
    event.stopPropagation()
    props.editor.toggleEnvelopeSnap()
  } else if (event.code === 'KeyZ' && !props.editor.isEnvelopeGestureActive.value) {
    event.preventDefault()
    event.stopPropagation()
    emit('toggle-expanded')
  } else if (event.code === 'KeyI' && props.curveActions && !props.curveActions.blocked.value) {
    event.preventDefault()
    event.stopPropagation()
    props.curveActions.toggleIsolation()
  } else if (event.code === 'KeyX' && props.curveActions && !props.curveActions.blocked.value) {
    event.preventDefault()
    event.stopPropagation()
    props.curveActions.next()
  }
}
</script>

<template>
  <div
    class="envelope-toolbar"
    :aria-label="t('mixtape.envelopeTools')"
    @keydown="onToolbarKeydown"
  >
    <div
      class="envelope-toolbar__tools"
      role="group"
      :aria-label="t('mixtape.envelopeTools')"
      @wheel.prevent="onToolWheel"
      @keydown="onToolKeydown"
    >
      <bubbleBoxTrigger
        v-for="tool in tools"
        :key="tool"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="button envelope-toolbar__button"
        :class="{ 'is-active': editor.envelopeTool.value === tool }"
        :aria-pressed="editor.envelopeTool.value === tool"
        :disabled="disabled"
        :title="toolHint(tool)"
        @click="editor.setEnvelopeTool(tool)"
        >{{ t(`mixtape.envelopeTool_${tool}`) }}</bubbleBoxTrigger
      >
    </div>
    <bubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button envelope-toolbar__button"
      :class="{ 'is-active': editor.envelopeSnapEnabled.value }"
      :aria-pressed="editor.envelopeSnapEnabled.value"
      :disabled="disabled"
      :title="t('mixtape.envelopeSnapHint')"
      @click="editor.toggleEnvelopeSnap()"
      >{{ t('mixtape.envelopeSnap') }}</bubbleBoxTrigger
    >
    <bubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button envelope-toolbar__button"
      :disabled="disabled || !editor.canUndoMixParam.value"
      :title="t('mixtape.undoActionHint', { shortcut: undoShortcut })"
      @click="editor.undoLastMixParamChange()"
      >{{ t('mixtape.envelopeUndo') }}</bubbleBoxTrigger
    >
    <bubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button envelope-toolbar__button"
      :disabled="disabled || !editor.canRedoMixParam.value"
      :title="t('mixtape.redoActionHint', { shortcut: redoShortcut })"
      @click="editor.redoLastMixParamChange()"
      >{{ t('mixtape.envelopeRedo') }}</bubbleBoxTrigger
    >
    <bubbleBoxTrigger
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button envelope-toolbar__button"
      :aria-pressed="expanded"
      :class="{ 'is-active': expanded }"
      :disabled="disabled || editor.isEnvelopeGestureActive.value"
      :title="t('mixtape.envelopeExpandHint') + '  Z'"
      @click="emit('toggle-expanded')"
      >{{ t(expanded ? 'mixtape.envelopeCollapse' : 'mixtape.envelopeExpand') }}</bubbleBoxTrigger
    >
    <template v-if="curveActions">
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="button envelope-toolbar__button curve-solo"
        :class="{ 'is-active': curveActions.isolateCurve.value }"
        :aria-pressed="curveActions.isolateCurve.value"
        :disabled="disabled || curveActions.blocked.value"
        :title="t('mixtape.studio.isolateCurveHint')"
        @click="curveActions.toggleIsolation()"
        >{{ t('mixtape.studio.isolateCurve') }}</bubbleBoxTrigger
      >
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="button envelope-toolbar__button curve-next"
        :disabled="disabled || curveActions.blocked.value"
        :title="t('mixtape.studio.nextCurve') + '  X'"
        @click="curveActions.next()"
        >{{ t('mixtape.studio.nextCurveShort') }}</bubbleBoxTrigger
      >
    </template>
    <bubbleBoxTrigger
      v-for="action in curveActions?.actions.value"
      :key="action.label"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button envelope-toolbar__button"
      :data-curve-action="action.label"
      :disabled="disabled || action.disabled"
      :title="action.hint + '  ' + formatChord(action.chord)"
      @click="curveActions?.clear(action.partial)"
      >{{ t('mixtape.studio.' + action.label) }}</bubbleBoxTrigger
    >
    <div
      v-if="editor.envelopeRange.value"
      class="envelope-toolbar__range-shapes"
      @keydown="onPillRowKeydown"
    >
      <span class="envelope-toolbar__range-span">
        {{ (editor.envelopeRange.value.end - editor.envelopeRange.value.start).toFixed(1) }} s
      </span>
      <bubbleBoxTrigger
        v-for="shape in rangeShapes"
        :key="shape"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="button envelope-toolbar__button envelope-toolbar__level"
        :data-envelope-shape="shape"
        :disabled="disabled || editor.isEnvelopeGestureActive.value"
        :title="t('mixtape.envelopeRangeShapeHint_' + shape)"
        @click="editor.applyEnvelopeRangeShape(shape)"
        >{{ t('mixtape.envelopeRangeShape_' + shape) }}</bubbleBoxTrigger
      >
    </div>
    <label
      v-if="editor.selectedEnvelopeValue.value"
      class="envelope-toolbar__value"
      @wheel.prevent="wheelGain"
    >
      <span @dblclick.prevent="resetGain"
        >{{ editor.selectedEnvelopeValue.value.sec.toFixed(3) }} s</span
      >
      <input
        type="number"
        step="0.1"
        :disabled="disabled || editor.isEnvelopeGestureActive.value"
        :aria-label="t('mixtape.envelopeExactValue')"
        :min="editor.selectedEnvelopeValue.value.min"
        :max="editor.selectedEnvelopeValue.value.max"
        :value="editor.selectedEnvelopeValue.value.db.toFixed(1)"
        @change="setGain"
        @wheel.prevent="wheelGain"
        @dblclick.prevent="resetGain"
        @keydown.stop="handleGainKeydown"
      /><span>dB</span>
    </label>
    <div
      v-if="editor.selectedEnvelopeValue.value"
      class="envelope-toolbar__levels"
      @wheel.prevent="onQuickLevelsWheel"
      @keydown="onPillRowKeydown"
    >
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="button envelope-toolbar__button envelope-toolbar__level"
        :class="{ 'is-active': Math.abs(editor.selectedEnvelopeValue.value.db) < 0.15 }"
        data-envelope-snap-zero
        :disabled="disabled || editor.isEnvelopeGestureActive.value"
        :title="t('mixtape.envelopeQuickZeroHint')"
        @click="editor.setSelectedEnvelopeDb(0)"
        >0 dB</bubbleBoxTrigger
      >
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="button envelope-toolbar__button envelope-toolbar__level"
        :class="{ 'is-active': Math.abs(editor.selectedEnvelopeValue.value.db + 3) < 0.15 }"
        data-envelope-snap-trim
        :disabled="disabled || editor.isEnvelopeGestureActive.value"
        :title="t('mixtape.envelopeQuickTrimHint')"
        @click="editor.setSelectedEnvelopeDb(-3)"
        >-3 dB</bubbleBoxTrigger
      >
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="button envelope-toolbar__button envelope-toolbar__level"
        :class="{ 'is-active': Math.abs(editor.selectedEnvelopeValue.value.db + 6) < 0.15 }"
        data-envelope-snap-dip
        :disabled="disabled || editor.isEnvelopeGestureActive.value"
        :title="t('mixtape.envelopeQuickDipHint')"
        @click="editor.setSelectedEnvelopeDb(-6)"
        >-6 dB</bubbleBoxTrigger
      >
      <bubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="button envelope-toolbar__button envelope-toolbar__level"
        :class="{
          'is-active':
            editor.selectedEnvelopeValue.value.db <= editor.selectedEnvelopeValue.value.min + 0.15
        }"
        data-envelope-snap-cut
        :disabled="disabled || editor.isEnvelopeGestureActive.value"
        :title="t('mixtape.envelopeQuickCutHint')"
        @click="editor.setSelectedEnvelopeDb(editor.selectedEnvelopeValue.value.min)"
        >{{ t('mixtape.envelopeQuickCut') }}</bubbleBoxTrigger
      >
    </div>
    <bubbleBoxTrigger
      v-if="editor.selectedEnvelopeValue.value"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button envelope-toolbar__button"
      :disabled="disabled || !editor.selectedEnvelopeValue.value.removable"
      :title="t('mixtape.envelopeDeleteHint')"
      @click="editor.deleteSelectedEnvelopePoint()"
      >{{ t('mixtape.envelopeDelete') }}</bubbleBoxTrigger
    >
    <bubbleBoxTrigger
      v-if="editor.selectedEnvelopeValue.value"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button envelope-toolbar__button"
      data-envelope-copy
      :disabled="disabled || editor.isEnvelopeGestureActive.value"
      :title="t('mixtape.envelopeCopyHint')"
      @click="copyCurve"
      >{{ copied ? '✓' : t('mixtape.envelopeCopy') }}</bubbleBoxTrigger
    >
    <bubbleBoxTrigger
      v-if="editor.selectedEnvelopeValue.value && editor.hasCopiedCurve.value"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button envelope-toolbar__button is-active"
      data-envelope-paste
      :disabled="disabled || editor.isEnvelopeGestureActive.value"
      :title="t('mixtape.envelopePasteHint')"
      @click="editor.pasteTrackEnvelopeCurve()"
      >{{ t('mixtape.envelopePaste') }}</bubbleBoxTrigger
    >
    <bubbleBoxTrigger
      v-if="editor.selectedEnvelopeValue.value"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button envelope-toolbar__button"
      data-envelope-flip
      :disabled="disabled || editor.isEnvelopeGestureActive.value"
      :title="t('mixtape.envelopeFlipHint')"
      @click="editor.flipTrackEnvelopeCurve()"
      >{{ t('mixtape.envelopeFlip') }}</bubbleBoxTrigger
    >
    <bubbleBoxTrigger
      v-if="editor.selectedEnvelopeValue.value"
      tag="button"
      wrapper-tag="span"
      type="button"
      class="button envelope-toolbar__button"
      data-envelope-reset-lane
      :disabled="disabled || editor.isEnvelopeGestureActive.value"
      :title="t('mixtape.envelopeResetLaneHint')"
      @click="editor.resetTrackEnvelopeCurve()"
      >{{ t('mixtape.envelopeResetLane') }}</bubbleBoxTrigger
    >
    <bubbleBoxTrigger
      class="envelope-toolbar__hint"
      :title="toolHint(editor.envelopeTool.value)"
      only-when-overflow
      >{{ toolHint(editor.envelopeTool.value) }}</bubbleBoxTrigger
    >
  </div>
</template>

<style scoped lang="scss">
.envelope-toolbar {
  display: flex;
  align-items: center;
  flex: 1 1 auto;
  min-width: 0;
  gap: 6px;
  padding-block: 4px;
  overflow-x: auto;
  scrollbar-width: thin;
  color: var(--text);
  font-size: 12px;
}
.envelope-toolbar > :not(.envelope-toolbar__hint) {
  flex: none;
}
.envelope-toolbar__tools {
  display: flex;
  gap: 2px;
  padding-inline-end: 8px;
  border-inline-end: 1px solid var(--border);
}
:deep(.envelope-toolbar__button) {
  box-sizing: border-box;
  height: 26px;
  min-height: 26px;
  line-height: 18px;
  padding: 3px 8px;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 4px;
}
:deep(.envelope-toolbar__button:disabled) {
  opacity: 0.4;
  cursor: default;
}
:deep(.envelope-toolbar__button:disabled:hover) {
  color: var(--text);
  background: var(--bg-elev);
}
:deep(.envelope-toolbar__button.is-active) {
  background: color-mix(in srgb, var(--accent) 13%, var(--bg-elev));
  color: var(--text);
  border-color: color-mix(in srgb, var(--accent) 42%, var(--border));
}
.envelope-toolbar__value {
  display: flex;
  align-items: center;
  gap: 5px;
  font-variant-numeric: tabular-nums;
}
.envelope-toolbar__levels {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.envelope-toolbar__range-shapes {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding-inline: 6px;
  border-inline-start: 1px solid var(--border);
}
.envelope-toolbar__range-span {
  margin-inline-end: 4px;
  font-size: 11px;
  color: var(--text-weak);
  font-variant-numeric: tabular-nums;
}
:deep(.envelope-toolbar__level) {
  padding: 2px 6px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.envelope-toolbar__value input {
  width: 60px;
  padding: 3px 6px;
  background: var(--vscode-input-bg, var(--bg-elev));
  color: var(--text);
  font-family: var(--font-mono);
  border: 1px solid var(--vscode-input-border, var(--border));
  border-radius: 4px;
}
.envelope-toolbar__hint {
  color: var(--text-secondary);
  font-size: 11px;
  flex: 1 1 90px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
