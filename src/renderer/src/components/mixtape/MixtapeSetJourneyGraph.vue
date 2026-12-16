<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import {
  buildSetJourneyGraph,
  stepAlertNodeIndex,
  type SetJourneyPointInput
} from '../../composables/mixtape/setJourneyGraph'

const props = defineProps<{
  items: SetJourneyPointInput[]
}>()
const emit = defineEmits<{
  locate: [id: string]
  play: [id: string]
}>()

const STORAGE_KEY = 'frkb.mixtape.setJourneyCollapsed'
function readCollapsed(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}
const { t } = useI18n()
const collapsed = ref(readCollapsed())
function toggleCollapsed() {
  collapsed.value = !collapsed.value
  try {
    localStorage.setItem(STORAGE_KEY, collapsed.value ? '1' : '0')
  } catch {}
}
const graph = computed(() => buildSetJourneyGraph(props.items, 600, 52))
const hoveredNodeId = ref('')
const hoveredNode = computed(
  () => graph.value?.nodes.find((node) => node.id === hoveredNodeId.value) ?? null
)
const alertNodes = computed(() => graph.value?.nodes.filter((node) => node.hasAlert) ?? [])
const nodesWrapRef = ref<HTMLElement>()
let lastAlertIndex = -1
function jumpToAlert(reverse = false) {
  const list = alertNodes.value
  if (!list.length) return
  lastAlertIndex = stepAlertNodeIndex(lastAlertIndex, list.length, reverse)
  emit('locate', list[lastAlertIndex].id)
}
function onAlertWheel(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  jumpToAlert(delta < 0)
}
function onNodesWheel(event: WheelEvent) {
  const nodes = graph.value?.nodes
  if (!nodes || nodes.length < 2) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const curIdx = nodes.findIndex((n) => n.id === hoveredNodeId.value || n.selected)
  const nextIdx =
    curIdx < 0
      ? delta > 0
        ? 0
        : nodes.length - 1
      : Math.max(0, Math.min(nodes.length - 1, curIdx + (delta > 0 ? 1 : -1)))
  const target = nodes[nextIdx]
  if (!target) return
  hoveredNodeId.value = target.id
  emit('locate', target.id)
}
function onNodeKeydown(index: number, event: KeyboardEvent) {
  const nodes = graph.value?.nodes
  if (!nodes?.length) return
  if (!event.ctrlKey && !event.metaKey && !event.altKey) {
    if (event.key === 'p' || event.key === 'P' || event.code === 'Space' || event.key === ' ') {
      event.preventDefault()
      if (!event.repeat) emit('play', nodes[index].id)
      return
    }
    if ((event.key === 'j' || event.key === 'J') && alertNodes.value.length > 0) {
      event.preventDefault()
      if (!event.repeat) jumpToAlert(event.shiftKey)
      return
    }
    if (!event.repeat && (event.key === 'c' || event.key === 'C')) {
      event.preventDefault()
      toggleCollapsed()
      return
    }
  }
  let targetIdx = -1
  if (event.key === 'ArrowLeft' || event.code === 'BracketLeft' || event.key === '[')
    targetIdx = Math.max(0, index - 1)
  else if (event.key === 'ArrowRight' || event.code === 'BracketRight' || event.key === ']')
    targetIdx = Math.min(nodes.length - 1, index + 1)
  else if (event.key === 'PageUp') targetIdx = Math.max(0, index - 4)
  else if (event.key === 'PageDown') targetIdx = Math.min(nodes.length - 1, index + 4)
  else if (event.key === 'Home') targetIdx = 0
  else if (event.key === 'End') targetIdx = nodes.length - 1
  if (targetIdx < 0 || targetIdx === index) return
  event.preventDefault()
  const target = nodes[targetIdx]
  hoveredNodeId.value = target.id
  emit('locate', target.id)
  const buttons = nodesWrapRef.value?.querySelectorAll<HTMLButtonElement>('.journey-node')
  buttons?.[targetIdx]?.focus({ preventScroll: true })
}
</script>

