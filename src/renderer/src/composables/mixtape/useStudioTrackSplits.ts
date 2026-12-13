import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { TIMELINE_SIDE_PADDING_PX } from './constants'
import { zoomToTimelineRange } from './timelineRangeZoom'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import { readTrackSplits, type TrackSplit } from '@shared/mixtapeTrackSplits'
import type { useMixtape } from '../useMixtape'
import type { MixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'
import type { TimelineTrackLayout } from './types'
import {
  splitMap,
  splitSpan,
  resolveSplitRow,
  type SplitSpan,
  type VisibleSplit
} from './studioTrackSplits'

export function useStudioTrackSplits(
  mix: ReturnType<typeof useMixtape>,
  busy: Ref<boolean>,
  unavailable: () => boolean,
  push: MixtapeGainEnvelopeEditor['pushExternalUndoStep'],
  activate: (id: string) => void,
  notify: (msg: string) => void
) {
  const disabled = computed(() => busy.value || unavailable() || mix.outputRunning.value)
  const active = shallowRef<{ id: string; span: SplitSpan; run: (action: string) => void }>()
  const request = shallowRef<{ id: string; span?: SplitSpan; pointer?: PointerEvent }>()
  const duration = (row: TimelineTrackLayout) => mix.resolveTrackDurationSeconds(row.track)
  const clock = (row: TimelineTrackLayout) =>
    splitMap(row, mix.resolveTrackSourceDurationSeconds(row.track))
  const target = computed(() =>
    resolveSplitRow(
      mix.laneTracks.value.flat(),
      mix.arrangementSelection.value,
      mix.playheadSec.value,
      duration
    )
  )
  const selectedPoint = ref<{ id: string; sec: number }>()
  watch(mix.mixtapePlaylistId, () => {
    request.value = undefined
    selectedPoint.value = undefined
  })
  function select(row: TimelineTrackLayout, span: SplitSpan) {
    if (disabled.value) return
    activate(row.track.id)
    const width = mix.timelineViewportWidth.value
    const scale = mix.resolveSampleTimelineScale()
    const start = row.startSec + span.start
    const end = row.startSec + span.end
    const px = (end - start) * scale
    const left = TIMELINE_SIDE_PADDING_PX + start * scale - mix.timelineScrollLeft.value
    const clipped = left < 12 || left + px > width - 12
    if (width > 0 && (px < 72 || (px <= width - 24 && clipped))) {
      mix.suspendFollowPlayhead()
      void zoomToTimelineRange(mix, start, end, px < 72 ? 0.46 : undefined)
    }
    request.value = { id: row.track.id, span }
  }
  function consume(id: string) {
    if (request.value?.id === id) request.value = undefined
  }
  async function save(row: TimelineTrackLayout, points: TrackSplit[]) {
    const playlistId = mix.mixtapePlaylistId.value
    const { id: trackId, filePath } = row.track
    const original = readTrackSplits(row.track.studioSplitPoints)
    const next = readTrackSplits(points)
    if (JSON.stringify(next) === JSON.stringify(original)) return false
    async function write(before: TrackSplit[], after: TrackSplit[]) {
      if (disabled.value || mix.mixtapePlaylistId.value !== playlistId) return false
      busy.value = true
      try {
        const success = await window.electron.ipcRenderer.invoke('mixtape:studio-track-splits', {
          playlistId,
          trackId,
          filePath,
          before,
          after
        })
        if (mix.mixtapePlaylistId.value !== playlistId) return false
        const track = mix.tracks.value.find(
          (t) => t.id === trackId && sameRendererFilePath(t.filePath, filePath)
        )
        if (!success || !track) {
          notify(mix.t('mixtape.studio.editFailed'))
          return false
        }
        track.studioSplitPoints = after
        selectedPoint.value = undefined
        request.value = { id: trackId }
        return true
      } catch (e) {
        console.error('[mixtape] split point edit failed', e)
        notify(mix.t('mixtape.studio.editFailed'))
        return false
      } finally {
        busy.value = false
      }
    }
    if (!(await write(original, next))) return false
    push(
      () => write(next, original),
      () => write(original, next)
    )
    return true
  }
  async function edit(row: TimelineTrackLayout, point: TrackSplit, replace?: TrackSplit) {
    const points = row.track.studioSplitPoints ?? []
    const i = points.findIndex((p) => p.pass === point.pass && p.sourceSec === point.sourceSec)
    if (i < 0) return false
    const next = points.slice()
    if (replace) next[i] = replace
    else next.splice(i, 1)
    if (readTrackSplits(next).length !== next.length) return false
    return save(row, next)
  }
  function choose(row: TimelineTrackLayout, visible: VisibleSplit[], at: number, left = false) {
    const span = splitSpan(visible, duration(row), at, left)
    if (span) select(row, span)
  }
  async function command(join = false) {
    if (disabled.value) return
    const row = target.value
    const message = (key: string) => notify(mix.t('mixtape.studio.' + key))
    if (!row || row.track.fileMissing) return message('splitPickTrack')
    const map = clock(row)
    const local = mix.playheadSec.value - row.startSec
    const points = row.track.studioSplitPoints ?? []
    const visible = map.display(points)
    if (join) {
      const point = visible.filter((p) => p.sec <= local + 0.0001).at(-1) ?? visible[0]
      if (!point) return message('splitMissing')
      await edit(row, point.point)
      return
    }
    const hit = map.snap(local)
    if (!hit) return message('splitAtEdge')
    const same = visible.find((p) => Math.abs(p.sec - hit.sec) < 0.001)
    if (same) {
      choose(row, visible, same.sec)
      return
    }
    const last = selectedPoint.value
    if (!(await save(row, [...points, hit.point]))) return
    const updated = map.display([...points, hit.point])
    const left =
      last?.id === row.track.id ? last.sec < hit.sec : visible.some((p) => p.sec < hit.sec)
    selectedPoint.value = { id: row.track.id, sec: hit.sec }
    if (visible.length) choose(row, updated, hit.sec, left)
    else {
      activate(row.track.id)
      message('splitFirst')
    }
  }
  return {
    disabled,
    command,
    beginRange: (id: string, pointer: PointerEvent) => {
      if (disabled.value) return
      activate(id)
      request.value = { id, pointer }
    },
    clock,
    request,
    consume,
    select,
    choose,
    edit,
    target,
    active,
    clear: (row: TimelineTrackLayout) => save(row, [])
  }
}
