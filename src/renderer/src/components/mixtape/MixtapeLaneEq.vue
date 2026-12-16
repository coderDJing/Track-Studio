<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import WindowVolumeDial from '../WindowVolumeDial.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import {
  monitorBands,
  monitorBandLabel,
  type MonitorBand,
  type MonitorEq
} from '../../composables/mixtape/laneMonitorEq'

const props = defineProps<{ lane: number; eq: MonitorEq; anchor: HTMLElement }>()
const emit = defineEmits<{ change: [band: MonitorBand, value: number]; reset: []; close: [] }>()
const { t } = useI18n()
const panel = ref<HTMLElement>()
function toggleBandKill(band: MonitorBand) {
  emit('change', band, props.eq[band] === 0 ? 0.5 : 0)
}
function resetBand(band: MonitorBand) {
  if (props.eq[band] !== 0.5) emit('change', band, 0.5)
}
function wheelBand(band: MonitorBand, event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const step = event.shiftKey ? 0.01 : 0.04
  const next = Math.max(
    0,
    Math.min(1, Number((props.eq[band] + (delta < 0 ? step : -step)).toFixed(2)))
  )
  if (next !== props.eq[band]) emit('change', band, next)
}
function escapePanel() {
  emit('close')
  props.anchor.focus({ preventScroll: true })
}
function onPanelKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'Escape') {
    event.preventDefault()
    escapePanel()
    return
  }
  if (event.repeat) return
  if (event.key === '1' || event.key === '2' || event.key === '3') {
    const band = monitorBands[Number(event.key) - 1]
    if (band) {
      event.preventDefault()
      toggleBandKill(band)
    }
    return
  }
  if (event.key === '0' || event.key === 'r' || event.key === 'R') {
    if (!monitorBands.every((b) => props.eq[b] === 0.5)) {
      event.preventDefault()
      emit('reset')
    }
    return
  }
  if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    const sliders = [...(panel.value?.querySelectorAll<HTMLElement>('[role="slider"]') ?? [])]
    if (sliders.length > 1) {
      const idx = Math.max(0, sliders.indexOf(document.activeElement as HTMLElement))
      const dir = event.code === 'BracketRight' || event.key === ']' ? 1 : -1
      event.preventDefault()
      sliders[(idx + dir + sliders.length) % sliders.length]?.focus({ preventScroll: true })
    }
    return
  }
  if (
    (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
    event.target instanceof HTMLButtonElement &&
    event.target.classList.contains('band-kill')
  ) {
    const buttons = [
      ...(panel.value?.querySelectorAll<HTMLButtonElement>('button.band-kill') ?? [])
    ]
    const idx = buttons.indexOf(event.target)
    if (idx >= 0 && buttons.length > 1) {
      event.preventDefault()
      const next =
        buttons[(idx + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length]
      next?.focus({ preventScroll: true })
    }
  }
}
function place() {
  const el = panel.value
  if (!el) return
  const rect = props.anchor.getBoundingClientRect()
  const x = Math.min(Math.max(6, rect.left), window.innerWidth - el.offsetWidth - 6)
  const y =
    rect.bottom + el.offsetHeight + 8 <= window.innerHeight
      ? rect.bottom + 5
      : Math.max(6, rect.top - el.offsetHeight - 5)
  el.style.left = x + 'px'
  el.style.top = y + 'px'
}
const watchSize = new ResizeObserver(place)
onMounted(() => {
  panel.value?.showPopover()
  place()
  watchSize.observe(props.anchor)
  window.addEventListener('scroll', place, true)
  window.addEventListener('resize', place)
  panel.value?.querySelector<HTMLElement>('[role=slider]')?.focus({ preventScroll: true })
})
onUnmounted(() => {
  watchSize.disconnect()
  window.removeEventListener('scroll', place, true)
  window.removeEventListener('resize', place)
})
</script>
<template>
  <Teleport to="body">
    <div
      ref="panel"
      popover="auto"
      class="lane-eq-panel"
      role="dialog"
      :aria-label="t('mixtape.laneEq.title', { lane: lane + 1 })"
      @toggle="!panel?.matches(':popover-open') && emit('close')"
      @keydown.stop="onPanelKeydown"
    >
      <header>
        <strong>{{ t('mixtape.laneEq.title', { lane: lane + 1 }) }}</strong
        ><BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          :title="t('mixtape.laneEq.flat')"
          shortcut="0"
          :disabled="monitorBands.every((b) => eq[b] === 0.5)"
          @click="emit('reset')"
        >
          {{ t('mixtape.laneEq.flat') }}
        </BubbleBoxTrigger>
      </header>
      <div class="controls">
        <div
          v-for="(band, index) in monitorBands"
          :key="band"
          class="band"
          @wheel.prevent="wheelBand(band, $event)"
        >
          <BubbleBoxTrigger
            tag="button"
            type="button"
            class="band-kill"
            :title="t('mixtape.laneEq.killHint')"
            :shortcut="String(index + 1)"
            :aria-pressed="eq[band] === 0"
            @click="toggleBandKill(band)"
          >
            {{ t('mixtape.laneNames.' + band) }}
          </BubbleBoxTrigger>
          <WindowVolumeDial
            :model-value="eq[band]"
            :size="34"
            :step="0.01"
            :label="t('mixtape.laneNames.' + band)"
            :value-text="monitorBandLabel(eq[band])"
            @update:model-value="emit('change', band, $event)"
            @dblclick.stop="resetBand(band)"
          />
          <BubbleBoxTrigger
            tag="output"
            class="band-output"
            :title="t('mixtape.laneEq.resetBandHint')"
            @wheel.prevent="wheelBand(band, $event)"
            @dblclick.stop="resetBand(band)"
            >{{ monitorBandLabel(eq[band]) }}</BubbleBoxTrigger
          >
        </div>
      </div>
      <small>{{ t('mixtape.laneEq.preview') }}</small>
    </div>
  </Teleport>
</template>
<style scoped>
.lane-eq-panel {
  position: fixed;
  inset: auto;
  margin: 0;
  width: 210px;
  max-width: calc(100vw - 14px);
  box-sizing: border-box;
  padding: 11px 12px 9px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-elev);
  color: var(--text);
  box-shadow: 0 4px 18px var(--mixtape-menu-shadow);
  font: inherit;
  font-size: 12px;
}
header,
.controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
header strong {
  font-size: 13px;
  font-weight: 600;
}
header :deep(button) {
  border: 0;
  padding: 3px 5px;
  border-radius: 3px;
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
header :deep(button:hover:enabled) {
  background: var(--hover);
}
header :deep(button:disabled) {
  color: var(--text-weak);
  cursor: default;
}
.controls {
  gap: 8px;
  margin: 10px 0;
}
.band {
  display: grid;
  flex: 1;
  gap: 3px;
  justify-items: center;
  color: var(--text-secondary);
}
.band-kill {
  border: 1px solid transparent;
  padding: 1px 6px;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.band-kill:hover {
  background: var(--hover);
  color: var(--text);
}
.band-kill[aria-pressed='true'] {
  color: var(--studio-amber);
  border-color: color-mix(in srgb, var(--studio-amber) 55%, var(--border));
  background: color-mix(in srgb, var(--studio-amber) 14%, transparent);
}
.band-output {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text);
  cursor: pointer;
}
small {
  display: block;
  color: var(--text-secondary);
  border-top: 1px solid var(--border);
  padding-top: 6px;
}
</style>
