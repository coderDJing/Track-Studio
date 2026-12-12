import { computed, watch } from 'vue'
import type { HarmonyMode } from '@shared/mixtapeHarmony'
import { groupMixtapeSongs, moveMixtapeGroup } from '@shared/mixtapeHarmonicOrder'
import { lockedMixSpans } from '@shared/mixtapePositionLocks'
import type { ArrangementChanges, OrderClock } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import { reverseArrangementChange } from './arrangementMove'
import { harmonicTimelinePlan } from './harmonicTimelinePlan'
import { resolveDefaultGlobalBpmFromTracks } from './mixtapeGlobalTempoModel'
import { arrangementTempoKey } from '@shared/mixtapeArrangement'
import { createMixtapeMasterGrid } from './mixtapeMasterGrid'
import {
  applyMixtapeGlobalTempoSnapshot,
  mixtapeGlobalTempoPlaylistId,
  mixtapeFreeTempoPairs,
  mixtapeGlobalTempoSource,
  readMixtapeGlobalTempoSnapshot
} from './mixtapeGlobalTempoState'
import type { MixtapeProjectBpmEnvelopeSnapshot, MixtapeTrack } from './types'

export function useStudioTrackOrder(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  notify: (message: string) => void
) {
  const harmony = ui.trackPitch.harmony
  const setHarmony = (mode: HarmonyMode) => {
    harmony.value = mode
  }
  watch(mix.mixtapePlaylistId, () => {
    harmony.value = 'fuzzy'
  })
  const durationAt = (track: MixtapeTrack, startSec: number) =>
    mix.resolveTrackDurationSeconds(track.startSec === startSec ? track : { ...track, startSec })
  const rows = computed(() => {
    const songs = mix.laneTracks.value.flat().map((item) => ({
      item,
      id: item.track.id,
      start: item.startSec,
      end: item.startSec + durationAt(item.track, item.startSec),
      positionLockIds: item.track.positionLockIds
    }))
    songs.sort((a, b) => a.start - b.start || a.item.track.mixOrder - b.item.track.mixOrder)
    return groupMixtapeSongs(songs, lockedMixSpans(songs)).flatMap((group) =>
      group.map((song) => ({ ...song, group: group[0].id, linked: group.length > 1 }))
    )
  })
  const available = computed(
    () =>
      !!mix.mixtapePlaylistId.value &&
      mixtapeGlobalTempoPlaylistId.value === mix.mixtapePlaylistId.value &&
      !ui.projectGainBusy.value &&
      !ui.savingPositionLock.value &&
      !mix.mixtapeItemsLoading.value &&
      !mix.outputRunning.value &&
      !mix.mixtapeDropBusy.value &&
      !mix.bpmAnalysisActive.value &&
      !mix.sampleClips.busy.value &&
      !mix.sampleClips.failed.value &&
      rows.value.length === mix.tracks.value.length &&
      rows.value.length > 1 &&
      rows.value.every((row) => row.end > row.start)
  )
  async function move(from: string, to: string) {
    if (!available.value) return
    const ids = moveMixtapeGroup(rows.value, from, to)
    if (!ids) return
    return reorder(ids)
  }
  function reorder(ids: readonly string[]) {
    if (!available.value) return
    const project = mix.mixtapePlaylistId.value
    const live = readMixtapeGlobalTempoSnapshot()
    const grid = createMixtapeMasterGrid({
      points: live.bpmEnvelope,
      phaseOffsetSec: live.gridPhaseOffsetSec,
      fallbackBpm: resolveDefaultGlobalBpmFromTracks(mix.tracks.value)
    })
    const plan = harmonicTimelinePlan(
      mix.laneTracks.value.flat(),
      mix.laneIndices.value.length,
      'manual',
      grid,
      durationAt,
      ids
    )
    return commit(plan, project, live)
  }
  async function commit(
    plan: ReturnType<typeof harmonicTimelinePlan>,
    project: string,
    live: MixtapeProjectBpmEnvelopeSnapshot
  ) {
    if (!available.value || project !== mix.mixtapePlaylistId.value) return false
    if (plan.unsafeTempo) {
      notify(mix.t('mixtape.harmonicOrder.tempo'))
      return
    }
    if (!plan.changed || plan.staleOrder) return false
    const generated = mixtapeGlobalTempoSource.value === 'generated'
    const clockKey = arrangementTempoKey(live)
    const sameClock = () =>
      project === mix.mixtapePlaylistId.value &&
      arrangementTempoKey(readMixtapeGlobalTempoSnapshot()) === clockKey
    async function persist(change: ArrangementChanges, undo = false) {
      if (!sameClock() || mix.outputRunning.value) return false
      await Promise.all([
        ui.envelopeEditor.flushPendingMixEnvelopePersist(),
        ui.envelopeEditor.flushPendingVolumeMutePersist()
      ])
      if (!sameClock() || mix.outputRunning.value) return false
      if (
        change.tempoPairs &&
        JSON.stringify(mixtapeFreeTempoPairs.value) !== JSON.stringify(change.tempoPairs.before)
      )
        return false
      ui.audition.close()
      mix.handleTransportStop()
      const saved = await mix.sampleClips.apply(change, () => {
        if (generated)
          applyMixtapeGlobalTempoSnapshot({
            playlistId: project,
            snapshot: change.tempoPairs
              ? { ...live, freeTempoPairs: change.tempoPairs.after }
              : live,
            source: undo ? 'generated' : 'persisted'
          })
        else if (change.tempoPairs)
          mixtapeFreeTempoPairs.value = change.tempoPairs.after.map((pair) => ({ ...pair }))
      })
      if (project !== mix.mixtapePlaylistId.value) return false
      if (!saved) {
        notify(mix.t('mixtape.studio.orderFailed'))
        return false
      }
      mix.clearTimelineLayoutCache()
      mix.updateTimelineWidth(false)
      mix.scheduleTimelineDraw()
      mix.scheduleFullPreRender()
      mix.scheduleWorkerPreRender()
      return true
    }
    async function replay(change: ArrangementChanges, undo: boolean) {
      if (!available.value) return false
      ui.projectGainBusy.value = true
      try {
        return await persist(change, undo)
      } finally {
        ui.projectGainBusy.value = false
      }
    }
    ui.projectGainBusy.value = true
    try {
      const stored: OrderClock = await window.electron.ipcRenderer.invoke(
        'mixtape:project:get-bpm-envelope',
        { playlistId: project }
      )
      const change: ArrangementChanges = {
        ...plan.change,
        orderClock: { before: stored, after: generated ? live : stored }
      }
      if (await persist(change)) {
        ui.pushExternalUndoStep(
          () => replay(reverseArrangementChange(change), true),
          () => replay(change, false)
        )
        return true
      }
    } catch (error) {
      console.error('[mixtape] could not reorder project tracks', error)
      if (project === mix.mixtapePlaylistId.value) notify(mix.t('mixtape.studio.orderFailed'))
    } finally {
      ui.projectGainBusy.value = false
    }
  }
  return { rows, harmony, setHarmony, available, move, reorder, commit, locks: ui.trackEdits.locks }
}
