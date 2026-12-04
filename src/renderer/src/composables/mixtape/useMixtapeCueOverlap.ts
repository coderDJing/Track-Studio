import { computed, ref, watch, type Ref } from 'vue'
import { t } from '@renderer/utils/translate'
import confirmDialog from '@renderer/components/confirmDialog'
import { openMixtapeCueOverlapDialog } from '@renderer/components/mixtape/openMixtapeCueOverlapDialog'
import { arrangementTempoKey, arrangementLayoutKey } from '@shared/mixtapeArrangement'
import type { OrderClock } from '@shared/mixtapeSampleClips'
import type {
  MixtapeArrangementResult,
  MixtapeArrangementSnapshot
} from '@shared/mixtapeArrangement'
import {
  applyMixtapeGlobalTempoSnapshot,
  mixtapeGlobalTempoPlaylistId,
  mixtapeGlobalTempoSource,
  type MixtapeGlobalTempoSource,
  readMixtapeGlobalTempoSnapshot
} from './mixtapeGlobalTempoState'
import { applyMixtapeGlobalTempoTargetsToTracks } from './mixtapeGlobalTempoModel'
import { buildMixtapeCueOverlapPlan, type MixtapeCueOverlapSettings } from './mixtapeCueOverlap'
import type { MixtapeTrack } from './types'

type Options = {
  tracks: Ref<MixtapeTrack[]>
  playlistId: Ref<string>
  isBlocked: () => boolean
  resolveSourceDuration: (track: MixtapeTrack) => number
  pushUndo: (undo: () => Promise<boolean>, redo: () => Promise<boolean>) => void
  refresh: () => void
}

