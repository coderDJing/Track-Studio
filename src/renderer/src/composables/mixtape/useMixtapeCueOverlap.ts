import { computed, ref, watch, type Ref } from 'vue'
import { t } from '@renderer/utils/translate'
import confirmDialog from '@renderer/components/confirmDialog'
import { openMixtapeCueOverlapDialog } from '@renderer/components/mixtape/openMixtapeCueOverlapDialog'
import { arrangementTempoKey, arrangementLayoutKey } from '@shared/mixtapeArrangement'
import type { OrderClock } from '@shared/mixtapeSampleClips'
import { applyInitialFx } from '@shared/mixtapeStudioInitialFx'
import {
  isStudioInitialEnvelopeField,
  studioInitialEnvelopeKey,
  type StudioInitialAutomation
} from '@shared/mixtapeStudioInitialAutomation'
import type {
  MixtapeArrangementEntry,
  MixtapeArrangementResult,
  MixtapeArrangementSnapshot,
  StudioTempoPreset
} from '@shared/mixtapeArrangement'
import {
  applyMixtapeGlobalTempoSnapshot,
  mixtapeGlobalTempoPlaylistId,
  mixtapeGlobalTempoSource,
  type MixtapeGlobalTempoSource,
  readMixtapeGlobalTempoSnapshot
} from './mixtapeGlobalTempoState'
import { applyMixtapeGlobalTempoTargetsToTracks } from './mixtapeGlobalTempoModel'
import type { StudioMixMonitor } from './useStudioMixPreview'
import { buildStudioMixPlan } from './studioMixPlan'
import { buildMixtapeCueOverlapPlan, type MixtapeCueOverlapSettings } from './mixtapeCueOverlap'
import type { MixtapeTrack } from './types'

type StoredTempoSnapshot = OrderClock & {
  studioTempo?: StudioTempoPreset | null
}

