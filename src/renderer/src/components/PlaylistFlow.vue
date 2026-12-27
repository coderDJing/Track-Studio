<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import type { SetAutoOrderSong } from '@shared/setAutoOrder'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import bubbleBoxTrigger from './bubbleBoxTrigger.vue'
import {
  flowBlocks,
  flowGeometry,
  flowIndex,
  flowMetrics,
  readFlow,
  type FlowMetric,
  type FlowSong
} from './playlistFlow'

const props = defineProps<{
  songs: readonly FlowSong[]
  original?: readonly SetAutoOrderSong[]
  transitionPosition?: number
  blockIds?: ReadonlyMap<string, string>
  selectedIds?: readonly string[]
  playingIds?: readonly string[]
  filtered?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{
  select: [id: string, event: MouseEvent | KeyboardEvent]
  activate: [id: string, event: MouseEvent]
}>()
const runtime = useRuntimeStore()
const collapseKey = props.original ? 'playlistFlow.preview.collapsed' : 'playlistFlow.set.collapsed'
const collapsed = ref(localStorage.getItem(collapseKey) === 'true')
watch(collapsed, (value) => localStorage.setItem(collapseKey, String(value)))
const metric = ref<FlowMetric>('energy')
const equivalent = ref(!!props.original)
const compare = ref(true)
const width = ref(0)
const plotContainer = useTemplateRef<HTMLElement>('plotContainer')
const hover = ref(-1)
watch(
  plotContainer,
  (element, _, onCleanup) => {
    hover.value = -1
    if (!element) return
    width.value = element.clientWidth
    const observer = new ResizeObserver(() => {
      width.value = element.clientWidth
    })
    observer.observe(element)
    onCleanup(() => observer.disconnect())
  },
  { flush: 'post' }
)

const keyStyle = computed(() =>
  runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'
)
const points = computed(() => readFlow(props.songs, metric.value, equivalent.value, keyStyle.value))
const original = computed(() =>
  compare.value && props.original
    ? readFlow(props.original, metric.value, equivalent.value, keyStyle.value)
    : []
)
const chart = computed(() => flowGeometry(points.value, original.value, width.value))
const spans = computed(() => flowBlocks(props.songs, props.blockIds))
const positions = computed(() => new Map(points.value.map(({ id }, i) => [id, i])))
const metricName = (key: FlowMetric) => t('columns.short.' + key)
const actionHint = computed(() =>
  t(props.original ? 'playlist.flow.preview' : 'playlist.flow.select')
)

function highlight(ids?: readonly string[]) {
  if (!ids?.length) return ''
  const step = chart.value.step
  const w = Math.max(step, 1)
  return ids
    .map((id) => {
      const index = positions.value.get(id)
      return index === undefined
        ? ''
        : 'M' + Math.min(index * step, width.value - w) + ' 0h' + w + 'V102h-' + w + 'Z'
    })
    .join('')
}
const selected = computed(() => highlight(props.selectedIds))
const playing = computed(() => highlight(props.playingIds))
const transitionX = computed(() => {
  const position = props.transitionPosition ?? -1
  return position > 0 && position < props.songs.length ? position * chart.value.step : null
})
const keyboardId = ref('')
const selectedIndex = computed(() => {
  const id = props.selectedIds?.includes(keyboardId.value)
    ? keyboardId.value
    : props.selectedIds?.at(-1)
  return id ? (positions.value.get(id) ?? -1) : -1
})
const activeIndex = computed(() => (points.value[hover.value] ? hover.value : selectedIndex.value))
const activeTitle = computed(() => {
  const index = activeIndex.value
  const song = props.songs[index]
  if (!song) return actionHint.value
  const position = 'playlistTrackNumber' in song ? song.playlistTrackNumber : undefined
  return '#' + (position ?? index + 1) + '  ' + points.value[index].title
})
const tooltip = computed(() => {
  const index = activeIndex.value
  const point = points.value[index]
  if (!point) return actionHint.value
  const block = spans.value.find((span) => index >= span.start && index < span.end)
  return [
    activeTitle.value,
    metricName(metric.value) + ' ' + (point.score ?? '—'),
    (point.tempo?.detail ?? '—') + ' BPM',
    point.key || '—',
    point.harmonic === undefined
      ? ''
      : t(point.harmonic ? 'playlist.flow.compatible' : 'playlist.flow.change'),
    block ? t('playlist.flow.locked', { from: block.start + 1, to: block.end }) : ''
  ]
    .filter(Boolean)
    .join('  ·  ')
})

function pointerIndex(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  return flowIndex(event.clientX - rect.left, rect.width, props.songs.length)
}
function click(event: MouseEvent) {
  if (props.disabled) return
  keyboardId.value = ''
  const index = event.detail === 0 ? Math.max(0, selectedIndex.value) : pointerIndex(event)
  const id = points.value[index]?.id
  if (!id) return
  if (event.type === 'dblclick') {
    if (!props.original) emit('activate', id, event)
  } else {
    emit('select', id, event)
  }
}

function navigate(event: KeyboardEvent) {
  if (props.disabled || event.ctrlKey || event.metaKey || event.altKey) return
  const last = props.songs.length - 1
  const index = selectedIndex.value
  const target = new Map([
    ['ArrowLeft', Math.max(index - 1, 0)],
    ['ArrowRight', Math.min(index + 1, last)],
    ['Home', 0],
    ['End', last]
  ]).get(event.key)
  if (target === undefined) return
  event.preventDefault()
  event.stopPropagation()
  hover.value = -1
  const id = points.value[target]?.id
  if (id) {
    keyboardId.value = id
    emit('select', id, event)
  }
}
</script>

<template>
  <section class="playlist-flow unselectable" :aria-label="t('playlist.flow.name')">
    <div class="flow-tools">
      <button
        class="flow-collapse"
        type="button"
        :aria-expanded="!collapsed"
        @click="collapsed = !collapsed"
      >
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="m2 4 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" />
        </svg>
        {{ t('playlist.flow.name') }}
        <span>{{ songs.length }}</span>
      </button>
      <span v-if="filtered" class="flow-filtered">{{ t('playlist.flow.filtered') }}</span>
      <template v-if="!collapsed">
        <bubbleBoxTrigger class="flow-track ellipsis" :title="activeTitle" only-when-overflow>
          {{ activeTitle }}
        </bubbleBoxTrigger>
        <div class="flow-metrics" role="group" :aria-label="t('playlist.setAutoOrderEnergy')">
          <button
            v-for="key in flowMetrics"
            :key="key"
            type="button"
            :aria-pressed="metric === key"
            @click="metric = key"
          >
            {{ metricName(key) }}
          </button>
        </div>
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="flow-tempo"
          :title="t('playlist.flow.tempoHint')"
          :aria-pressed="equivalent"
          @click="equivalent = !equivalent"
          >{{ t('playlist.flow.equivalent') }}</bubbleBoxTrigger
        >
        <bubbleBoxTrigger
          v-if="props.original"
          tag="button"
          type="button"
          class="flow-compare"
          :title="t('playlist.flow.compareHint')"
          :aria-pressed="compare"
          @click="compare = !compare"
          >{{ t('playlist.flow.original') }}</bubbleBoxTrigger
        >
      </template>
    </div>
    <div v-if="!collapsed" class="flow-body">
      <div class="flow-axis">
        <span>{{ metricName(metric) }}</span>
        <span>BPM</span>
        <bubbleBoxTrigger :title="t('playlist.flow.keyHint')">{{
          t('columns.key')
        }}</bubbleBoxTrigger>
      </div>
      <div ref="plotContainer" class="flow-frame">
        <bubbleBoxTrigger
          tag="button"
          type="button"
          class="flow-plot"
          :title="tooltip"
          :show-delay="140"
          :max-width="420"
          follow-mouse
          :aria-label="tooltip === actionHint ? actionHint : tooltip + ' · ' + actionHint"
          :aria-disabled="disabled"
          @mousemove="hover = pointerIndex($event)"
          @mouseleave="hover = -1"
          @blur="keyboardId = ''"
          @click.stop="click"
          @dblclick.stop="click"
          @keydown="navigate"
        >
          <svg
            v-if="width"
            :viewBox="'0 0 ' + width + ' 102'"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path :d="chart.grid" class="flow-grid" />
            <path :d="'M0 49H' + width + 'M0 82H' + width" class="flow-grid" />
            <path :d="chart.matches" class="flow-match" />
            <path :d="chart.changes" class="flow-change" />
            <path :d="selected" class="flow-selection" />
            <path :d="playing" class="flow-playing" />
            <g
              v-if="transitionX !== null"
              :transform="'translate(' + transitionX + ',0)'"
              class="flow-inspecting"
            >
              <rect :x="-chart.step" y="0" :width="2 * chart.step" height="102" />
              <path d="M0 0V102M-4 0L0 5L4 0" />
            </g>
            <rect
              v-if="hover >= 0"
              :x="hover * chart.step"
              y="0"
              :width="Math.max(1, chart.step)"
              height="102"
              class="flow-hover"
            />
            <g v-for="span in spans" :key="span.start" class="flow-block">
              <path
                :d="
                  'M' +
                  (span.start * chart.step + 1) +
                  ' 8V4h' +
                  Math.max(1, (span.end - span.start) * chart.step - 2) +
                  'V8'
                "
              />
              <g
                v-if="(span.end - span.start) * chart.step > 18"
                :transform="'translate(' + ((span.start + span.end) * chart.step) / 2 + ' 1)'"
              >
                <path d="M-2 4V2a2 2 0 0 1 4 0v2" />
                <rect x="-4" y="3" width="8" height="6" rx="1" />
              </g>
            </g>
            <path :d="chart.current.fill" class="flow-fill" />
            <path :d="chart.current.range" class="flow-range" />
            <path :d="chart.current.energy" class="flow-energy-line" />
            <path :d="chart.current.tempo" class="flow-tempo-line" />
            <g v-if="original.length" class="flow-original">
              <path :d="chart.original.energy" />
              <path :d="chart.original.tempo" />
              <path :d="chart.original.range" />
            </g>
            <text v-if="!chart.current.energy" x="50%" y="32">{{ t('playlist.flow.empty') }}</text>
            <text v-if="!chart.current.tempo && !chart.current.range" x="50%" y="70">
              {{ t('playlist.flow.empty') }}
            </text>
            <g v-for="{ point, x, energyY, tempoY } in chart.labels" :key="point.id">
              <text v-if="point.score !== undefined" :x="x" :y="energyY">{{ point.score }}</text>
              <text
                v-if="point.tempo && chart.step > point.tempo.label.length * 6.6 + 3"
                :x="x"
                :y="tempoY"
              >
                {{ point.tempo.label }}
              </text>
              <text v-else-if="point.tempo?.mark" :x="x" :y="tempoY">{{ point.tempo.mark }}</text>
              <text v-if="point.key.length * 7 < chart.step" :x="x" y="97">
                {{ point.key || '—' }}
              </text>
            </g>
          </svg>
        </bubbleBoxTrigger>
      </div>
    </div>
  </section>
</template>

<style scoped lang="scss" src="./PlaylistFlow.scss"></style>
