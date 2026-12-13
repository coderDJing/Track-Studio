import { computed, ref, type Ref } from 'vue'
import type { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import type { MixtapeSampleClip } from '@shared/mixtapeSampleClips'
import { createTimelineBeatSeek } from './timelineBeatNavigation'
import { scrollTimelineViewportToPlayhead } from './timelineFollowPlayhead'
import { buildTransitionStops, adjacentTransitions } from './transitionNavigation'
import type { TimelineLayoutSnapshot, MixtapeTrack } from '@renderer/composables/mixtape/types'

type TimelineScrollHost = InstanceType<typeof OverlayScrollbarsComponent>

export type TimelineTransportNavigationDeps = {
  tracks: Ref<MixtapeTrack[]>
  sampleClips?: Readonly<Ref<MixtapeSampleClip[]>>
  timelineLayout: Ref<TimelineLayoutSnapshot>
  normalizedRenderZoom: Ref<number>
  timelineScrollRef: Ref<TimelineScrollHost | null>
  timelineScrollLeft: Ref<number>
  timelineViewportWidth: Ref<number>
  isTimelinePanning: Ref<boolean>
  isOverviewDragging: Ref<boolean>
  timelineDurationSec: Ref<number>
  playheadSec: Ref<number>
  playheadVisible: Ref<boolean>
  transportPlaying: Ref<boolean>
  transportDecoding: Ref<boolean>
  transportPreloading: Ref<boolean>
  clampNumber: (value: number, min: number, max: number) => number
  buildSequentialLayoutForZoom: (zoomValue: number) => TimelineLayoutSnapshot
  resolveRenderPxPerSec: (zoomValue: number) => number
  resolveTimelineDisplayX: (sec: number, pxPerSec: number, totalWidth: number) => number
  resolveTimelineSecByX: (x: number, pxPerSec: number) => number
  resolveTrackDurationSeconds: (track: MixtapeTrack) => number
  resolveTrackSourceDurationSeconds: (track: MixtapeTrack) => number
  resolveTransportDuration: () => number
  currentPlayheadSec: () => number
  syncTimelineScrollState: () => void
  stopTransport: () => void
  startTransportFrom: (sec: number, transitionStart?: number | null) => Promise<void>
}

export const createTimelineTransportNavigation = (deps: TimelineTransportNavigationDeps) => {
  const transitionStops = computed(() =>
    buildTransitionStops(
      deps.timelineLayout.value.layout,
      deps.resolveTrackDurationSeconds,
      deps.resolveTrackSourceDurationSeconds
    )
  )
  const selectedTransitionStart = ref<number | null>(null)
  const adjacent = computed(() =>
    adjacentTransitions(
      transitionStops.value,
      deps.playheadVisible.value ? deps.playheadSec.value : -Infinity,
      selectedTransitionStart.value
    )
  )
  let pendingPlayheadSec: number | null = null
  const followPlayheadRequested = ref(false)
  const followPlayheadSuspended = ref(false)
  const followPlayheadEnabled = computed(
    () => followPlayheadRequested.value && !followPlayheadSuspended.value
  )
  const suspendFollowPlayhead = () => {
    if (followPlayheadRequested.value) followPlayheadSuspended.value = true
  }
  const resumeFollowPlayhead = () => {
    followPlayheadSuspended.value = false
  }
  const clearPendingPlayhead = () => {
    pendingPlayheadSec = null
  }
  const getPendingPlayheadSec = () => pendingPlayheadSec

  const resolveTimelineViewportEl = () =>
    ((deps.timelineScrollRef.value?.osInstance()?.elements().viewport as HTMLElement | undefined) ||
      null) as HTMLElement | null

  const locateTrackOnTimeline = (trackId: string) => {
    const item = deps.timelineLayout.value.layout.find(({ track }) => track.id === trackId)
    if (!item) return false
    pendingPlayheadSec = null
    selectedTransitionStart.value = null
    deps.stopTransport()
    deps.playheadSec.value = item.startSec
    deps.playheadVisible.value = true
    const viewport = resolveTimelineViewportEl()
    if (viewport) {
      viewport
        .querySelector(`[data-mixtape-item-id="${CSS.escape(trackId)}"]`)
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      viewport.scrollLeft = Math.max(0, item.startX - 32)
      deps.syncTimelineScrollState()
    }
    return true
  }

  const isTimelineManualScrolling = () =>
    Boolean(deps.isTimelinePanning?.value || deps.isOverviewDragging?.value)

  const syncTimelineScrollByPlayhead = (timelineSec: number, reveal = false) => {
    if (!reveal && !followPlayheadEnabled.value) return
    if (isTimelineManualScrolling()) return
    const viewport = resolveTimelineViewportEl()
    if (
      !viewport ||
      (!reveal && viewport.closest('.timeline')?.getAttribute('data-envelope-editing') === 'true')
    )
      return
    const viewportWidth = Math.max(
      1,
      Number(viewport.clientWidth || deps.timelineViewportWidth.value || 0)
    )
    const layoutTotalWidth = Math.max(0, Number(deps.timelineLayout.value.totalWidth || 0))
    const pxPerSec = Math.max(0.0001, deps.resolveRenderPxPerSec(deps.normalizedRenderZoom.value))
    const playheadX = deps.clampNumber(
      deps.resolveTimelineDisplayX(timelineSec, pxPerSec, layoutTotalWidth),
      0,
      layoutTotalWidth
    )
    scrollTimelineViewportToPlayhead({
      viewport,
      viewportWidth,
      layoutTotalWidth,
      playheadX,
      syncScrollState: deps.syncTimelineScrollState
    })
  }

  const resolveTransportMinStartSec = () => {
    const snapshot = deps.buildSequentialLayoutForZoom(deps.normalizedRenderZoom.value)
    if (!snapshot.layout.length) return 0
    return snapshot.layout.reduce((minSec: number, item: { startSec: number }) => {
      const startSec = Number(item.startSec)
      if (!Number.isFinite(startSec)) return minSec
      return Math.min(minSec, startSec)
    }, 0)
  }

  const resolveTransportRestartSec = () => {
    const total = deps.resolveTransportDuration()
    if (!total) return 0
    const minStartSec = resolveTransportMinStartSec()
    if (deps.playheadSec.value >= total - 0.05) return minStartSec
    return deps.clampNumber(deps.playheadSec.value, minStartSec, total)
  }

  const resolveRulerSeekSec = (event: MouseEvent) => {
    const target = event.currentTarget as HTMLElement | null
    if (!target) return resolveTransportRestartSec()
    const rect = target.getBoundingClientRect()
    const rulerWidth = rect.width || 0
    if (!rulerWidth) return resolveTransportRestartSec()
    const localRatio = deps.clampNumber((event.clientX - rect.left) / rulerWidth, 0, 1)
    const pxPerSec = Math.max(0.0001, deps.resolveRenderPxPerSec(deps.normalizedRenderZoom.value))
    const totalWidth = Math.max(0, deps.timelineLayout.value.totalWidth)
    if (totalWidth <= 0) return 0
    const viewportWidth = Math.max(1, Number(deps.timelineViewportWidth.value) || rulerWidth)
    const maxScroll = Math.max(0, totalWidth - viewportWidth)
    const viewportStartX = deps.clampNumber(
      Number(deps.timelineScrollLeft.value) || 0,
      0,
      maxScroll
    )
    const targetX = deps.clampNumber(viewportStartX + localRatio * viewportWidth, 0, totalWidth)
    const totalSec = Math.max(0, deps.timelineDurationSec.value)
    const sec = deps.resolveTimelineSecByX(targetX, pxPerSec)
    if (!Number.isFinite(sec) || sec <= 0) return 0
    return deps.clampNumber(sec, 0, totalSec)
  }

  const seekByBeats = computed(() =>
    createTimelineBeatSeek(
      deps.timelineLayout.value.layout,
      deps.resolveTrackDurationSeconds,
      deps.resolveTrackSourceDurationSeconds
    )
  )

  const seekPlayhead = (sec: number, transition: number | null, reveal = true) => {
    const playing = deps.transportPlaying.value || deps.transportDecoding.value
    selectedTransitionStart.value = transition
    deps.playheadSec.value = sec
    if (reveal) {
      deps.playheadVisible.value = true
      syncTimelineScrollByPlayhead(sec, true)
    }
    if (playing && sec < deps.timelineDurationSec.value)
      void deps.startTransportFrom(sec, transition)
    else {
      if (playing) deps.stopTransport()
      pendingPlayheadSec = sec < deps.timelineDurationSec.value ? sec : null
    }
  }

  const transitionNavigation = {
    skipBars(bars: number) {
      if (
        (!deps.tracks.value.length && !deps.sampleClips?.value.length) ||
        deps.transportPreloading.value
      )
        return
      const start = resolveTransportMinStartSec()
      const from = deps.playheadVisible.value ? deps.currentPlayheadSec() : start
      const target = deps.clampNumber(
        seekByBeats.value(from, bars * 4),
        start,
        deps.timelineDurationSec.value
      )
      if (target !== from || !deps.playheadVisible.value) seekPlayhead(target, null)
    },
    canPrevious: computed(() => !!adjacent.value.previous && !deps.transportPreloading.value),
    canNext: computed(() => !!adjacent.value.next && !deps.transportPreloading.value),
    home: () => seekPlayhead(resolveTransportMinStartSec(), null),
    jump(direction: 'previous' | 'next', start?: number) {
      const target =
        start === undefined
          ? adjacent.value[direction]
          : transitionStops.value.find((s) => s.start === start)
      if (!target || deps.transportPreloading.value) return
      seekPlayhead(target.preview, target.start)
      return target.start
    }
  }

  const handleRulerSeek = (event: MouseEvent) => {
    if (event.button !== 0) return
    void deps.startTransportFrom(resolveRulerSeekSec(event))
  }

  const handleToggleFollowPlayhead = () => {
    followPlayheadRequested.value = !followPlayheadEnabled.value
    followPlayheadSuspended.value = false
    if (!followPlayheadEnabled.value) return
    const currentSec = deps.clampNumber(
      deps.playheadSec.value,
      0,
      Math.max(deps.resolveTransportDuration(), deps.timelineDurationSec.value)
    )
    syncTimelineScrollByPlayhead(currentSec)
  }

  return {
    selectedTransitionStart,
    followPlayheadEnabled,
    suspendFollowPlayhead,
    resumeFollowPlayhead,
    clearPendingPlayhead,
    getPendingPlayheadSec,
    locateTrackOnTimeline,
    syncTimelineScrollByPlayhead,
    resolveTransportMinStartSec,
    resolveTransportRestartSec,
    seekPlayhead,
    transitionNavigation,
    handleRulerSeek,
    handleToggleFollowPlayhead
  }
}