type Options = {
  audio?: StudioMixMonitor['audio']
  tracks: Ref<MixtapeTrack[]>
  playlistId: Ref<string>
  isBlocked: () => boolean
  resolveSourceDuration: (track: MixtapeTrack) => number
  protectedIds?: () => ReadonlySet<string>
  flushPending?: () => Promise<void>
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
  const buildPlan = (settings: MixtapeCueOverlapSettings, studio?: boolean) =>
    settings.mix && studio
      ? buildStudioMixPlan({
          tracks: options.tracks.value,
          settings: settings.mix,
          resolveSourceDuration: options.resolveSourceDuration,
          protectedIds: options.protectedIds?.(),
          tempo: readMixtapeGlobalTempoSnapshot()
        })
      : buildMixtapeCueOverlapPlan({
          tracks: options.tracks.value,
          settings,
          resolveSourceDuration: options.resolveSourceDuration,
          studio,
          protectedIds: options.protectedIds?.()
        })
  const plannedTracks = (snapshot: MixtapeArrangementSnapshot) => {
    const entriesById = new Map(snapshot.entries.map((entry) => [entry.itemId, entry]))
    return applyMixtapeGlobalTempoTargetsToTracks(
      options.tracks.value.map((track) => {
        const entry = entriesById.get(track.id)
        if (!entry) return track
        const next: MixtapeTrack = { ...track, startSec: entry.startSec }
        if (entry.studioSourceWindow !== undefined) {
          if (entry.studioSourceWindow === null) delete next.studioSourceWindow
          else next.studioSourceWindow = { ...entry.studioSourceWindow }
        }
        if (entry.initialFx) applyInitialFx(next, entry.initialFx)
        if (entry.initialAutomation) {
          const keys = { ...next.studioInitialEnvelopeKeys }
          for (const [field, patch] of Object.entries(entry.initialAutomation)) {
            if (!isStudioInitialEnvelopeField(field) || !patch) continue
            if (patch.after.length > 0) next[field] = patch.after.map((point) => ({ ...point }))
            else delete next[field]
            if (patch.afterKey === null) delete keys[field]
            else if (typeof patch.afterKey === 'string') keys[field] = patch.afterKey
            else if (patch.after.length > 0) keys[field] = studioInitialEnvelopeKey(patch.after)
            else delete keys[field]
          }
          if (Object.keys(keys).length > 0) next.studioInitialEnvelopeKeys = keys
          else delete next.studioInitialEnvelopeKeys
        }
        return next
      }),
      snapshot.bpmEnvelope
    )
  }
  const applyToView = (
    playlistId: string,
    snapshot: MixtapeArrangementSnapshot,
    source: MixtapeGlobalTempoSource
  ) => {
    if (options.playlistId.value !== playlistId) return
    applyMixtapeGlobalTempoSnapshot({ playlistId, snapshot, source })
    options.tracks.value = plannedTracks(snapshot)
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
    stored: StoredTempoSnapshot,
    playlistId: string,
    isCurrentProject: () => boolean
  ) => {
    if (busy.value || options.isBlocked() || !isCurrentProject())
      throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
    const isStudio = 'studioTempo' in stored
    if (settings.mix && !isStudio) throw new Error('MIXTAPE_ARRANGEMENT_CHANGED')
    const plan = buildPlan(settings, isStudio)
    if (!plan.valid) throw new Error('MIXTAPE_ARRANGEMENT_INVALID')
    const oldTempo = readMixtapeGlobalTempoSnapshot()
    const plannedById = new Map(plan.snapshot.entries.map((entry) => [entry.itemId, entry]))
    const before: MixtapeArrangementSnapshot = {
      entries: options.tracks.value.map((track): MixtapeArrangementEntry => {
        const planned = plannedById.get(track.id)
        const reverseAutomation: StudioInitialAutomation = {}
        if (planned?.initialAutomation) {
          for (const [field, patch] of Object.entries(planned.initialAutomation)) {
            if (!isStudioInitialEnvelopeField(field) || !patch) continue
            reverseAutomation[field] = {
              before: patch.after.map((point) => ({ ...point })),
              after: (track[field] ?? []).map((point) => ({ ...point })),
              afterKey: track.studioInitialEnvelopeKeys?.[field] ?? null
            }
          }
        }
        return {
          itemId: track.id,
          startSec: Number(track.startSec) || 0,
          ...(planned?.initialFx && {
            initialFx: {
              incomingId: planned.initialFx.incomingId,
              before: planned.initialFx.after,
              after: planned.initialFx.before
            }
          }),
          ...(planned?.studioSourceWindow !== undefined
            ? {
                studioSourceWindow: track.studioSourceWindow
                  ? { ...track.studioSourceWindow }
                  : null
              }
            : {}),
          ...(Object.keys(reverseAutomation).length > 0
            ? { initialAutomation: reverseAutomation }
            : {})
        }
      }),
      bpmEnvelope: oldTempo.bpmEnvelope,
      bpmEnvelopeDurationSec: oldTempo.bpmEnvelopeDurationSec,
      gridPhaseOffsetSec: oldTempo.gridPhaseOffsetSec || 0,
      ...(isStudio && !plan.hasLocks && !settings.mix
        ? { studioTempo: stored.studioTempo ?? null }
        : {})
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
  const open = async (automatic = false) => {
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
      await options.flushPending?.()
      if (!isCurrentProject()) return
      const stored: StoredTempoSnapshot = await window.electron.ipcRenderer.invoke(
        'mixtape:project:get-bpm-envelope',
        { playlistId }
      )
      if (!isCurrentProject()) return
      const isStudio = 'studioTempo' in stored
      await openMixtapeCueOverlapDialog({
        automatic: automatic && isStudio,
        monitor:
          automatic && isStudio && options.audio
            ? { audio: options.audio, tracks: plannedTracks }
            : undefined,
        initialBpm,
        buildPlan: (settings) => buildPlan(settings, isStudio),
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
