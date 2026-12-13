<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import WindowVolumeDial from '../WindowVolumeDial.vue'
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
function escapePanel() {
  emit('close')
  props.anchor.focus({ preventScroll: true })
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
      @keydown.stop
      @keydown.esc.stop.prevent="escapePanel"
    >
      <header>
        <strong>{{ t('mixtape.laneEq.title', { lane: lane + 1 }) }}</strong
        ><button
          type="button"
          :disabled="monitorBands.every((b) => eq[b] === 0.5)"
          @click="emit('reset')"
        >
          {{ t('mixtape.laneEq.flat') }}
        </button>
      </header>
      <div class="controls">
        <div v-for="band in monitorBands" :key="band" class="band">
          <button
            type="button"
            class="band-kill"
            :aria-pressed="eq[band] === 0"
            @click="toggleBandKill(band)"
          >
            {{ t('mixtape.laneNames.' + band) }}
          </button>
          <WindowVolumeDial
            :model-value="eq[band]"
            :size="34"
            :step="0.01"
            :label="t('mixtape.laneNames.' + band)"
            :value-text="monitorBandLabel(eq[band])"
            @update:model-value="emit('change', band, $event)"
            @dblclick.stop="resetBand(band)"
          />
          <output class="band-output" @dblclick.stop="resetBand(band)">{{
            monitorBandLabel(eq[band])
          }}</output>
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
header button {
  border: 0;
  padding: 3px 5px;
  border-radius: 3px;
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
}
header button:hover:enabled {
  background: var(--hover);
}
header button:disabled {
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