<template>
  <section v-if="graph" class="set-journey" :class="{ collapsed }" data-set-journey>
    <header class="set-journey-head">
      <BubbleBoxTrigger
        tag="button"
        wrapper-tag="span"
        type="button"
        class="set-journey-toggle"
        :aria-expanded="!collapsed"
        :title="t('mixtape.studio.setJourneyHint')"
        @click="toggleCollapsed"
      >
        <span class="chevron" aria-hidden="true">{{ collapsed ? '▸' : '▾' }}</span>
        <span>{{ t('mixtape.studio.setJourneyTitle') }}</span>
      </BubbleBoxTrigger>
      <span v-if="hoveredNode" class="set-journey-readout">
        #{{ hoveredNode.order }} {{ hoveredNode.title }} ·
        {{ Number(hoveredNode.bpm.toFixed(1)) }} BPM
        <template v-if="hoveredNode.key"> · {{ hoveredNode.key }}</template>
        <template v-if="typeof hoveredNode.energy === 'number'">
          · {{ t('mixtape.studio.setJourneyEnergy') }} {{ Math.round(hoveredNode.energy * 100) }}%
        </template>
      </span>
      <div class="set-journey-legend">
        <BubbleBoxTrigger
          v-if="alertNodes.length > 0"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="legend-alert-btn"
          :title="t('mixtape.studio.setJourneyAlertJumpHint', { count: alertNodes.length })"
          @click="jumpToAlert($event.shiftKey)"
          @wheel.prevent="onAlertWheel"
        >
          {{ t('mixtape.studio.setJourneyAlertCount', { count: alertNodes.length }) }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger tag="span" class="legend-item is-bpm" :title="`Avg ${graph.avgBpm} BPM`">
          <i aria-hidden="true" />
          {{ t('mixtape.studio.setJourneyBpm', { min: graph.minBpm, max: graph.maxBpm }) }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-if="graph.hasEnergy"
          tag="span"
          class="legend-item is-energy"
          :title="`${t('mixtape.studio.setJourneyEnergy')} ${graph.minEnergyPct}%–${graph.maxEnergyPct}%`"
        >
          <i aria-hidden="true" />
          {{ t('mixtape.studio.setJourneyEnergy') }} {{ graph.minEnergyPct }}–{{
            graph.maxEnergyPct
          }}%
        </BubbleBoxTrigger>
      </div>
    </header>
    <div v-if="!collapsed" class="set-journey-canvas">
      <svg
        class="set-journey-svg"
        viewBox="0 0 600 52"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <line
          v-if="hoveredNode"
          class="hover-guide"
          :x1="hoveredNode.x"
          y1="0"
          :x2="hoveredNode.x"
          y2="52"
        />
        <polygon v-if="graph.energyArea" class="energy-area" :points="graph.energyArea" />
        <polyline v-if="graph.energyPolyline" class="energy-line" :points="graph.energyPolyline" />
        <polyline class="bpm-line" :points="graph.bpmPolyline" />
      </svg>
      <div ref="nodesWrapRef" class="set-journey-nodes" @wheel.prevent="onNodesWheel">
        <BubbleBoxTrigger
          v-for="(node, idx) in graph.nodes"
          :key="node.id"
          tag="button"
          wrapper-tag="span"
          wrapper-class="journey-node-wrap"
          type="button"
          class="journey-node"
          :class="{
            'is-alert': node.hasAlert,
            'is-selected': node.selected,
            'is-playing': node.playing
          }"
          :style="{
            left: `${(node.x / 600) * 100}%`,
            top: `${(node.bpmY / 52) * 100}%`
          }"
          :data-journey-node="node.id"
          :title="
            [
              `#${node.order} ${node.title}`,
              `${Number(node.bpm.toFixed(1))} BPM`,
              node.key || '',
              typeof node.energy === 'number'
                ? `${t('mixtape.studio.setJourneyEnergy')} ${Math.round(node.energy * 100)}%`
                : '',
              t('mixtape.studio.channelPlayHint')
            ]
              .filter(Boolean)
              .join(' · ')
          "
          :aria-label="`#${node.order} ${node.title}`"
          @mouseenter="hoveredNodeId = node.id"
          @mouseleave="hoveredNodeId === node.id && (hoveredNodeId = '')"
          @focus="hoveredNodeId = node.id"
          @blur="hoveredNodeId === node.id && (hoveredNodeId = '')"
          @click="emit('locate', node.id)"
          @dblclick.stop="emit('play', node.id)"
          @keydown="onNodeKeydown(idx, $event)"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.set-journey {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 5px 10px 6px;
  border-bottom: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-elev) 70%, var(--bg));
}
.set-journey.collapsed {
  padding-bottom: 5px;
}
.set-journey-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--text-secondary);
}
.set-journey-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.set-journey-toggle:hover {
  color: var(--text);
}
.chevron {
  font-size: 10px;
}
.set-journey-legend {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}
.set-journey-readout {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.legend-alert-btn {
  appearance: none;
  border: 1px solid color-mix(in srgb, var(--studio-amber) 55%, var(--border));
  border-radius: 999px;
  background: color-mix(in srgb, var(--studio-amber) 14%, var(--bg-elev));
  color: var(--studio-amber);
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
  padding: 2px 6px;
  cursor: pointer;
  white-space: nowrap;
}
.legend-alert-btn:hover {
  background: color-mix(in srgb, var(--studio-amber) 24%, var(--bg-elev));
}
.hover-guide {
  stroke: color-mix(in srgb, var(--accent) 55%, transparent);
  stroke-width: 1;
  stroke-dasharray: 2 2;
  vector-effect: non-scaling-stroke;
}
.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.legend-item i {
  display: inline-block;
  width: 10px;
  height: 2px;
  border-radius: 2px;
}
.legend-item.is-bpm i {
  background: var(--accent);
}
.legend-item.is-energy i {
  background: var(--studio-amber);
}
.set-journey-canvas {
  position: relative;
  height: 52px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--bg);
  overflow: hidden;
}
.set-journey-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.energy-area {
  fill: color-mix(in srgb, var(--studio-amber) 14%, transparent);
}
.energy-line {
  fill: none;
  stroke: var(--studio-amber);
  stroke-width: 1.25;
  stroke-dasharray: 3 2;
  vector-effect: non-scaling-stroke;
}
.bpm-line {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.75;
  vector-effect: non-scaling-stroke;
}
.set-journey-nodes {
  position: absolute;
  inset: 0;
}
.journey-node-wrap {
  position: static;
}
.journey-node {
  position: absolute;
  width: 9px;
  height: 9px;
  padding: 0;
  border-radius: 50%;
  border: 1.5px solid var(--bg);
  background: var(--accent);
  transform: translate(-50%, -50%);
  cursor: pointer;
  transition: transform 0.12s ease;
}
.journey-node:hover,
.journey-node:focus-visible {
  transform: translate(-50%, -50%) scale(1.45);
  z-index: 2;
}
.journey-node.is-alert {
  background: var(--studio-amber);
}
.journey-node.is-selected {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 45%, transparent);
}
.journey-node.is-playing {
  background: var(--studio-transition);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--studio-transition) 45%, transparent);
}
@media (max-width: 865px) {
  .set-journey-canvas {
    height: 42px;
  }
}
</style>
