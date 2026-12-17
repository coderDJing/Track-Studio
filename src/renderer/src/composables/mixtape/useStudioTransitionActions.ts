import type { ComputedRef, Ref } from 'vue'
import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import {
  isDjFxMixPreset,
  isStemMixPreset,
  type ClubCraftMixPreset,
  type StudioTransitionPreset
} from './clubCraftTransitionPresets'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { TransitionPair } from './transitionPresets'
import type { OverlapFade, OverlapPreview } from './transitionLengthFade'
import type { StudioTransitionCategory } from './studioTransitionControls'
import type { TransitionPrescription } from './studioTransitionAdvisor'
import type { useHandoffTempo } from './useHandoffTempo'
import {
  buildBatchTransitionClashResolutionChanges,
  buildTransitionBassSwapChanges,
  buildTransitionClashResolutionChanges,
  detectTransitionBassClash,
  detectTransitionClash,
  type ClashResolveMode
} from './studioTransitionClash'
import { createStudioTransitionLoopActions, type TransitionLoopSide } from './studioTransitionLoop'
import { reverseArrangementChange } from './arrangementMove'
import { planCloseArrangementGaps } from './studioCloseGaps'
import { sampleClipLength, sampleSourceDuration } from './timelineSampleClips'
import { buildTransitionCurveMirrorChanges } from './studioTransitionMirror'
import type { MixtapeEnvelopeParamId } from './types'

type UseStudioTransitionActionsOptions = {
  mix: ReturnType<typeof useMixtape>
  ui: ReturnType<typeof useMixtapePageUi>
  studioTransition: ComputedRef<TransitionDirectoryRow | null | undefined>
  studioRows: ComputedRef<TransitionDirectoryRow[]>
  activePresetKey: ComputedRef<string | undefined>
  presetBusy: Ref<boolean>
  isStudioPairLocked: (row?: TransitionDirectoryRow) => boolean
  studioCategory: ComputedRef<StudioTransitionCategory>
  selectStudioCategory: (category: StudioTransitionCategory) => void
  selectStudioCurve: (param: MixtapeEnvelopeParamId) => void
  tempo: ReturnType<typeof useHandoffTempo>
  previewOverlap: (bars: number | null, fade: OverlapFade) => OverlapPreview
  applyOverlap: (bars: number | null, fade: OverlapFade) => Promise<unknown> | unknown
  applyStudioPreset: (preset: StudioTransitionPreset) => Promise<unknown> | unknown
  applyChanges: (changes: AutomationChange[], key?: string) => Promise<boolean | undefined>
  applyBuiltInToAll: (
    preset: ClubCraftMixPreset,
    targets: Array<{ pair: TransitionPair; key: string }>
  ) => Promise<number>
}

