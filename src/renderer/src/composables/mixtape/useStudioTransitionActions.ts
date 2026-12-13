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
import {
  buildBatchTransitionClashResolutionChanges,
  buildTransitionClashResolutionChanges,
  detectTransitionClash,
  type ClashResolveMode
} from './studioTransitionClash'
import { createStudioTransitionLoopActions, type TransitionLoopSide } from './studioTransitionLoop'
import type { MixtapeEnvelopeParamId } from './types'

type UseStudioTransitionActionsOptions = {
  mix: ReturnType<typeof useMixtape>
  ui: ReturnType<typeof useMixtapePageUi>
  studioTransition: ComputedRef<TransitionDirectoryRow | undefined>
  studioRows: ComputedRef<TransitionDirectoryRow[]>
  activePresetKey: ComputedRef<string | undefined>
  presetBusy: Ref<boolean>
  isStudioPairLocked: (row?: TransitionDirectoryRow) => boolean
  selectStudioCurve: (param: MixtapeEnvelopeParamId) => void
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
  selectStudioCurve,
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

  return {
    toggleStudioTransitionLoop,
    resolveStudioTransitionClash,
    resolveAllStudioTransitionClashes,
    applyStudioPresetToAll
  }
}
