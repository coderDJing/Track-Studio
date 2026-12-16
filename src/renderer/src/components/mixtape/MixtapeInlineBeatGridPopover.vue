<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { stepInlineBpmValue } from '../../composables/mixtape/inlineBeatGridOverlayState'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

export type InlineBeatPopoverInfo = {
  barNumber: number
  beatInBar: number
  bpm: number
}

const props = defineProps<{
  beatInfo: InlineBeatPopoverInfo
  popoverStyle: { left: string; top: string; width: string } | undefined
  busy: boolean
  canReset: boolean
}>()

const emit = defineEmits<{
  close: []
  setDownbeat: []
  nudgeWhole: [ms: number]
  nudgeFromHere: [ms: number]
  applyBpm: [targetBpm: number]
  resetGrid: []
  openFull: []
  stepBeat: [direction: -1 | 1]
}>()

const { t } = useI18n()
const rootRef = ref<HTMLElement>()
const bpmInput = ref('')

function syncBpmInput() {
  const bpm = props.beatInfo.bpm
  bpmInput.value = typeof bpm === 'number' && Number.isFinite(bpm) ? bpm.toFixed(2) : ''
}

watch(
  () => props.beatInfo.bpm,
  () => syncBpmInput(),
  { immediate: true }
)

function handleBpmWheel(event: WheelEvent) {
  if (props.busy) return
  const step = event.shiftKey ? 0.1 : 1
  bpmInput.value = stepInlineBpmValue(
    bpmInput.value,
    props.beatInfo.bpm ?? 120,
    event.deltaY < 0 ? step : -step
  )
}

function submitBpm(targetBpm?: number) {
  if (props.busy) return
  const numeric = targetBpm ?? Number(bpmInput.value)
  if (!Number.isFinite(numeric) || numeric <= 0) return
  emit('applyBpm', numeric)
}

function handleBpmInputKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter') {
    event.preventDefault()
    submitBpm()
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Home' && !event.shiftKey) {
    event.preventDefault()
    syncBpmInput()
  } else if (
    event.key === 'ArrowUp' ||
    event.key === 'ArrowDown' ||
    event.key === 'PageUp' ||
    event.key === 'PageDown'
  ) {
    event.preventDefault()
    const up = event.key === 'ArrowUp' || event.key === 'PageUp'
    const mag = event.key === 'PageUp' || event.key === 'PageDown' ? 5 : event.shiftKey ? 0.1 : 1
    bpmInput.value = stepInlineBpmValue(bpmInput.value, props.beatInfo.bpm ?? 120, up ? mag : -mag)
  }
}

function handlePopoverKeydown(event: KeyboardEvent) {
  if (props.busy) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input,textarea,select,[contenteditable=true]')) return
  if (event.ctrlKey || event.metaKey) return
  if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault()
    emit('nudgeFromHere', event.key === 'ArrowLeft' ? -15 : 15)
    return
  }
  if (
    event.altKey &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    event.preventDefault()
    emit('stepBeat', event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
    return
  }
  if (event.altKey) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    const step = event.shiftKey ? 2 : 10
    emit('nudgeWhole', event.key === 'ArrowLeft' ? -step : step)
    return
  }
  if (!event.repeat && event.code === 'KeyD' && props.beatInfo.beatInBar !== 1) {
    event.preventDefault()
    emit('setDownbeat')
    return
  }
  if (
    !event.repeat &&
    (event.code === 'BracketLeft' || event.key === '[') &&
    props.beatInfo.bpm / 2 >= 20
  ) {
    event.preventDefault()
    submitBpm(props.beatInfo.bpm / 2)
    return
  }
  if (
    !event.repeat &&
    (event.code === 'BracketRight' || event.key === ']') &&
    props.beatInfo.bpm * 2 <= 300
  ) {
    event.preventDefault()
    submitBpm(props.beatInfo.bpm * 2)
    return
  }
  if (!event.repeat && event.code === 'KeyR' && props.canReset) {
    event.preventDefault()
    emit('resetGrid')
    return
  }
  if (!event.repeat && event.code === 'KeyE') {
    event.preventDefault()
    emit('openFull')
  }
}

defineExpose({
  containsNode(node: Node): boolean {
    return !!rootRef.value?.contains(node)
  },
  focusRoot() {
    rootRef.value?.focus({ preventScroll: true })
  }
})
</script>

