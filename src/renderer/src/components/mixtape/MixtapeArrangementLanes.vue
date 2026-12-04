<script setup lang="ts">
import { applyMixtapeGlobalTempoSnapshot } from '../../composables/mixtape/mixtapeGlobalTempoState'
import { zoomToTimelineRange } from '../../composables/mixtape/timelineRangeZoom'
import MixtapeDjStudioImport from './MixtapeDjStudioImport.vue'
import MixtapeLaneEq from './MixtapeLaneEq.vue'
import { flatEq, type MonitorBand } from '../../composables/mixtape/laneMonitorEq'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { createSampleClipboard } from '../../composables/mixtape/sampleClipboard'
import rightClickMenu from '../rightClickMenu'
import bubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import type { useMixtape } from '../../composables/useMixtape'
import { reverseArrangementChange } from '../../composables/mixtape/arrangementMove'
import { rectStyle, useArrangementGestures } from '../../composables/mixtape/arrangementGestures'
import { TIMELINE_SIDE_PADDING_PX, LANE_PADDING_TOP } from '../../composables/mixtape/constants'
import { snapToMixtapeMasterBeat } from '../../composables/mixtape/timelineBeatNavigation'
import {
  roundSampleSec,
  SAMPLE_MIN_LENGTH,
  type ArrangementChanges
} from '@shared/mixtapeSampleClips'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  sampleLanes: ReadonlyMap<string, number>
  position: boolean
  record: (undo: () => Promise<boolean>, redo: () => Promise<boolean>) => void
  auditionActive: boolean
}>()
const emit = defineEmits<{ message: [text: string]; closeAudition: []; timelineMonitor: [] }>()
const mix = props.mix
const { t, laneMonitor } = mix
const root = ref<HTMLElement>()
const dropping = ref(false)
const hint = ref<{ lane: number; sec: number }>()
const empty = computed(() => !mix.tracks.value.length && !mix.sampleClips.clips.value.length)
const blocked = () =>
  mix.mixtapeItemsLoading.value ||
  mix.outputRunning.value ||
  mix.sampleClips.busy.value ||
  mix.sampleClips.failed.value
