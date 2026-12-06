import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { defaultMixtapeOrderOptions, moveMixtapeGroup } from '@shared/mixtapeHarmonicOrder'
import type { SetAutoOrderMode } from '@shared/setAutoOrder'
import type { ArrangementChanges, OrderClock } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '../useMixtape'
import type { MixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import {
  mixtapeGlobalTempoEnvelope,
  readMixtapeGlobalTempoSnapshot,
  applyMixtapeGlobalTempoSnapshot,
  mixtapeGlobalTempoSource,
  mixtapeGlobalTempoPhaseOffsetSec
} from './mixtapeGlobalTempoState'
import { reverseArrangementChange } from './arrangementMove'
import { useOrderTrackPreview } from './useOrderTrackPreview'
import { buildOrderPlaybackCues, orderTrackAt } from './orderPlayback'
import { harmonicTimelinePlan } from './harmonicTimelinePlan'

export function useHarmonicTimelineOrder(
  mix: ReturnType<typeof useMixtape>,
  editor: MixtapeGainEnvelopeEditor,
  busy: Ref<boolean>,
  notify: (s: string) => void
) {
  const visible = ref(false),
    mode = ref<SetAutoOrderMode | 'manual'>('steady'),
    manualIds = ref<string[] | null>(null)
  const parked = shallowRef<{
    id: string
    mode: typeof mode.value
    ids: string[] | null
    project: string
  } | null>(null)
  const focusEntrance = ref('')
  function parkForEntrance(id: string) {
    parked.value = {
      id,
      mode: mode.value,
      ids: manualIds.value,
      project: mix.mixtapePlaylistId.value
    }
    visible.value = false
  }
  function resumeFromEntrance() {
    const draft = parked.value
    if (!draft || draft.project !== mix.mixtapePlaylistId.value || !canOpen.value) return false
    parked.value = null
    mode.value = draft.mode
    manualIds.value = draft.ids
    focusEntrance.value = draft.id
    visible.value = true
    return true
  }
  const options = ref({ ...defaultMixtapeOrderOptions })
  const canOpen = computed(
    () =>
      !busy.value &&
      !mix.mixtapeItemsLoading.value &&
      !mix.outputRunning.value &&
      Boolean(mix.mixtapePlaylistId.value)
  )
  const available = computed(
    () =>
      canOpen.value &&
      !mix.mixtapeDropBusy.value &&
      !mix.bpmAnalysisActive.value &&
      !mix.sampleClips.busy.value &&
      !mix.sampleClips.failed.value &&
      mix.tracks.value.length >= 2
  )
  const grid = computed(() =>
    createMixtapeMasterGrid({
      points: mixtapeGlobalTempoEnvelope.value,
      phaseOffsetSec: mixtapeGlobalTempoPhaseOffsetSec.value,
      fallbackBpm: mix.tracks.value[0]?.bpm || 128
    })
  )
  const stored = ref<OrderClock | null>(null)
  watch(visible, async (open, _, onCleanup) => {
    stored.value = null
    if (!open) {
      manualIds.value = null
      focusEntrance.value = ''
      return
    }
    let current = true
    onCleanup(() => {
      current = false
    })
    try {
      const value: OrderClock = await window.electron.ipcRenderer.invoke(
        'mixtape:project:get-bpm-envelope',
        { playlistId: mix.mixtapePlaylistId.value }
      )
      if (current) stored.value = value
    } catch (error) {
      console.error('[mixtape] could not read order tempo', error)
      if (current) {
        visible.value = false
        notify(mix.t('mixtape.harmonicOrder.failed'))
      }
    }
  })
  const plan = computed(() => {
    if (!visible.value || !stored.value) return null
    const lanes = mix.laneTracks.value,
      items = lanes.flat()
    if (
      items.length !== mix.tracks.value.length ||
      items.some((i) => !mix.resolveTrackDurationSeconds(i.track))
    )
      return null
    return harmonicTimelinePlan(
      items,
      lanes.length,
      mode.value,
      grid.value,
      (t, start) =>
        mix.resolveTrackDurationSeconds(t.startSec === start ? t : { ...t, startSec: start }),
      manualIds.value,
      options.value
    )
  })
  watch(mix.mixtapePlaylistId, () => {
    parked.value = null
    visible.value = false
  })
  function selectTrack(id: string) {
    if (!mix.tracks.value.some((track) => track.id === id)) return
    const selection = mix.arrangementSelection
    if (selection.value.size !== 1 || !selection.value.has(id)) selection.value = new Set([id])
    mix.timelineViewport.value
      ?.querySelector(`[data-mixtape-item-id="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  function move(from: string, to: string) {
    if (!plan.value || !available.value || plan.value.staleOrder) return
    const result = moveMixtapeGroup(plan.value.rows, from, to)
    if (!result) return
    manualIds.value = result
    mode.value = 'manual'
  }
  async function commit() {
    const proposal = plan.value,
      project = mix.mixtapePlaylistId.value,
      signature = grid.value.signature
    if (!proposal?.changed || proposal.unsafeTempo || !available.value || !stored.value) return
    const live = readMixtapeGlobalTempoSnapshot()
    const source = mixtapeGlobalTempoSource.value
    const generated = source === 'generated' && proposal.orderChanged
    const change: ArrangementChanges = {
      ...proposal.change,
      orderClock: { before: stored.value, after: generated ? live : stored.value }
    }
    const updateClock = (undo: boolean) => {
      if (generated)
        applyMixtapeGlobalTempoSnapshot({
          playlistId: project,
          snapshot: live,
          source: undo ? 'generated' : 'persisted'
        })
    }
    const apply = async (change: ArrangementChanges, undo = false) => {
      if (
        !available.value ||
        project !== mix.mixtapePlaylistId.value ||
        grid.value.signature !== signature
      )
        return false
      busy.value = true
      try {
        await Promise.all([
          editor.flushPendingMixEnvelopePersist(),
          editor.flushPendingVolumeMutePersist()
        ])
        if (project !== mix.mixtapePlaylistId.value || grid.value.signature !== signature)
          return false
        mix.handleTransportStop()
        const ok = await mix.sampleClips.apply(change, () => updateClock(undo))
        if (!ok) {
          notify(mix.t('mixtape.harmonicOrder.failed'))
          return false
        }
        mix.clearTimelineLayoutCache()
        mix.updateTimelineWidth(false)
        mix.scheduleTimelineDraw()
        mix.scheduleFullPreRender()
        mix.scheduleWorkerPreRender()
        return true
      } finally {
        busy.value = false
      }
    }
    if (await apply(change)) {
      visible.value = false
      editor.pushExternalUndoStep(
        () => apply(reverseArrangementChange(change), true),
        () => apply(change)
      )
    }
  }
  const playbackCues = computed(() => {
    const scheduled = mix.transportSongSpans.value
    const songs = mix.laneTracks.value.flat().flatMap(({ track, laneIndex }) => {
      const span = scheduled.get(track.id)
      return span && mix.laneMonitor.isLaneAudible(laneIndex)
        ? [{ ...span, order: track.mixOrder }]
        : []
    })
    songs.sort((a, b) => a.start - b.start || a.order - b.order)
    return buildOrderPlaybackCues(songs)
  })
  const preview = useOrderTrackPreview(mix, visible, notify)
  watch(plan, (proposal) => {
    if (
      preview.activePitch.value &&
      !proposal?.rows.some(
        (row) => row.id === preview.activeId.value && row.pitchDelta === preview.activePitch.value
      )
    )
      preview.stop()
  })
  return {
    visible,
    mode,
    canOpen,
    available,
    plan,
    commit,
    busy,
    move,
    preview,
    parkForEntrance,
    resumeFromEntrance,
    focusEntrance,
    beatAt: (sec: number) =>
      sec < 0
        ? grid.value.mapSecToBeats(0) + (sec * grid.value.sampleBpmAtSec(0)) / 60
        : grid.value.mapSecToBeats(sec),
    selectTrack,
    playingId: computed(() =>
      visible.value && mix.transportPlaying.value
        ? orderTrackAt(playbackCues.value, mix.playheadSec.value)
        : null
    ),
    followPlayhead: mix.followPlayheadEnabled,
    options,
    tracks: mix.tracks,
    lastTrack: computed(() => {
      const items = mix.laneTracks.value.flat()
      if (!items.length) return undefined
      return items.reduce((last, item) =>
        item.startSec > last.startSec ||
        (item.startSec === last.startSec && item.track.mixOrder > last.track.mixOrder)
          ? item
          : last
      ).track
    }),
    playlistId: mix.mixtapePlaylistId,
    appendPickedTracks: mix.appendPickedTracks,
    selection: mix.arrangementSelection
  }
}