export const useMixtapeCueOverlap = (options: Options) => {
  const busy = ref(false),
    dialogOpen = ref(false)
  const projectRevision = ref(0)
  watch(
    options.playlistId,
    () => {
      projectRevision.value += 1
    },
    { flush: 'sync' }
  )
  const canOpen = computed(
    () =>
      options.tracks.value.length >= 2 &&
      mixtapeGlobalTempoPlaylistId.value === options.playlistId.value &&
      !busy.value &&
      !dialogOpen.value &&
      !options.isBlocked()
  )
  const buildPlan = (settings: MixtapeCueOverlapSettings) =>
    buildMixtapeCueOverlapPlan({
      tracks: options.tracks.value,
      settings,
      resolveSourceDuration: options.resolveSourceDuration
    })
  const applyToView = (
    playlistId: string,
    snapshot: MixtapeArrangementSnapshot,
    source: MixtapeGlobalTempoSource
  ) => {
    if (options.playlistId.value !== playlistId) return
    applyMixtapeGlobalTempoSnapshot({ playlistId, snapshot, source })
    const starts = new Map(snapshot.entries.map((entry) => [entry.itemId, entry.startSec]))
    options.tracks.value = applyMixtapeGlobalTempoTargetsToTracks(
      options.tracks.value.map((track) =>
        starts.has(track.id) ? { ...track, startSec: starts.get(track.id) } : track
      ),
      snapshot.bpmEnvelope
    )
    options.refresh()
  }
  const persist = async (
    playlistId: string,
    snapshot: MixtapeArrangementSnapshot,
    isCurrentProject: () => boolean,
    expectedLayout: string,
    expectedTempo: string,
    source: MixtapeGlobalTempoSource,
    restoreGeneratedTempo = false
  ) => {
    const result = (await window.electron.ipcRenderer.invoke('mixtape:project:apply-arrangement', {
      playlistId,
      ...snapshot,
      expectedLayout,
      expectedTempo,
      restoreGeneratedTempo
    })) as MixtapeArrangementResult
    if (!result?.snapshot || result.updated !== snapshot.entries.length)
      throw new Error('MIXTAPE_ARRANGEMENT_DATABASE')
    if (isCurrentProject()) applyToView(playlistId, result.snapshot, source)
  }
  const confirm = async (
    settings: MixtapeCueOverlapSettings,
    stored: OrderClock,
    playlistId: string,
    isCurrentProject: () => boolean
  ) => {
    if (busy.value || options.isBlocked() || !isCurrentProject())
      throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
    const plan = buildPlan(settings)
    if (!plan.valid) throw new Error('MIXTAPE_ARRANGEMENT_INVALID')
    const oldTempo = readMixtapeGlobalTempoSnapshot()
    const before: MixtapeArrangementSnapshot = {
      entries: options.tracks.value.map((track) => ({
        itemId: track.id,
        startSec: Number(track.startSec) || 0
      })),
      bpmEnvelope: oldTempo.bpmEnvelope,
      bpmEnvelopeDurationSec: oldTempo.bpmEnvelopeDurationSec,
      gridPhaseOffsetSec: oldTempo.gridPhaseOffsetSec || 0
    }
    if (before.bpmEnvelope.length < 2 || before.bpmEnvelopeDurationSec <= 0)
      throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
    busy.value = true
    try {
      const source = mixtapeGlobalTempoSource.value
      const oldKey = arrangementTempoKey(stored),
        newKey = arrangementTempoKey(plan.snapshot)
      if (stored.bpmEnvelope.length && oldKey !== arrangementTempoKey(before))
        throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
      const beforeLayout = arrangementLayoutKey(options.tracks.value)
      const positions = new Map(plan.snapshot.entries.map((e) => [e.itemId, e.startSec]))
      const afterLayout = arrangementLayoutKey(
        options.tracks.value.map((t) => ({ ...t, startSec: positions.get(t.id) }))
      )
      await persist(playlistId, plan.snapshot, isCurrentProject, beforeLayout, oldKey, 'user')
      if (!isCurrentProject()) return
      const replay = async (undo: boolean) => {
        if (busy.value || options.isBlocked() || !isCurrentProject()) return false
        busy.value = true
        try {
          const layout = undo ? afterLayout : beforeLayout
          if (
            arrangementLayoutKey(options.tracks.value) !== layout ||
            arrangementTempoKey(readMixtapeGlobalTempoSnapshot()) !==
              arrangementTempoKey(undo ? plan.snapshot : before)
          )
            throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
          await persist(
            playlistId,
            undo ? before : plan.snapshot,
            isCurrentProject,
            layout,
            undo ? newKey : oldKey,
            undo ? source : 'user',
            undo && !stored.bpmEnvelope.length
          )
          return isCurrentProject()
        } catch (error) {
          if (!isCurrentProject()) return false
          console.error('[mixtape] cue alignment history failed', error)
          await confirmDialog({
            title: t('common.error'),
            content: [
              t(
                String(error).includes('CHANGED')
                  ? 'mixtape.cueOverlapChanged'
                  : 'mixtape.cueOverlapFailed'
              )
            ],
            confirmShow: false
          })
          return false
        } finally {
          busy.value = false
        }
      }
      options.pushUndo(
        () => replay(true),
        () => replay(false)
      )
    } finally {
      busy.value = false
    }
  }
  const open = async () => {
    if (!canOpen.value) return
    const playlistId = options.playlistId.value
    const revision = projectRevision.value
    const isCurrentProject = () =>
      projectRevision.value === revision && mixtapeGlobalTempoPlaylistId.value === playlistId
    dialogOpen.value = true
    const initialBpm =
      Number(readMixtapeGlobalTempoSnapshot().bpmEnvelope[0]?.bpm) ||
      Number(options.tracks.value[0]?.bpm) ||
      128
    try {
      const stored: OrderClock = await window.electron.ipcRenderer.invoke(
        'mixtape:project:get-bpm-envelope',
        { playlistId }
      )
      if (!isCurrentProject()) return
      await openMixtapeCueOverlapDialog({
        initialBpm,
        buildPlan,
        isCurrentProject,
        confirm: (settings) => confirm(settings, stored, playlistId, isCurrentProject)
      })
    } catch (error) {
      if (!isCurrentProject()) return
      console.error('[mixtape] could not open cue alignment', error)
      await confirmDialog({
        title: t('common.error'),
        content: [t('mixtape.cueOverlapFailed')],
        confirmShow: false
      })
    } finally {
      dialogOpen.value = false
    }
  }
  return { canOpen, open, busy }
}
