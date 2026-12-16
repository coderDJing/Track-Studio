<script setup lang="ts">
import {
  applyMixtapeGlobalTempoSnapshot,
  readMixtapeGlobalTempoSnapshot,
  mixtapeGlobalTempoSource
} from '../../composables/mixtape/mixtapeGlobalTempoState'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { linkIncomingSample } from '../../composables/mixtape/mixtapeSampleLinks'
import { createSampleClipboard } from '../../composables/mixtape/sampleClipboard'
import type { useMixtape } from '../../composables/useMixtape'
import { reverseArrangementChange } from '../../composables/mixtape/arrangementMove'
import { rectStyle, useArrangementGestures } from '../../composables/mixtape/arrangementGestures'
import { TIMELINE_SIDE_PADDING_PX } from '../../composables/mixtape/constants'
import { snapToMixtapeMasterBeat } from '../../composables/mixtape/timelineBeatNavigation'
import { FIRST_STUDIO_SAMPLE_MONITOR_LANE } from '../../composables/mixtape/mixtapeStudioWindow'
import MixtapeArrangementSelectionBar from './MixtapeArrangementSelectionBar.vue'
import { formatPlayerTime } from '@shared/playerTime'
import {
  roundSampleSec,
  SAMPLE_MIN_LENGTH,
  STUDIO_INPUT_LANE,
  type ArrangementChanges
} from '@shared/mixtapeSampleClips'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  sampleLanes: ReadonlyMap<string, number>
  markers: ReturnType<typeof import('../../composables/mixtape/useStudioMarkers').useStudioMarkers>
  position: boolean
  splits: ReturnType<
    typeof import('../../composables/mixtape/useStudioTrackSplits').useStudioTrackSplits
  >
  record: (undo: () => Promise<boolean>, redo: () => Promise<boolean>) => void
  auditionActive: boolean
  trackPitch?: ReturnType<
    typeof import('../../composables/mixtape/useMixtapeTrackPitch').useMixtapeTrackPitch
  >
  batchMasterTempo?: (ids: string[], enabled: boolean) => Promise<void>
}>()
const emit = defineEmits<{ message: [text: string]; closeAudition: [] }>()
const mix = props.mix
const { t, laneMonitor } = mix
const root = ref<HTMLElement>()
const importingSamples = ref(false)
const hint = ref<{ lane: number; sec: number }>()
watch(
  () => !!hint.value,
  (visible) => {
    mix.display.droppingSample.value = visible
  }
)
const empty = computed(() => !mix.tracks.value.length && !mix.sampleClips.clips.value.length)
const blocked = () =>
  mix.mixtapeItemsLoading.value ||
  mix.outputRunning.value ||
  mix.sampleClips.busy.value ||
  mix.sampleClips.failed.value