<template>
  <Teleport to="body">
    <section
      ref="rootRef"
      tabindex="-1"
      role="dialog"
      class="inline-beatgrid-popover"
      :style="popoverStyle"
      :aria-label="t('mixtape.studio.inlineGridTitle')"
      @pointerdown.stop
      @mousedown.stop
      @click.stop
      @keydown.stop="handlePopoverKeydown"
    >
      <header class="inline-beatgrid-popover__head">
        <div class="inline-beatgrid-popover__title">
          <strong>
            {{
              t('mixtape.studio.inlineGridBeatPos', {
                bar: beatInfo.barNumber,
                beat: beatInfo.beatInBar
              })
            }}
          </strong>
          <span class="inline-beatgrid-popover__bpm">
            {{ beatInfo.bpm.toFixed(2) }} BPM
            <em v-if="canReset" class="inline-beatgrid-popover__edited">*</em>
          </span>
        </div>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="inline-beatgrid-popover__close"
          :title="t('common.close')"
          shortcut="Esc"
          :aria-label="t('common.close')"
          @click="emit('close')"
        >
          ×
        </BubbleBoxTrigger>
      </header>

      <div class="inline-beatgrid-popover__row">
        <button
          type="button"
          class="inline-beatgrid-popover__btn is-primary"
          data-inline-grid-downbeat
          :disabled="busy || beatInfo.beatInBar === 1"
          @click="emit('setDownbeat')"
        >
          {{
            beatInfo.beatInBar === 1
              ? t('mixtape.studio.inlineGridAlreadyDownbeat')
              : `${t('mixtape.studio.inlineGridSetDownbeat')} (D)`
          }}
        </button>
      </div>

      <div class="inline-beatgrid-popover__group">
        <span class="inline-beatgrid-popover__label">
          {{ t('mixtape.studio.inlineGridShiftWhole') }}
        </span>
        <div class="inline-beatgrid-popover__btns">
          <button
            v-for="ms in [-10, -2, 2, 10]"
            :key="ms"
            type="button"
            class="inline-beatgrid-popover__btn"
            :data-inline-grid-nudge="ms"
            :disabled="busy"
            @click="emit('nudgeWhole', ms)"
          >
            {{ ms > 0 ? `+${ms}ms` : `${ms}ms` }}
          </button>
        </div>
      </div>

      <div class="inline-beatgrid-popover__group">
        <span class="inline-beatgrid-popover__label">
          {{ t('mixtape.studio.inlineGridShiftFromHere') }}
        </span>
        <div class="inline-beatgrid-popover__btns">
          <button
            v-for="ms in [-15, 15]"
            :key="ms"
            type="button"
            class="inline-beatgrid-popover__btn"
            :data-inline-grid-from-here="ms"
            :disabled="busy"
            @click="emit('nudgeFromHere', ms)"
          >
            {{ ms > 0 ? `+${ms}ms` : `${ms}ms` }}
          </button>
        </div>
      </div>

      <div class="inline-beatgrid-popover__group">
        <span class="inline-beatgrid-popover__label">
          {{ t('mixtape.studio.inlineGridSetBpm') }}
        </span>
        <div class="inline-beatgrid-popover__bpm-row">
          <input
            v-model="bpmInput"
            type="number"
            step="0.01"
            min="20"
            max="300"
            class="inline-beatgrid-popover__input"
            data-inline-grid-bpm-input
            :disabled="busy"
            @wheel.prevent="handleBpmWheel"
            @keydown.stop="handleBpmInputKeydown"
          />
          <button
            type="button"
            class="inline-beatgrid-popover__btn"
            data-inline-grid-bpm-apply
            :disabled="busy"
            @click="submitBpm()"
          >
            {{ t('mixtape.studio.inlineGridApply') }}
          </button>
          <button
            type="button"
            class="inline-beatgrid-popover__btn"
            :disabled="busy || beatInfo.bpm / 2 < 20"
            @click="submitBpm(beatInfo.bpm / 2)"
          >
            ½×
          </button>
          <button
            type="button"
            class="inline-beatgrid-popover__btn"
            :disabled="busy || beatInfo.bpm * 2 > 300"
            @click="submitBpm(beatInfo.bpm * 2)"
          >
            2×
          </button>
        </div>
      </div>

      <p class="inline-beatgrid-popover__hint">
        {{ t('mixtape.studio.inlineGridDragHint') }}
      </p>

      <footer class="inline-beatgrid-popover__foot">
        <button
          type="button"
          class="inline-beatgrid-popover__btn"
          data-inline-grid-reset
          :disabled="busy || !canReset"
          @click="emit('resetGrid')"
        >
          {{ t('mixtape.studio.gridReset') }}
        </button>
        <button
          type="button"
          class="inline-beatgrid-popover__btn"
          data-inline-grid-full
          :disabled="busy"
          @click="emit('openFull')"
        >
          {{ t('mixtape.studio.inlineGridOpenFull') }}
        </button>
      </footer>
    </section>
  </Teleport>
</template>

<style lang="scss">
.inline-beatgrid-popover {
  position: fixed;
  z-index: 4200;
  outline: none;
  box-sizing: border-box;
  padding: 10px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text);
  box-shadow: 0 6px 20px var(--mixtape-menu-shadow);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.inline-beatgrid-popover__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.inline-beatgrid-popover__title {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.inline-beatgrid-popover__bpm {
  font-size: 11px;
  color: var(--text-weak);
}

.inline-beatgrid-popover__edited {
  font-style: normal;
  color: var(--studio-amber);
  font-weight: 700;
}

.inline-beatgrid-popover__close {
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--text-weak);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.inline-beatgrid-popover__close:hover {
  background: var(--hover);
  color: var(--text);
}

.inline-beatgrid-popover__group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.inline-beatgrid-popover__label {
  font-size: 11px;
  color: var(--text-weak);
}

.inline-beatgrid-popover__row,
.inline-beatgrid-popover__btns,
.inline-beatgrid-popover__bpm-row,
.inline-beatgrid-popover__foot {
  display: flex;
  align-items: center;
  gap: 4px;
}

.inline-beatgrid-popover__btns .inline-beatgrid-popover__btn,
.inline-beatgrid-popover__row .inline-beatgrid-popover__btn,
.inline-beatgrid-popover__foot .inline-beatgrid-popover__btn {
  flex: 1;
}

.inline-beatgrid-popover__btn {
  height: 24px;
  padding: 0 7px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}

.inline-beatgrid-popover__btn:enabled:hover {
  background: var(--hover);
}

.inline-beatgrid-popover__btn.is-primary:enabled {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, var(--bg));
}

.inline-beatgrid-popover__btn:disabled {
  opacity: 0.48;
  cursor: default;
}

.inline-beatgrid-popover__input {
  width: 72px;
  height: 24px;
  padding: 0 6px;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
}

.inline-beatgrid-popover__hint {
  margin: 0;
  font-size: 10px;
  line-height: 1.45;
  color: var(--text-weak);
}

.inline-beatgrid-popover__foot {
  padding-top: 6px;
  border-top: 1px solid var(--border);
}
</style>
