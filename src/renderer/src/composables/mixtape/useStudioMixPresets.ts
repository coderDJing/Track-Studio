import { applyPairFxSet, pairFxSet, type StudioFxSetChange } from '@shared/mixtapeStudioFxSet'
import type { AutomationChange } from '@shared/mixtapeTransitionMove'
import type { useMixtape } from '../useMixtape'
import {
  clubCraftMixPresetFx,
  clubCraftMixPresetLanes,
  isStemMixPreset,
  type ClubCraftMixPreset
} from './clubCraftTransitionPresets'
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
  async function applyBuiltIn(
    preset: ClubCraftMixPreset,
    target: TransitionPair,
    transitionPresetKey: string
  ) {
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
      isStemMixPreset(preset) &&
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
    const fxPreset = clubCraftMixPresetFx(preset)
    let effects: StudioFxSetChange | undefined
    if (fxPreset) {
      const before = pairFxSet(outgoing.track, incoming.track.id)
      const after = { ...fxPreset, ...(before.keyChange && { keyChange: before.keyChange }) }
      if (signature(before) !== signature(after)) {
        effects = { outgoingId: outgoing.track.id, incomingId: incoming.track.id, before, after }
      }
    }
    await applyChanges(changes, transitionPresetKey, effects)
  }
  async function applyChanges(
    changes: AutomationChange[],
    transitionPresetKey?: string,
    effects?: StudioFxSetChange
  ) {
    if (
      (!changes.length && !effects) ||
      mix.outputRunning.value ||
      envelopeEditor.isEnvelopeGestureActive.value
    )
      return
    const playlistId = mix.mixtapePlaylistId.value

    async function save(batch: AutomationChange[], fx?: StudioFxSetChange, reportFailure = true) {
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
        if (fx) {
          const { outgoingId, incomingId, before, after } = fx
          const outgoing = mix.tracks.value.find((t) => t.id === outgoingId)
          if (!outgoing || signature(pairFxSet(outgoing, incomingId)) !== signature(before))
            throw Error('MIXTAPE_STUDIO_TRANSITION_EFFECT_CHANGED')
          const saved = await window.electron.ipcRenderer.invoke('mixtape:studio-transition-fx', {
            playlistId,
            outgoingId,
            incomingId,
            before: before.effects,
            beforeKey: before.keyChange ?? null,
            afterKey: after.keyChange ?? null,
            beforeRanges: before.ranges,
            after: after.effects,
            afterRanges: after.ranges,
            automation: batch
          })
          if (!saved) throw Error('MIXTAPE_STUDIO_TRANSITION_EFFECT_CHANGED')
          if (mix.mixtapePlaylistId.value !== playlistId) return false
          const current = mix.tracks.value.find((t) => t.id === outgoingId)
          if (current) applyPairFxSet(current, incomingId, after)
        } else {
          await window.electron.ipcRenderer.invoke('mixtape:move-transition', {
            playlistId,
            changes: batch
          })
        }
        if (mix.mixtapePlaylistId.value !== playlistId) return false
        for (const change of batch) {
          const track = mix.tracks.value.find(({ id }) => id === change.id)
          if (track)
            Object.assign(track, { [change.field]: change.after.length ? change.after : undefined })
        }
        if (transitionPresetKey && (mix.transportPlaying.value || mix.transportDecoding.value))
          void mix.startTransportFrom(mix.playheadSec.value)
        return true
      } catch (error) {
        console.error('[mixtape] could not save transition preset', error)
        if (reportFailure)
          notify(
            mix.t(
              transitionPresetKey ? 'mixtape.studio.presetSaveFailed' : 'mixtape.studio.recordError'
            )
          )
        return false
      } finally {
        projectGainBusy.value = false
      }
    }
    if (await save(changes, effects, !!transitionPresetKey)) {
      const reversedFx = effects && { ...effects, before: effects.after, after: effects.before }
      const reversed = changes.map((entry) => ({
        ...entry,
        before: entry.after,
        after: entry.before
      }))
      envelopeEditor.pushExternalUndoStep(
        () => save(reversed, reversedFx),
        () => save(changes, effects),
        transitionPresetKey
      )
      return true
    }
    return false
  }
  async function toggleStemMute(
    stem: 'drums' | 'bass' | 'inst' | 'vocal',
    side: 'outgoing' | 'incoming',
    mute: boolean,
    target: TransitionPair,
    transitionPresetKey: string
  ) {
    if (
      projectGainBusy.value ||
      envelopeEditor.savingStemEdit.value ||
      envelopeEditor.isEnvelopeGestureActive.value ||
      mix.outputRunning.value
    )
      return
    const playlistId = mix.mixtapePlaylistId.value
    const items = mix.laneTracks.value.flat()
    const item = items.find((entry) => entry.track.id === target[side])
    if (!playlistId || !item || !hasStudioStemAssets(item.track)) return
    const duration = mix.resolveTrackDurationSeconds(item.track)
    const { field, base, after } = buildClubCraftPresetEnvelope({
      preset: 'stemFull',
      lane: { param: stem, side, points: [[0, mute ? 0 : 1]] },
      track: item.track,
      startSec: item.startSec,
      target,
      duration
    })
    const before = cloneEnvelope(item.track[field] ?? [])
    if (signature(base) === signature(after)) return
    await applyChanges([{ id: item.track.id, field, before, after }], transitionPresetKey)
  }
  async function applyBuiltInToAll(
    preset: ClubCraftMixPreset,
    targets: Array<{ pair: TransitionPair; key: string }>
  ) {
    if (
      !targets.length ||
      projectGainBusy.value ||
      envelopeEditor.savingStemEdit.value ||
      envelopeEditor.isEnvelopeGestureActive.value ||
      mix.outputRunning.value
    )
      return 0
    const fxPreset = clubCraftMixPresetFx(preset)
    if (fxPreset) {
      let applied = 0
      for (const entry of targets) {
        await applyBuiltIn(preset, entry.pair, entry.key)
        applied += 1
      }
      return applied
    }
    const items = mix.laneTracks.value.flat()
    const itemsById = new Map(items.map((item) => [item.track.id, item]))
    const workingFields = new Map<
      string,
      {
        trackId: string
        field: AutomationChange['field']
        before: AutomationChange['before']
        after: AutomationChange['after']
      }
    >()
    const workingTrackCopy = new Map<string, (typeof items)[number]['track']>()
    const getTrack = (id: string) => {
      const existing = workingTrackCopy.get(id)
      if (existing) return existing
      const source = itemsById.get(id)?.track
      if (!source) return undefined
      const copy = { ...source }
      workingTrackCopy.set(id, copy)
      return copy
    }
    let applied = 0
    for (const entry of targets) {
      const outgoing = itemsById.get(entry.pair.outgoing)
      const incoming = itemsById.get(entry.pair.incoming)
      if (!outgoing || !incoming) continue
      if (
        isStemMixPreset(preset) &&
        [outgoing, incoming].some(({ track }) => !hasStudioStemAssets(track))
      )
        continue
      let pairChanged = false
      for (const lane of clubCraftMixPresetLanes(preset)) {
        const sideItem = lane.side === 'outgoing' ? outgoing : incoming
        const track = getTrack(sideItem.track.id)
        if (!track) continue
        const duration = mix.resolveTrackDurationSeconds(sideItem.track)
        const { field, base, after } = buildClubCraftPresetEnvelope({
          preset,
          lane,
          track,
          startSec: sideItem.startSec,
          target: entry.pair,
          duration
        })
        if (signature(base) === signature(after)) continue
        pairChanged = true
        const mapKey = `${track.id}:${field}`
        const existingChange = workingFields.get(mapKey)
        if (existingChange) {
          existingChange.after = after
        } else {
          workingFields.set(mapKey, {
            trackId: track.id,
            field,
            before: cloneEnvelope(sideItem.track[field] ?? []),
            after
          })
        }
        Object.assign(track, { [field]: after })
      }
      if (pairChanged) applied += 1
    }
    const merged: AutomationChange[] = [...workingFields.values()].map((entry) => ({
      id: entry.trackId,
      field: entry.field,
      before: entry.before,
      after: entry.after
    }))
    if (!merged.length) return 0
    const ok = await applyChanges(merged)
    return ok ? applied : 0
  }
  return { applyBuiltIn, applyBuiltInToAll, applyChanges, toggleStemMute }
}