const sampleImportDisabled = computed(
  () => !mix.mixtapePlaylistId.value || blocked() || importingSamples.value
)
const { selection, box, ghosts, down } = useArrangementGestures(
  root,
  mix,
  () => props.position,
  commit
)
function beginGesture(event: PointerEvent) {
  const hit = event.target
  if (
    props.position &&
    event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    event.isPrimary &&
    event.button === 0 &&
    hit instanceof Element &&
    !hit.closest(
      'button,input,select,[role=slider],[role=button],.lane-track__meta,.phrase-rail,.sample-clip,.clip-mute-anchor,.inline-beatgrid-overlay,.inline-beatgrid-popover'
    )
  ) {
    const lane = hit.closest<HTMLElement>('[data-mixtape-item-id]')
    const id = lane?.dataset.mixtapeItemId
    if (lane && id && event.clientY - lane.getBoundingClientRect().top >= 19) {
      event.preventDefault()
      event.stopPropagation()
      const track = mix.tracks.value.find((t) => t.id === id)
      if (track && !track.fileMissing && !blocked() && mix.resolveTrackDurationSeconds(track) > 0)
        props.splits.beginRange(id, event)
      return
    }
  }
  down(event)
}
const clipboard = createSampleClipboard(
  mix,
  selection,
  () => props.position,
  () => props.sampleLanes,
  blocked,
  commit
)
const sampleMutePending = ref(false)
defineExpose({
  commit,
  commitTime,
  clipboard,
  monitor,
  sampleMutePending,
  chooseSamples,
  sampleImportDisabled
})
watch(
  () => {
    const routes = new Map(
      mix.laneTracks.value.flat().map((item) => [item.track.id, item.laneIndex])
    )
    for (const [id, lane] of props.sampleLanes) {
      routes.set('sample:' + id, lane + FIRST_STUDIO_SAMPLE_MONITOR_LANE)
    }
    return routes
  },
  (routes) => laneMonitor.setRoutes(routes),
  { immediate: true }
)
let sampleMuteRequest = 0
async function accessSampleMutes(project: string, change?: { lane: number; muted: boolean }) {
  const token = ++sampleMuteRequest
  sampleMutePending.value = true
  try {
    const lanes: number[] = await window.electron.ipcRenderer.invoke(
      'mixtape:studio-sample-mutes',
      {
        playlistId: project,
        change
      }
    )
    if (token === sampleMuteRequest && mounted && project === mix.mixtapePlaylistId.value) {
      const inputLane = FIRST_STUDIO_SAMPLE_MONITOR_LANE + STUDIO_INPUT_LANE
      const duckingChanged =
        laneMonitor.muted.value.has(inputLane) !== lanes.includes(STUDIO_INPUT_LANE)
      laneMonitor.setSampleMutes(lanes)
      if (duckingChanged && (mix.transportPlaying.value || mix.transportDecoding.value))
        void mix.startTransportFrom(mix.playheadSec.value)
    }
  } catch (error) {
    console.error('[mixtape] could not read or save sample lane mutes', error)
    if (token === sampleMuteRequest && mounted) emit('message', t('mixtape.studio.sampleMuteError'))
  } finally {
    if (token === sampleMuteRequest) sampleMutePending.value = false
  }
}
watch(
  () => props.auditionActive,
  (active) => {
    if (active) laneMonitor.select(null)
  }
)
let mounted = true
watch(
  [mix.mixtapePlaylistId, mix.laneCount],
  ([project, lanes], [previous]) => {
    laneMonitor.reset(project === previous ? lanes : 0)
    if (project) void accessSampleMutes(project)
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  mounted = false
  laneMonitor.reset()
})
function monitor(lane: number, mode: 'solo' | 'mute') {
  if (mode === 'solo') return solo(lane)
  if (lane >= FIRST_STUDIO_SAMPLE_MONITOR_LANE) {
    const project = mix.mixtapePlaylistId.value
    if (!project || sampleMutePending.value || mix.outputRunning.value) return
    if (props.auditionActive) emit('closeAudition')
    void accessSampleMutes(project, {
      lane: lane - FIRST_STUDIO_SAMPLE_MONITOR_LANE,
      muted: !laneMonitor.muted.value.has(lane)
    })
    return
  }
  if (props.auditionActive) emit('closeAudition')
  laneMonitor.toggleMute(lane)
}
function solo(lane: number) {
  if (props.auditionActive) emit('closeAudition')
  laneMonitor.select(laneMonitor.solo.value === lane ? null : lane)
}
async function commitTime(change: ArrangementChanges, at: number, length: number) {
  const markers = props.markers
  if (!markers.ready.value || markers.busy.value) return false
  const edits = markers.items.value
    .filter((m) => m.sec >= at)
    .map((before) => ({ before, after: { ...before, sec: roundSampleSec(before.sec + length) } }))
  if (edits.length) change.timeMarkers = edits
  return commit(change)
}
async function commit(change: ArrangementChanges, importSampleIds?: string[]) {
  const project = mix.mixtapePlaylistId.value
  const originalClock = change.orderClock && readMixtapeGlobalTempoSnapshot()
  const originalSource = mixtapeGlobalTempoSource.value
  async function apply(next: ArrangementChanges, imports?: string[]) {
    if (!mounted || mix.mixtapePlaylistId.value !== project || blocked()) return false
    const restoring = next !== change && originalClock
    const clock = restoring || next.orderClock?.after
    const markers = props.markers
    if (next.timeMarkers?.length && (!markers.ready.value || markers.busy.value)) return false
    if (
      !(await mix.sampleClips.apply(
        next,
        clock
          ? () =>
              applyMixtapeGlobalTempoSnapshot({
                playlistId: project,
                snapshot: clock,
                source: restoring
                  ? originalSource
                  : clock.bpmEnvelope.length
                    ? 'persisted'
                    : 'empty'
              })
          : undefined,
        imports
      ))
    ) {
      emit('message', t('mixtape.sampleSaveFailed'))
      return false
    }
    if (next.timeMarkers) await markers.reload()
    mix.clearTimelineLayoutCache()
    mix.updateTimelineWidth(false)
    mix.scheduleTimelineDraw()
    if (next.positions.length || next.timeCuts?.length) {
      mix.scheduleFullPreRender()
      mix.scheduleWorkerPreRender()
    }
    if (mix.transportPlaying.value || mix.transportDecoding.value)
      void mix.startTransportFrom(mix.playheadSec.value)
    return true
  }
  if (!(await apply(change, importSampleIds))) return false
  if (importSampleIds) {
    const saved = new Map(mix.sampleClips.clips.value.map((clip) => [clip.id, clip]))
    change.samples = change.samples.map((patch) => ({
      ...patch,
      after: saved.get(patch.id) ?? patch.after
    }))
  }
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
  if (sampleImportDisabled.value) {
    event.dataTransfer.dropEffect = 'none'
    hint.value = undefined
    return
  }
  event.dataTransfer.dropEffect = 'copy'
  const x = event.clientX - root.value.getBoundingClientRect().left - TIMELINE_SIDE_PADDING_PX
  const time = x / mix.resolveSampleTimelineScale()
  const sec = Math.max(
    0,
    event.altKey || event.ctrlKey || event.metaKey ? time : snapToMixtapeMasterBeat(time)
  )
  const rows = [...root.value.querySelectorAll<HTMLElement>('[data-sample-row]')]
  let nearest = 0,
    distance = Infinity
  for (const row of rows) {
    const r = row.getBoundingClientRect(),
      gap = Math.max(0, r.top - event.clientY, event.clientY - r.bottom)
    if (gap < distance) {
      nearest = Number(row.dataset.sampleRow)
      distance = gap
    }
  }
  hint.value = { lane: nearest, sec }
}
function drop(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return
  hover(event)
  const target = hint.value
  hint.value = undefined
  if (!target) return
  const files = [...event.dataTransfer.files]
  void importSamples(target, () =>
    files.map((file) => ({ path: window.api.showFilesPath(file), name: file.name }))
  )
}
function chooseSamples(lane: number) {
  const sec = Math.max(0, snapToMixtapeMasterBeat(mix.playheadSec.value))
  return importSamples({ lane, sec }, async () => {
    const paths: string[] | null = await window.electron.ipcRenderer.invoke('select-audio-files')
    return (paths ?? []).map((path) => ({ path, name: path.split(/[\\/]/).at(-1) || path }))
  })
}
type SampleFile = { path: string; name: string }
async function importSamples(
  target: { lane: number; sec: number },
  readFiles: () => SampleFile[] | Promise<SampleFile[]>
) {
  if (sampleImportDisabled.value) return
  const project = mix.mixtapePlaylistId.value
  importingSamples.value = true
  const change: ArrangementChanges = { positions: [], samples: [] }
  let sec = target.sec
  const failed: string[] = []
  try {
    const files = await readFiles()
    if (!mounted || project !== mix.mixtapePlaylistId.value || blocked()) return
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
          after: linkIncomingSample(
            {
              id,
              trackId: '',
              kind: 'full',
              externalSource: { filePath: file.path, durationSec: duration },
              sourceStartSec: 0,
              sourceEndSec: roundSampleSec(duration),
              startSec: roundSampleSec(sec),
              laneIndex: target.lane,
              gainDb: 0
            },
            mix.laneTracks.value.flat(),
            mix.resolveTrackDurationSeconds
          )
        })
        sec += duration
      } catch {
        failed.push(file.name)
      }
    }
    if (!mounted || project !== mix.mixtapePlaylistId.value) return
    if (change.samples.length) {
      await commit(
        change,
        change.samples.map(({ id }) => id)
      )
    }
    if (failed.length && mounted && project === mix.mixtapePlaylistId.value)
      emit('message', t('mixtape.dropAudioFailed', { files: failed.join(', ') }))
  } catch (error) {
    console.error('[mixtape] could not import sample files', error)
    if (mounted && project === mix.mixtapePlaylistId.value)
      emit('message', t('mixtape.studio.sampleImportError'))
  } finally {
    importingSamples.value = false
  }
}
</script>