const { selection, box, ghosts, down } = useArrangementGestures(
  root,
  mix,
  () => props.position,
  commit
)
const clipboard = createSampleClipboard(
  mix,
  selection,
  () => props.position,
  () => props.sampleLanes,
  blocked,
  commit
)
const eqPanel = shallowRef<{ lane: number; anchor: HTMLElement }>()
function openEq(lane: number, anchor: HTMLElement) {
  eqPanel.value = { lane, anchor }
}
function changeEq(lane: number, band: MonitorBand, value: number, relative = false) {
  const current = laneMonitor.settings(lane)[band]
  const knob = relative ? current + value : value
  const next = Math.min(1, Math.max(0, knob))
  if (current === next) return
  laneMonitor.setEq(lane, band, next)
  emit('timelineMonitor')
}
function resetEq(lane: number) {
  laneMonitor.resetEq(lane)
  emit('timelineMonitor')
}
defineExpose({ clipboard, monitor, changeEq })
watch(
  () => {
    const routes = new Map(
      mix.laneTracks.value.flat().map((item) => [item.track.id, item.laneIndex])
    )
    for (const [id, lane] of props.sampleLanes) routes.set('sample:' + id, lane)
    return routes
  },
  (routes) => laneMonitor.setRoutes(routes),
  { immediate: true }
)
watch([mix.mixtapePlaylistId, mix.laneCount], ([project, lanes], [previous]) => {
  laneMonitor.reset(project === previous ? lanes : 0)
  eqPanel.value = undefined
})
watch(
  () => props.auditionActive,
  (active) => {
    if (active) laneMonitor.select(null)
  }
)
let mounted = true
onBeforeUnmount(() => {
  mounted = false
  laneMonitor.reset()
})
function monitor(lane: number, mode: 'solo' | 'mute') {
  if (mode === 'solo') return solo(lane)
  if (props.auditionActive) emit('closeAudition')
  laneMonitor.toggleMute(lane)
}
function solo(lane: number) {
  if (props.auditionActive) emit('closeAudition')
  laneMonitor.select(laneMonitor.solo.value === lane ? null : lane)
}
async function laneMenu(event: MouseEvent, lane: number) {
  const project = mix.mixtapePlaylistId.value
  const action = laneMonitor.muted.value.has(lane) ? 'mixtape.unmuteLane' : 'mixtape.muteLane'
  const anchor = event.currentTarget
  const eqMenu = 'mixtape.laneEq.menu'
  const result = await rightClickMenu({
    clickEvent: event,
    menuArr: [[{ menuName: action }, { menuName: eqMenu }]]
  })
  if (result === 'cancel' || !mounted || project !== mix.mixtapePlaylistId.value) return
  if (result.menuName === eqMenu && anchor instanceof HTMLElement) openEq(lane, anchor)
  else if (result.menuName === action) monitor(lane, 'mute')
}
async function commit(change: ArrangementChanges) {
  const project = mix.mixtapePlaylistId.value
  async function apply(next: ArrangementChanges) {
    if (!mounted || mix.mixtapePlaylistId.value !== project || blocked()) return false
    const clock = next.orderClock?.after
    if (
      !(await mix.sampleClips.apply(
        next,
        clock
          ? () =>
              applyMixtapeGlobalTempoSnapshot({
                playlistId: project,
                snapshot: clock,
                source: clock.bpmEnvelope.length ? 'persisted' : 'empty'
              })
          : undefined
      ))
    ) {
      emit('message', t('mixtape.sampleSaveFailed'))
      return false
    }
    mix.clearTimelineLayoutCache()
    mix.updateTimelineWidth(false)
    mix.scheduleTimelineDraw()
    if (next.positions.length) {
      mix.scheduleFullPreRender()
      mix.scheduleWorkerPreRender()
    }
    if (mix.transportPlaying.value || mix.transportDecoding.value)
      void mix.startTransportFrom(mix.playheadSec.value)
    return true
  }
  if (!(await apply(change))) return false
  props.record(
    () => apply(reverseArrangementChange(change)),
    () => apply(change)
  )
  return true
}
function hover(event: DragEvent) {
  if (!root.value || !event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  event.stopPropagation()
  if (blocked() || dropping.value) {
    event.dataTransfer.dropEffect = 'none'
    hint.value = undefined
    return
  }
  event.dataTransfer.dropEffect = 'copy'
  const x = event.clientX - root.value.getBoundingClientRect().left - TIMELINE_SIDE_PADDING_PX
  const sec = Math.max(0, snapToMixtapeMasterBeat(x / mix.resolveSampleTimelineScale()))
  const rows = [...root.value.querySelectorAll<HTMLElement>('[data-arrangement-lane]')]
  let nearest = 0,
    distance = Infinity
  for (const row of rows) {
    const r = row.getBoundingClientRect(),
      gap = Math.max(0, r.top - event.clientY, event.clientY - r.bottom)
    if (gap < distance) {
      nearest = Number(row.dataset.arrangementLane)
      distance = gap
    }
  }
  hint.value = { lane: nearest, sec }
}
async function drop(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return
  hover(event)
  const target = hint.value
  hint.value = undefined
  if (!target || blocked() || dropping.value) return
  const project = mix.mixtapePlaylistId.value
  const files = [...event.dataTransfer.files].map((file) => ({
    path: window.api.showFilesPath(file),
    name: file.name
  }))
  if (!files.length) return
  dropping.value = true
  const change: ArrangementChanges = { positions: [], samples: [] }
  let sec = target.sec
  const failed: string[] = []
  try {
    for (const file of files) {
      try {
        const duration: unknown = await window.electron.ipcRenderer.invoke(
          'mixtape:sample-file-duration',
          file.path
        )
        if (
          typeof duration !== 'number' ||
          !Number.isFinite(duration) ||
          duration < SAMPLE_MIN_LENGTH
        )
          throw new Error('MIXTAPE_SAMPLE_DURATION')
        const id = crypto.randomUUID()
        change.samples.push({
          id,
          before: null,
          after: {
            id,
            trackId: '',
            kind: 'full',
            externalSource: { filePath: file.path, durationSec: duration },
            sourceStartSec: 0,
            sourceEndSec: roundSampleSec(duration),
            startSec: roundSampleSec(sec),
            laneIndex: target.lane,
            gainDb: 0
          }
        })
        sec += duration
      } catch {
        failed.push(file.name)
      }
    }
    if (!mounted || project !== mix.mixtapePlaylistId.value) return
    if (change.samples.length) await commit(change)
    if (failed.length) emit('message', t('mixtape.dropAudioFailed', { files: failed.join(', ') }))
  } finally {
    dropping.value = false
  }
}
const rowTop = (lane: number) =>
  `calc(${LANE_PADDING_TOP}px + ${lane} * (${mix.laneHeight.value}px + var(--mixtape-lane-gap)))`
</script>

<template>
  <div
    ref="root"
    class="timeline-lanes"
    @pointerdown.capture="down"
    @dragenter="hover"
    @dragover="hover"
    @dragleave="!root?.contains($event.relatedTarget as Node | null) && (hint = undefined)"
    @drop="drop"
  >
    <slot :selection="selection" />
    <div v-if="empty && !hint" class="arrangement-empty">
      <strong>{{
        t(mix.mixtapeItemsLoading.value ? 'mixtape.loading' : 'mixtape.trackEmpty')
      }}</strong>
      <span v-if="!mix.mixtapeItemsLoading.value">{{ t('mixtape.dropAudioHint') }}</span>
      <MixtapeDjStudioImport
        v-if="mix.mixtapePlaylistId.value && !mix.mixtapeItemsLoading.value"
        :disabled="blocked()"
        :commit="
          async (change) => {
            if (!(await commit(change))) return false
            await zoomToTimelineRange(mix, 0, mix.timelineDurationSec.value, 0.94)
            return true
          }
        "
        :key="mix.mixtapePlaylistId.value"
        :playlist="mix.mixtapePlaylistId.value"
        @message="emit('message', $event)"
      />
    </div>
    <div
      v-for="lane in mix.laneIndices.value"
      :key="lane"
      class="lane-monitor-anchor"
      :style="{ top: rowTop(lane) }"
    >
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="lane-monitor"
        :data-solo-lane="lane"
        :data-muted="laneMonitor.muted.value.has(lane)"
        @contextmenu.stop.prevent="laneMenu($event, lane)"
        :aria-pressed="laneMonitor.solo.value === lane"
        :title="
          t(
            laneMonitor.solo.value === lane
              ? 'mixtape.endLaneSolo'
              : laneMonitor.muted.value.has(lane)
                ? 'mixtape.mutedLaneHint'
                : 'mixtape.monitorLaneHint',
            {
              lane: lane + 1
            }
          )
        "
        :aria-label="t('mixtape.soloLane', { lane: lane + 1 })"
        @mousedown.stop
        @click.stop="solo(lane)"
      >
        <svg
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.45"
          aria-hidden="true"
        >
          <path
            v-if="laneMonitor.muted.value.has(lane) && laneMonitor.solo.value !== lane"
            d="m1 1 14 14"
          />
          <path d="M2.5 9V7a5.5 5.5 0 0 1 11 0v2" />
          <rect x="2" y="8" width="3.3" height="5" rx="1.3" />
          <rect x="10.7" y="8" width="3.3" height="5" rx="1.3" />
        </svg>
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="lane-eq-entry"
        :class="{ 'is-active': laneMonitor.settings(lane) !== flatEq || eqPanel?.lane === lane }"
        :aria-label="t('mixtape.laneEq.title', { lane: lane + 1 })"
        :title="t('mixtape.laneEq.title', { lane: lane + 1 })"
        @mousedown.stop
        @click.stop="openEq(lane, $event.currentTarget)"
        >EQ</bubbleBoxTrigger
      >
    </div>
    <MixtapeLaneEq
      v-if="eqPanel"
      :key="eqPanel.lane"
      :lane="eqPanel.lane"
      :eq="laneMonitor.settings(eqPanel.lane)"
      :anchor="eqPanel.anchor"
      @change="(b, v) => eqPanel && changeEq(eqPanel.lane, b, v)"
      @reset="eqPanel && resetEq(eqPanel.lane)"
      @close="eqPanel = undefined"
    />
    <i v-if="box" class="arrangement-marquee" :style="rectStyle(box)" />
    <i v-for="g in ghosts" :key="g.id" class="arrangement-ghost" :style="rectStyle(g)" />
    <i
      v-if="hint"
      class="arrangement-drop"
      :style="{
        left: TIMELINE_SIDE_PADDING_PX + hint.sec * mix.resolveSampleTimelineScale() + 'px',
        top: rowTop(hint.lane),
        height: mix.laneHeight.value + 'px'
      }"
    />
  </div>
