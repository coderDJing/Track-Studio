import { retimeHandoffPreset } from './retimeHandoffPreset'
import { computed, type ComputedRef } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { TransitionDirectoryRow } from './transitionDirectory'
import { handoffTempo, type HandoffTempoMode } from './studioHandoffTempo'
import {
  hasFreeTempo,
  toggleFreeTempo,
  arrangementLayoutKey,
  arrangementTempoKey
} from '@shared/mixtapeArrangement'
import {
  applyMixtapeGlobalTempoSnapshot,
  readMixtapeGlobalTempoSnapshot,
  mixtapeGlobalTempoSource,
  mixtapeFreeTempoPairs
} from './mixtapeGlobalTempoState'
import { applyMixtapeGlobalTempoTargetsToTracks } from './mixtapeGlobalTempoModel'
import type { MixtapeProjectBpmEnvelopeSnapshot } from './types'

export function useHandoffTempo(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  active: ComputedRef<TransitionDirectoryRow | null>,
  rows: ComputedRef<TransitionDirectoryRow[]>,
  notify: (s: string) => void
) {
  function pairOf(row: TransitionDirectoryRow) {
    if (row.items.length !== 2 || row.items[1].startSec !== row.start) return
    return { outgoing: row.items[0].track.id, incoming: row.items[1].track.id }
  }
  function independent(row: TransitionDirectoryRow) {
    const pair = pairOf(row)
    return !!pair && hasFreeTempo(mixtapeFreeTempoPairs.value, pair)
  }
  const model = computed(() => {
    const row = active.value
    if (!row) return
    // Any new deck can shorten the interval, including one that did not overlap before this edit.
    const next = Math.min(
      Infinity,
      ...mix.laneTracks.value
        .flat()
        .filter(
          (i) => i.startSec >= row.end - 0.0001 && !row.items.some((x) => x.track.id === i.track.id)
        )
        .map((i) => i.startSec),
      ...rows.value.filter((r) => r.start >= row.end - 0.0001).map((r) => r.start)
    )
    const handoff = handoffTempo(
      row,
      readMixtapeGlobalTempoSnapshot(),
      next,
      mix.resolveTrackSourceDurationSeconds
    )
    return handoff && { ...handoff, nextBoundary: next, pair: pairOf(row), free: independent(row) }
  })
  async function apply(mode: HandoffTempoMode | 'sync', position?: number) {
    const row = active.value,
      live = model.value,
      project = mix.mixtapePlaylistId.value
    if (
      !row ||
      !live ||
      (mode === 'sync'
        ? !live.pair
        : live.free || live.same || (live.mode === mode && position === undefined)) ||
      ui.savingPositionLock.value ||
      ui.projectGainBusy.value ||
      mix.outputRunning.value
    )
      return
    const before = readMixtapeGlobalTempoSnapshot()
    const pair = mode === 'sync' ? live.pair : undefined
    const after =
      mode === 'sync' && pair
        ? { ...before, freeTempoPairs: toggleFreeTempo(before.freeTempoPairs ?? [], pair) }
        : mode !== 'sync'
          ? live.plan(mode, position)
          : undefined
    const fail = () => notify(mix.t('mixtape.studio.precision.tempoFailed'))
    if (!after) {
      notify(mix.t('mixtape.studio.precision.tempoSpace'))
      return
    }
    const automation = retimeHandoffPreset(
      row,
      before,
      after,
      live.nextBoundary,
      mix.resolveTrackSourceDurationSeconds
    )
    if (!automation) {
      notify(mix.t('mixtape.studio.precision.tempoCurve'))
      return
    }
    const reverse = automation.map((c) => ({ ...c, before: c.after, after: c.before }))
    const layout = arrangementLayoutKey(mix.tracks.value)
    // Old projects can have a generated clock with no saved envelope yet.
    const generated = mixtapeGlobalTempoSource.value === 'generated'
    let expected = generated ? undefined : arrangementTempoKey(before)
    async function write(
      from: MixtapeProjectBpmEnvelopeSnapshot,
      to: MixtapeProjectBpmEnvelopeSnapshot
    ) {
      const valid = () =>
        project === mix.mixtapePlaylistId.value &&
        layout === arrangementLayoutKey(mix.tracks.value) &&
        arrangementTempoKey(readMixtapeGlobalTempoSnapshot()) === arrangementTempoKey(from) &&
        JSON.stringify(mixtapeFreeTempoPairs.value) === JSON.stringify(from.freeTempoPairs ?? [])
      if (ui.projectGainBusy.value || mix.outputRunning.value || !valid()) return false
      ui.projectGainBusy.value = true
      try {
        await Promise.all([
          ui.envelopeEditor.flushPendingMixEnvelopePersist(),
          ui.envelopeEditor.flushPendingVolumeMutePersist()
        ])
        const stored: MixtapeProjectBpmEnvelopeSnapshot = await window.electron.ipcRenderer.invoke(
          'mixtape:project:get-bpm-envelope',
          { playlistId: project }
        )
        if (
          !valid() ||
          JSON.stringify(stored.freeTempoPairs ?? []) !==
            JSON.stringify(from.freeTempoPairs ?? []) ||
          (expected === undefined
            ? stored.bpmEnvelope.length > 0
            : arrangementTempoKey(stored) !== expected)
        ) {
          fail()
          return false
        }
        const looping =
          !!ui.audition.session.value &&
          ui.audition.playingOrStarting.value &&
          !ui.audition.session.value.trackOverrides
        const ids = row!.items.map((i) => i.track.id)
        const patches = to === before ? reverse : automation!
        await window.electron.ipcRenderer.invoke('mixtape:project:save-tempo-edit', {
          tempoPairEdit: pair
            ? { ...pair, free: hasFreeTempo(to.freeTempoPairs ?? [], pair) }
            : undefined,
          handoffAutomation: JSON.parse(JSON.stringify(patches)),
          playlistId: project,
          entries: [],
          restoreGeneratedTempo: generated && to === before,
          expectedLayout: layout,
          expectedTempo: arrangementTempoKey(stored),
          ...to,
          gridPhaseOffsetSec: to.gridPhaseOffsetSec ?? 0
        })
        if (project !== mix.mixtapePlaylistId.value) return false
        const position = mix.playheadSec.value,
          playing = mix.transportPlaying.value || mix.transportDecoding.value
        ui.audition.close()
        applyMixtapeGlobalTempoSnapshot({
          playlistId: project,
          snapshot: to,
          source: generated && to === before ? 'generated' : 'persisted'
        })
        const tracks = mix.tracks.value.map((track) => {
          const edits = patches.filter((c) => c.id === track.id)
          return edits.length
            ? { ...track, ...Object.fromEntries(edits.map((c) => [c.field, c.after])) }
            : track
        })
        mix.tracks.value = applyMixtapeGlobalTempoTargetsToTracks(tracks, to.bpmEnvelope)
        mix.refreshMixtapeTrackDerivedUi()
        mix.clearTimelineLayoutCache()
        mix.updateTimelineWidth(false)
        mix.scheduleTimelineDraw()
        expected = generated && to === before ? undefined : arrangementTempoKey(to)
        const next = rows.value.find(
          (r) => r.items.length === ids.length && r.items.every((it, i) => it.track.id === ids[i])
        )
        if (looping && next)
          ui.audition.open(next, (next.start + next.end) / 2, { fullLength: true })
        else if (playing) void mix.startTransportFrom(position)
        return true
      } catch {
        fail()
        return false
      } finally {
        ui.projectGainBusy.value = false
      }
    }
    if (await write(before, after))
      ui.pushExternalUndoStep(
        () => write(after, before),
        () => write(before, after)
      )
  }
  return { model, apply, independent }
}
