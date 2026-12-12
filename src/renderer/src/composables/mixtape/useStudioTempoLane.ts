import { computed, ref, shallowRef, watch } from 'vue'
import {
  arrangementLayoutKey,
  arrangementTempoKey,
  type StudioTempoPreset
} from '@shared/mixtapeArrangement'
import { buildStudioTempoPlan, type StudioTempoPlan } from './mixtapeStudioTempo'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import { applyMixtapeGlobalTempoTargetsToTracks } from './mixtapeGlobalTempoModel'
import {
  mixtapeGlobalTempoSource,
  mixtapeGlobalTempoPlaylistId,
  mixtapeGlobalTempoEnvelope,
  mixtapeStudioTempoPreset,
  readMixtapeGlobalTempoSnapshot,
  applyMixtapeGlobalTempoSnapshot
} from './mixtapeGlobalTempoState'
import {
  tempoEditDuration,
  readTempoScale,
  type TempoScale,
  tempoPointPlan,
  setSongTempo
} from './studioTempoEdit'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { MixtapeBpmPoint, MixtapeProjectBpmEnvelopeSnapshot } from './types'

type TempoMenu = {
  x: number
  y: number
  sec: number
  index?: number
  points: MixtapeBpmPoint[]
}
export function useStudioTempoLane(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  notify: (text: string) => void
) {
  const busy = ui.projectGainBusy
  const disabled = computed(
    () =>
      busy.value ||
      mix.outputRunning.value ||
      ui.savingPositionLock.value ||
      mix.mixtapeItemsLoading.value ||
      !mix.tracks.value.length ||
      !mix.mixtapePlaylistId.value ||
      mixtapeGlobalTempoPlaylistId.value !== mix.mixtapePlaylistId.value ||
      mixtapeGlobalTempoEnvelope.value.length < 2
  )
  const menu = shallowRef<TempoMenu>()
  const mode = computed(
    () =>
      mixtapeStudioTempoPreset.value?.mode ??
      (mixtapeGlobalTempoEnvelope.value.some((p) => p.source === 'manual') ? 'manual' : 'glide')
  )
  const savedRange = ref<TempoScale>()
  const key = () => 'mixtape.studio.tempoScale.' + mix.mixtapePlaylistId.value
  watch(
    mix.mixtapePlaylistId,
    () => {
      menu.value = undefined
      const [a, b] = (localStorage.getItem(key()) ?? '').split(',').map(Number)
      savedRange.value = readTempoScale(a, b)
    },
    { immediate: true }
  )
  function setRange(value?: TempoScale) {
    savedRange.value = value
    if (value) localStorage.setItem(key(), value.minBpm + ',' + value.maxBpm)
    else localStorage.removeItem(key())
  }
  const scale = computed(() => {
    if (savedRange.value) return savedRange.value
    const bpms = mixtapeGlobalTempoEnvelope.value.map((p) => p.bpm)
    const min = bpms.length ? Math.min(...bpms) : 120,
      max = bpms.length ? Math.max(...bpms) : 136
    const padding = Math.max(4, (max - min) * 0.22)
    return { minBpm: Math.max(2, Math.floor(min - padding)), maxBpm: Math.ceil(max + padding) }
  })
  const duration = () =>
    Math.max(
      0,
      ...mix.tracks.value.map((t) => (t.startSec ?? 0) + mix.resolveTrackDurationSeconds(t))
    )
  function capture() {
    return {
      playlistId: mix.mixtapePlaylistId.value,
      source: mixtapeGlobalTempoSource.value,
      layout: arrangementLayoutKey(mix.tracks.value),
      duration: tempoEditDuration(mixtapeGlobalTempoEnvelope.value, duration()),
      plan: {
        snapshot: readMixtapeGlobalTempoSnapshot(),
        entries: mix.tracks.value.map((t) => ({ itemId: t.id, startSec: t.startSec ?? 0 }))
      }
    }
  }
  function show(
    plan: StudioTempoPlan,
    source: ReturnType<typeof capture>['source'],
    preview = false
  ) {
    applyMixtapeGlobalTempoSnapshot({
      playlistId: mix.mixtapePlaylistId.value,
      snapshot: { ...plan.snapshot, studioTempo: plan.snapshot.studioTempo ?? null },
      source
    })
    const starts = new Map(plan.entries.map((e) => [e.itemId, e.startSec]))
    mix.tracks.value = applyMixtapeGlobalTempoTargetsToTracks(
      mix.tracks.value.map((track) => ({
        ...track,
        startSec: starts.get(track.id) ?? track.startSec
      })),
      plan.snapshot.bpmEnvelope
    )
    if (preview) {
      mix.clearTimelineLayoutCache()
      mix.updateTimelineWidth(false)
      mix.scheduleTimelineDraw()
    } else mix.refreshMixtapeTrackDerivedUi()
  }
  function preview(origin: ReturnType<typeof capture>, points: MixtapeBpmPoint[]) {
    if (origin.playlistId === mix.mixtapePlaylistId.value)
      show(tempoPointPlan(origin.plan, points, origin.duration), 'user', true)
  }
  function cancel(origin: ReturnType<typeof capture>) {
    if (origin.playlistId === mix.mixtapePlaylistId.value) show(origin.plan, origin.source)
  }
  async function commit(
    origin: ReturnType<typeof capture>,
    plan: StudioTempoPlan,
    previewed = false
  ) {
    const { playlistId, plan: before, source } = origin
    if (playlistId !== mix.mixtapePlaylistId.value || disabled.value) {
      if (previewed) cancel(origin)
      return false
    }
    const failed = () => notify(mix.t('mixtape.masterBpmSaveFailed'))
    const mapping = (s: MixtapeProjectBpmEnvelopeSnapshot) =>
      createMixtapeMasterGrid({
        points: s.bpmEnvelope,
        fallbackBpm: s.bpmEnvelope[0]?.bpm || 128,
        phaseOffsetSec: s.gridPhaseOffsetSec
      })
    let expectedLayout = origin.layout
    async function write(from: StudioTempoPlan, to: StudioTempoPlan) {
      if (disabled.value || playlistId !== mix.mixtapePlaylistId.value) return false
      busy.value = true
      try {
        const stored: MixtapeProjectBpmEnvelopeSnapshot = await window.electron.ipcRenderer.invoke(
          'mixtape:project:get-bpm-envelope',
          { playlistId }
        )
        if (playlistId !== mix.mixtapePlaylistId.value) return false
        if (
          (stored.bpmEnvelope.length &&
            arrangementTempoKey(stored) !== arrangementTempoKey(from.snapshot)) ||
          JSON.stringify(stored.freeTempoPairs ?? []) !==
            JSON.stringify(from.snapshot.freeTempoPairs ?? [])
        ) {
          failed()
          return false
        }
        const starts = new Map(from.entries.map((e) => [e.itemId, e.startSec]))
        const entries = to.entries.filter((e) => e.startSec !== starts.get(e.itemId))
        const request = {
          playlistId,
          entries,
          expectedLayout,
          expectedTempo: arrangementTempoKey(stored),
          bpmEnvelope: to.snapshot.bpmEnvelope,
          bpmEnvelopeDurationSec: to.snapshot.bpmEnvelopeDurationSec,
          gridPhaseOffsetSec: to.snapshot.gridPhaseOffsetSec ?? 0,
          ...('studioTempo' in stored ? { studioTempo: to.snapshot.studioTempo ?? null } : {})
        }
        await window.electron.ipcRenderer.invoke('mixtape:project:save-tempo-edit', request)
        if (playlistId !== mix.mixtapePlaylistId.value) return false
        const playhead = mapping(to.snapshot).mapBeatsToSec(
          mapping(from.snapshot).mapSecToBeats(mix.playheadSec.value)
        )
        ui.audition.close()
        show(to, 'persisted')
        expectedLayout = arrangementLayoutKey(mix.tracks.value)
        if (mix.transportPlaying.value || mix.transportDecoding.value)
          void mix.startTransportFrom(playhead)
        else if (Math.abs(playhead - mix.playheadSec.value) > 0.0001)
          mix.transitionAudio.seek(playhead, false)
        return true
      } catch (error) {
        console.error('[mixtape] tempo lane save failed', error)
        failed()
        return false
      } finally {
        busy.value = false
      }
    }
    if (!(await write(before, plan))) {
      if (previewed && playlistId === mix.mixtapePlaylistId.value) show(before, source)
      return false
    }
    ui.pushExternalUndoStep(
      () => write(plan, before),
      () => write(before, plan)
    )
    return true
  }
  function edit(points: MixtapeBpmPoint[], origin = capture(), previewed = false) {
    return commit(origin, tempoPointPlan(origin.plan, points, origin.duration), previewed)
  }
  async function generate(preset: StudioTempoPreset) {
    if (disabled.value) return false
    const origin = capture()
    const plan = buildStudioTempoPlan({
      before: origin.plan.snapshot,
      tracks: mix.tracks.value,
      sourceDurationOf: mix.resolveTrackSourceDurationSeconds,
      preset
    })
    if (!plan) {
      notify(mix.t('mixtape.masterBpmSaveFailed'))
      return false
    }
    return commit(origin, plan)
  }
  const song = computed(() => {
    const target = menu.value
    if (!target) return
    const spans = mix.tracks.value
      .map((t) => ({
        track: t,
        start: t.startSec ?? 0,
        end: (t.startSec ?? 0) + mix.resolveTrackDurationSeconds(t)
      }))
      .sort((a, b) => a.start - b.start)
    let i = spans.length - 1
    while (i >= 0 && (spans[i].start > target.sec || spans[i].end + 0.0001 < target.sec)) i--
    const item = spans[i]
    if (!item) return
    const start = Math.max(item.start, spans[i - 1]?.end ?? 0),
      end = Math.min(item.end, spans[i + 1]?.start ?? Infinity)
    const original = item.track.gridBaseBpm ?? item.track.originalBpm ?? item.track.bpm
    if (!(end - start > 0.001) || !original) return
    return {
      name: item.track.title,
      original,
      set: (bpm: number) => edit(setSongTempo(target.points, start, end, bpm))
    }
  })
  return {
    disabled,
    menu,
    mode,
    scale,
    setRange,
    generate,
    edit,
    capture,
    preview,
    cancel,
    song
  }
}
export type StudioTempoLane = ReturnType<typeof useStudioTempoLane>