</template>

<style scoped>
.arrangement-empty {
  position: absolute;
  inset-block: 0;
  left: var(--timeline-scroll-left);
  width: var(--timeline-viewport-width);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 16px;
  text-align: center;
  font-size: 12px;
  color: var(--text-secondary);
  pointer-events: none;
  z-index: 1;
}
.arrangement-empty strong {
  color: var(--text);
  font-size: 15px;
  font-weight: 600;
}
.lane-eq-entry {
  width: 26px;
  height: 21px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  background: var(--bg-elev);
  color: var(--text-secondary);
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
}
.lane-monitor-anchor:hover .lane-eq-entry,
.lane-monitor-anchor:focus-within .lane-eq-entry,
.lane-eq-entry.is-active {
  opacity: 1;
  pointer-events: auto;
}
.lane-eq-entry.is-active {
  color: var(--accent);
}
.lane-monitor-anchor {
  display: flex;
  gap: 2px;
  position: absolute;
  left: calc(var(--timeline-scroll-left) + 3px);
  z-index: 8;
  margin-top: 3px;
}
.lane-monitor {
  display: grid;
  place-items: center;
  padding: 3px;
  width: 21px;
  height: 21px;
  color: var(--text-secondary);
  background: var(--bg-elev);
  border: 0;
  border-radius: 4px;
  cursor: pointer;
}
.lane-monitor svg {
  width: 14px;
  height: 14px;
}
.lane-monitor:hover,
.lane-monitor:focus-visible,
.lane-monitor[aria-pressed='true'] {
  color: var(--accent);
  outline: 1px solid currentColor;
}
.lane-monitor[aria-pressed='true'] {
  background: color-mix(in srgb, var(--accent) 18%, var(--bg-elev));
}
.arrangement-marquee,
.arrangement-ghost,
.arrangement-drop {
  position: absolute;
  z-index: 9;
  pointer-events: none;
  box-sizing: border-box;
}
.arrangement-marquee,
.arrangement-ghost {
  border: 1px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 13%, transparent);
}
.arrangement-ghost {
  border-radius: 4px;
}
.arrangement-drop {
  width: 2px;
  background: var(--accent);
}
.arrangement-drop::before {
  content: '';
  position: absolute;
  left: -3px;
  border-inline: 4px solid transparent;
  border-top: 5px solid var(--accent);
}
:deep(.arrangement-selected) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
:deep(.sample-clip.arrangement-selected .sample-clip__surface) {
  box-shadow: inset 0 0 0 2px var(--accent);
}
</style>