export function useStudioTransitionActions({
  mix,
  ui,
  studioTransition,
  studioRows,
  activePresetKey,
  presetBusy,
  isStudioPairLocked,
  studioCategory,
  selectStudioCategory,
  selectStudioCurve,
  tempo,
  previewOverlap,
  applyOverlap,
  applyStudioPreset,
  applyChanges,
  applyBuiltInToAll
}: UseStudioTransitionActionsOptions) {
  const transitionLoop = createStudioTransitionLoopActions(mix, ui)

  function toggleStudioTransitionLoop(side: TransitionLoopSide) {
    if (studioTransition.value) void transitionLoop.toggle(studioTransition.value, side, 4)
  }

  function resolveStudioTransitionClash(mode?: ClashResolveMode) {
    const row = studioTransition.value
    const key = activePresetKey.value
    if (!row || !key || presetBusy.value) return
    if (mode === 'bassSwap') {
      const bassClash = detectTransitionBassClash(row, mix.resolveTrackDurationSeconds)
      if (!bassClash || bassClash.resolved) return
      const changes = buildTransitionBassSwapChanges({
        row,
        durationOf: mix.resolveTrackDurationSeconds
      })
      if (!changes.length) return
      selectStudioCurve(bassClash.hasStems ? 'bass' : 'low')
      void applyChanges(changes, key)
      return
    }
    const clash = detectTransitionClash(
      row,
      mix.resolveTrackSourceDurationSeconds,
      mix.resolveTrackDurationSeconds
    )
    if (!clash) return
    const resolvedMode: ClashResolveMode = mode ?? (clash.hasStems ? 'vocalStem' : 'midCarve')
    const changes = buildTransitionClashResolutionChanges({
      row,
      clash,
      mode: resolvedMode,
      side: 'outgoing',
      durationOf: mix.resolveTrackDurationSeconds
    })
    if (!changes.length) return
    selectStudioCurve(resolvedMode === 'vocalStem' ? 'vocal' : 'mid')
    void applyChanges(changes, key)
  }

  function resolveAllStudioTransitionClashes() {
    if (presetBusy.value) return
    const changes = buildBatchTransitionClashResolutionChanges({
      rows: studioRows.value,
      sourceDurationOf: mix.resolveTrackSourceDurationSeconds,
      durationOf: mix.resolveTrackDurationSeconds
    })
    if (changes.length) void applyChanges(changes)
  }

  async function applyStudioPresetToAll(preset: StudioTransitionPreset) {
    if (presetBusy.value) return
    const targets: Array<{ pair: TransitionPair; key: string }> = []
    const playlistId = mix.mixtapePlaylistId.value
    for (const row of studioRows.value) {
      if (row.items.length !== 2 || isStudioPairLocked(row)) continue
      const target = ui.audition.resolveTarget(row, row.start + (row.end - row.start) / 2, true)
      if (!target?.pair) continue
      const rowKey = row.items.map((item) => item.track.id).join(':')
      targets.push({ pair: target.pair, key: `${playlistId}:${rowKey}` })
    }
    if (!targets.length) return
    if (preset === 'bassSwap' || isStemMixPreset(preset) || isDjFxMixPreset(preset)) {
      selectStudioCurve(
        preset === 'bassSwap' ? 'low' : isStemMixPreset(preset) ? 'drums' : 'volume'
      )
      const count = await applyBuiltInToAll(preset, targets)
      if (count > 0) {
        ui.showToast(
          mix.t('mixtape.studio.presetAppliedToAll', {
            preset: mix.t('mixtape.audition.' + preset),
            count
          })
        )
      }
      return
    }
    selectStudioCurve(preset === 'crossfade' ? 'volume' : preset)
    for (const entry of targets) {
      ui.applyTrackPreset(preset, entry.pair, entry.key)
    }
    ui.showToast(
      mix.t('mixtape.studio.presetAppliedToAll', {
        preset: mix.t('mixtape.audition.' + preset),
        count: targets.length
      })
    )
  }

  async function applyOverlapToAll(bars: number, fade: OverlapFade) {
    if (presetBusy.value || ui.savingPositionLock.value || mix.sampleClips.busy.value) return
    if (!Number.isSafeInteger(bars) || bars <= 0) return
    let applied = 0
    const rowIds = studioRows.value
      .filter((row) => row.items.length === 2 && !isStudioPairLocked(row))
      .map((row) => `${row.items[0].track.id}:${row.items[1].track.id}`)
    for (const pairKey of rowIds) {
      const currentRow = studioRows.value.find(
        (row) =>
          row.items.length === 2 && `${row.items[0].track.id}:${row.items[1].track.id}` === pairKey
      )
      if (!currentRow || isStudioPairLocked(currentRow)) continue
      const target = ui.audition.resolveTarget(
        currentRow,
        currentRow.start + (currentRow.end - currentRow.start) / 2,
        true
      )
      if (!target?.pair) continue
      const preview = ui.transitionResize.preview(bars, target.pair, fade)
      if (preview.reason) continue
      await ui.transitionResize.resize(bars, target.pair, 'auto', fade)
      applied += 1
    }
    if (applied > 0) {
      ui.showToast(mix.t('mixtape.studio.overlapAppliedToAll', { n: bars, count: applied }))
    }
  }

  async function closeArrangementGaps() {
    if (presetBusy.value || ui.savingPositionLock.value || mix.sampleClips.busy.value) return
    const layout = mix.laneTracks.value.flat().map((item) => ({
      track: item.track,
      startSec: item.startSec,
      endSec: item.startSec + mix.resolveTrackDurationSeconds(item.track)
    }))
    const trackById = new Map(mix.tracks.value.map((track) => [track.id, track]))
    const sampleSpans = mix.sampleClips.clips.value.flatMap((clip) => {
      const srcTrack = trackById.get(clip.trackId)
      const dur =
        clip.externalSource?.durationSec ??
        (srcTrack ? sampleSourceDuration(srcTrack, mix.resolveTrackDurationSeconds, clip) : 0)
      const len = sampleClipLength(clip, dur)
      return len > 0 ? [{ startSec: clip.startSec, endSec: clip.startSec + len }] : []
    })
    const plan = planCloseArrangementGaps(layout, {
      sampleSpans,
      rawClips: mix.sampleClips.rawClips.value
    })
    if (!plan) return
    const playlistId = mix.mixtapePlaylistId.value
    const forwardChange = plan.arrangementChange
    const backwardChange = reverseArrangementChange(forwardChange)
    const applyEntries = async (useAfter: boolean) => {
      if (mix.mixtapePlaylistId.value !== playlistId || mix.sampleClips.busy.value) return false
      const ok = await mix.sampleClips.apply(useAfter ? forwardChange : backwardChange)
      if (!ok || mix.mixtapePlaylistId.value !== playlistId) return false
      mix.clearTimelineLayoutCache()
      mix.updateTimelineWidth(false)
      mix.scheduleTimelineDraw()
      if (mix.transportPlaying.value || mix.transportDecoding.value) {
        void mix.startTransportFrom(mix.playheadSec.value)
      }
      return true
    }
    if (await applyEntries(true)) {
      ui.envelopeEditor.pushExternalUndoStep(
        () => applyEntries(false),
        () => applyEntries(true)
      )
      ui.showToast(
        mix.t('mixtape.studio.gapsClosed', {
          count: plan.gapCount,
          sec: plan.totalClosedSec.toFixed(1)
        })
      )
    }
  }

  async function toggleTrackMasterTempo(trackId: string) {
    if (presetBusy.value || ui.savingPositionLock.value || mix.sampleClips.busy.value) return
    const target = mix.tracks.value.find((t) => t.id === trackId)
    if (!target || target.fileMissing) return
    const before = target.masterTempo !== false
    const after = !before
    const playlistId = mix.mixtapePlaylistId.value
    const applyState = async (value: boolean) => {
      if (mix.mixtapePlaylistId.value !== playlistId) return false
      await window.electron.ipcRenderer.invoke('mixtape:update-track-start-sec', {
        entries: [{ itemId: trackId, masterTempo: value }]
      })
      if (mix.mixtapePlaylistId.value !== playlistId) return false
      mix.tracks.value = mix.tracks.value.map((track) =>
        track.id === trackId ? { ...track, masterTempo: value } : track
      )
      if (mix.transportPlaying.value || mix.transportDecoding.value) {
        void mix.startTransportFrom(mix.playheadSec.value)
      }
      return true
    }
    if (await applyState(after)) {
      ui.envelopeEditor.pushExternalUndoStep(
        () => applyState(before),
        () => applyState(after)
      )
      ui.showToast(
        mix.t(after ? 'mixtape.studio.keyLockEnabled' : 'mixtape.studio.keyLockDisabled')
      )
    }
  }

  async function addQuickTrackLoop(trackId: string, bars: number) {
    const ok = await transitionLoop.addQuickLoop(trackId, bars)
    if (ok) {
      ui.showToast(mix.t('mixtape.studio.quickLoopAdded', { n: bars }))
    }
  }

  async function clearTrackLoops(trackId: string) {
    const ok = await transitionLoop.clearTrackLoops(trackId)
    if (ok) {
      ui.showToast(mix.t('mixtape.studio.trackLoopsCleared'))
    }
  }

  async function clearTrackMutes(trackId: string) {
    if (presetBusy.value || ui.savingPositionLock.value || mix.sampleClips.busy.value) return
    const target = mix.tracks.value.find((t) => t.id === trackId)
    if (!target || !target.volumeMuteSegments?.length) return
    const before = target.volumeMuteSegments.map((s) => ({
      startSec: s.startSec,
      endSec: s.endSec
    }))
    const playlistId = mix.mixtapePlaylistId.value
    const applyMutes = async (segments: Array<{ startSec: number; endSec: number }>) => {
      if (mix.mixtapePlaylistId.value !== playlistId) return false
      await window.electron.ipcRenderer.invoke('mixtape:update-volume-mute-segments', {
        entries: [{ itemId: trackId, segments }]
      })
      if (mix.mixtapePlaylistId.value !== playlistId) return false
      mix.tracks.value = mix.tracks.value.map((track) =>
        track.id === trackId
          ? { ...track, volumeMuteSegments: segments.length ? segments : undefined }
          : track
      )
      mix.scheduleTimelineDraw()
      if (mix.transportPlaying.value || mix.transportDecoding.value) {
        void mix.startTransportFrom(mix.playheadSec.value)
      }
      return true
    }
    if (await applyMutes([])) {
      ui.envelopeEditor.pushExternalUndoStep(
        () => applyMutes(before),
        () => applyMutes([])
      )
      ui.showToast(mix.t('mixtape.studio.trackMutesCleared'))
    }
  }

  function mirrorStudioTransitionCurve(param: MixtapeEnvelopeParamId) {
    const row = studioTransition.value
    const key = activePresetKey.value
    if (!row || !key || presetBusy.value || isStudioPairLocked(row)) return
    const changes = buildTransitionCurveMirrorChanges(row, param, mix.resolveTrackDurationSeconds)
    if (!changes.length) return
    void applyChanges(changes, key)
    ui.showToast(mix.t('mixtape.studio.curveMirrored'))
  }

  async function batchSetMasterTempo(trackIds: string[], enabled: boolean) {
    if (presetBusy.value || ui.savingPositionLock.value || mix.sampleClips.busy.value) return
    const idSet = new Set(trackIds)
    const targets = mix.tracks.value.filter(
      (t) => idSet.has(t.id) && !t.fileMissing && (t.masterTempo !== false) !== enabled
    )
    if (!targets.length) return
    const playlistId = mix.mixtapePlaylistId.value
    const beforeMap = new Map(targets.map((t) => [t.id, t.masterTempo !== false]))
    const applyBatch = async (useAfter: boolean) => {
      if (mix.mixtapePlaylistId.value !== playlistId) return false
      await window.electron.ipcRenderer.invoke('mixtape:update-track-start-sec', {
        entries: targets.map((t) => ({
          itemId: t.id,
          masterTempo: useAfter ? enabled : (beforeMap.get(t.id) ?? true)
        }))
      })
      if (mix.mixtapePlaylistId.value !== playlistId) return false
      mix.tracks.value = mix.tracks.value.map((track) =>
        beforeMap.has(track.id)
          ? { ...track, masterTempo: useAfter ? enabled : (beforeMap.get(track.id) ?? true) }
          : track
      )
      if (mix.transportPlaying.value || mix.transportDecoding.value) {
        void mix.startTransportFrom(mix.playheadSec.value)
      }
      return true
    }
    if (await applyBatch(true)) {
      ui.envelopeEditor.pushExternalUndoStep(
        () => applyBatch(false),
        () => applyBatch(true)
      )
      ui.showToast(
        mix.t(
          enabled ? 'mixtape.studio.batchKeyLockOnDone' : 'mixtape.studio.batchKeyLockOffDone',
          {
            count: targets.length
          }
        )
      )
    }
  }

  async function batchClearTrackLoops(trackIds: string[]) {
    let cleared = 0
    for (const id of trackIds) {
      if (await transitionLoop.clearTrackLoops(id)) cleared += 1
    }
    if (cleared > 0) {
      ui.showToast(mix.t('mixtape.studio.batchLoopsCleared', { count: cleared }))
    }
  }

  async function batchClearTrackMutes(trackIds: string[]) {
    if (presetBusy.value || ui.savingPositionLock.value || mix.sampleClips.busy.value) return
    const idSet = new Set(trackIds)
    const targets = mix.tracks.value.filter(
      (t) => idSet.has(t.id) && (t.volumeMuteSegments?.length ?? 0) > 0
    )
    if (!targets.length) return
    const playlistId = mix.mixtapePlaylistId.value
    const beforeMap = new Map(
      targets.map((t) => [
        t.id,
        (t.volumeMuteSegments ?? []).map((s) => ({ startSec: s.startSec, endSec: s.endSec }))
      ])
    )
    const applyBatch = async (clear: boolean) => {
      if (mix.mixtapePlaylistId.value !== playlistId) return false
      await window.electron.ipcRenderer.invoke('mixtape:update-volume-mute-segments', {
        entries: targets.map((t) => ({
          itemId: t.id,
          segments: clear ? [] : (beforeMap.get(t.id) ?? [])
        }))
      })
      if (mix.mixtapePlaylistId.value !== playlistId) return false
      mix.tracks.value = mix.tracks.value.map((track) => {
        if (!beforeMap.has(track.id)) return track
        const next = clear ? [] : (beforeMap.get(track.id) ?? [])
        return { ...track, volumeMuteSegments: next.length ? next : undefined }
      })
      mix.scheduleTimelineDraw()
      if (mix.transportPlaying.value || mix.transportDecoding.value) {
        void mix.startTransportFrom(mix.playheadSec.value)
      }
      return true
    }
    if (await applyBatch(true)) {
      ui.envelopeEditor.pushExternalUndoStep(
        () => applyBatch(false),
        () => applyBatch(true)
      )
      ui.showToast(mix.t('mixtape.studio.batchMutesCleared', { count: targets.length }))
    }
  }

  async function applyStudioAdvisorPrescription(
    rec: TransitionPrescription,
    presetOnly: boolean
  ): Promise<boolean> {
    const row = studioTransition.value
    if (!row || presetBusy.value || ui.savingPositionLock.value || isStudioPairLocked(row)) {
      return false
    }
    if (studioCategory.value !== rec.category) selectStudioCategory(rec.category)
    if (!presetOnly) {
      if (rec.releaseSync && !tempo.independent(row) && tempo.model.value?.pair) {
        await tempo.apply('sync')
      }
      if (!previewOverlap(rec.bars, 'keep').reason) {
        await applyOverlap(rec.bars, 'keep')
      }
    }
    await applyStudioPreset(rec.preset)
    return true
  }

  async function applyStudioGenreBridge(spinback = false) {
    const applied = await applyStudioAdvisorPrescription(
      {
        preset: spinback ? 'backspinEcho' : 'brakeStop',
        category: 'curves',
        bars: 2,
        reason: 'extremeBpmBridge',
        releaseSync: true
      },
      false
    )
    if (applied) {
      ui.showToast(
        mix.t(
          spinback
            ? 'mixtape.studio.advisor.genreBridgeSpinbackApplied'
            : 'mixtape.studio.advisor.genreBridgeApplied'
        )
      )
    }
  }

  return {
    toggleStudioTransitionLoop,
    resolveStudioTransitionClash,
    resolveAllStudioTransitionClashes,
    applyStudioPresetToAll,
    applyOverlapToAll,
    closeArrangementGaps,
    toggleTrackMasterTempo,
    addQuickTrackLoop,
    clearTrackLoops,
    clearTrackMutes,
    mirrorStudioTransitionCurve,
    batchSetMasterTempo,
    batchClearTrackLoops,
    batchClearTrackMutes,
    applyStudioAdvisorPrescription,
    applyStudioGenreBridge
  }
}
