import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import type { useMixtape } from '../useMixtape'
import { clubCraftMixPresetLanes, type ClubCraftMixPreset } from './clubCraftTransitionPresets'
import { buildClubCraftPresetEnvelope } from './clubCraftPresetEnvelope'
import { cloneEnvelope } from './gainEnvelopeEditing'
import { hasStudioStemAssets } from './mixtapeStudioStem'
import type { TransitionPair } from './transitionPresets'
import type { useMixtapePageUi } from './useMixtapePageUi'

const signature = (value: unknown) => JSON.stringify(value ?? [])

export function useStudioMixPresets(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  notify: (message: string) => void
) {
  const { envelopeEditor, projectGainBusy } = ui
  return async (
    preset: ClubCraftMixPreset,
    target: TransitionPair,
    transitionPresetKey: string
  ) => {
    if (
      projectGainBusy.value ||
      envelopeEditor.savingStemEdit.value ||
      envelopeEditor.isEnvelopeGestureActive.value ||
      mix.outputRunning.value
    )
      return
    const playlistId = mix.mixtapePlaylistId.value
    const items = mix.laneTracks.value.flat()
    const outgoing = items.find((item) => item.track.id === target.outgoing)
    const incoming = items.find((item) => item.track.id === target.incoming)
    if (!playlistId || !outgoing || !incoming) return
    if (
      preset === 'stemBlend' &&
      [outgoing, incoming].some(({ track }) => !hasStudioStemAssets(track))
    )
      return
    const changes: AutomationChange[] = []
    for (const lane of clubCraftMixPresetLanes(preset)) {
      const { track, startSec } = lane.side === 'outgoing' ? outgoing : incoming
      const duration = mix.resolveTrackDurationSeconds(track)
      const { field, base, after } = buildClubCraftPresetEnvelope({
        preset,
        lane,
        track,
        startSec,
        target,
        duration
      })
      const before = cloneEnvelope(track[field] ?? [])
      if (signature(base) !== signature(after)) changes.push({ id: track.id, field, before, after })
    }
    if (!changes.length) return

    async function save(batch: AutomationChange[]) {
      if (projectGainBusy.value || mix.mixtapePlaylistId.value !== playlistId) return false
      projectGainBusy.value = true
      try {
        await envelopeEditor.flushPendingMixEnvelopePersist()
        if (
          mix.mixtapePlaylistId.value !== playlistId ||
          batch.some((change) => {
            const track = mix.tracks.value.find(({ id }) => id === change.id)
            return !track || signature(track[change.field]) !== signature(change.before)
          })
        )
          return false
        await window.electron.ipcRenderer.invoke('mixtape:move-transition', {
          playlistId,
          changes: batch
        })
        if (mix.mixtapePlaylistId.value !== playlistId) return false
        for (const change of batch) {
          const track = mix.tracks.value.find(({ id }) => id === change.id)
          if (track)
            Object.assign(track, { [change.field]: change.after.length ? change.after : undefined })
        }
        return true
      } catch (error) {
        console.error('[mixtape] could not save transition preset', error)
        notify(mix.t('mixtape.studio.presetSaveFailed'))
        return false
      } finally {
        projectGainBusy.value = false
      }
    }
    if (await save(changes)) {
      const reversed = changes.map((entry) => ({
        ...entry,
        before: entry.after,
        after: entry.before
      }))
      envelopeEditor.pushExternalUndoStep(
        () => save(reversed),
        () => save(changes),
        transitionPresetKey
      )
    }
  }
}