<template>
  <div
    ref="root"
    class="timeline-lanes"
    @pointerdown.capture="beginGesture"
    @dragenter="hover"
    @dragover="hover"
    @dragleave="!root?.contains($event.relatedTarget as Node | null) && (hint = undefined)"
    @drop="drop"
  >
    <slot :selection="selection" :commit="commit" />
    <div v-if="empty && !hint" class="arrangement-empty">
      <strong>{{
        t(mix.mixtapeItemsLoading.value ? 'mixtape.loading' : 'mixtape.trackEmpty')
      }}</strong>
      <span v-if="!mix.mixtapeItemsLoading.value">{{ t('mixtape.dropAudioHint') }}</span>
    </div>
    <i v-if="box" class="arrangement-marquee" :style="rectStyle(box)" />
    <i v-for="g in ghosts" :key="g.id" class="arrangement-ghost" :style="rectStyle(g)" />
    <MixtapeArrangementSelectionBar
      v-if="selection.size >= 2 && !box"
      :mix="mix"
      :selection="selection"
      :track-pitch="trackPitch"
      :batch-master-tempo="batchMasterTempo"
      :busy="blocked()"
      :commit="commit"
      @select-all="selection = new Set(mix.tracks.value.map((track) => track.id))"
      @clear="selection = new Set()"
    />
    <div
      v-if="hint"
      class="arrangement-drop"
      aria-hidden="true"
      :style="{
        left: TIMELINE_SIDE_PADDING_PX + hint.sec * mix.resolveSampleTimelineScale() + 'px',
        top: `calc(var(--studio-sample-offset) + ${mix.display.rowMetrics(hint.lane)?.top}px)`,
        height: mix.display.sampleHeight(hint.lane)
      }"
    >
      <span class="arrangement-drop__badge"
        >{{ formatPlayerTime(hint.sec) }} ·
        {{
          hint.lane === STUDIO_INPUT_LANE
            ? t('mixtape.studio.inputLane')
            : t('mixtape.studio.sampleLane', { lane: hint.lane + 1 })
        }}</span
      >
    </div>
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
.arrangement-drop__badge {
  position: absolute;
  top: -17px;
  left: 4px;
  padding: 1px 5px;
  border-radius: 3px;
  border: 1px solid var(--accent);
  background: var(--bg-elev);
  color: var(--text);
  font-size: 10px;
  line-height: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
:deep(.arrangement-selected) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
:deep(.sample-clip.arrangement-selected .sample-clip__surface) {
  box-shadow: inset 0 0 0 2px var(--accent);
}
</style>
