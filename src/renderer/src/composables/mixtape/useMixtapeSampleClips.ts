import { applyOrderMixState } from '@shared/mixtapeOrderMix'
import { computed, ref, watch, type Ref } from 'vue'
import {
  readMixtapeSampleClips,
  type MixtapeSampleClip,
  type ArrangementChanges
} from '@shared/mixtapeSampleClips'
import { mashupTrackOrder, mashupTrackRow } from '@shared/mixtapeMashupTrack'
import { refreshQuantizedSample } from './studioSampleQuantize'
import { parseSnapshot } from './mixtapeTrackSnapshot'
import type { MixtapeTrack } from './types'

export function useMixtapeSampleClips(playlistId: () => string, tracks: Ref<MixtapeTrack[]>) {
  const saved = ref<MixtapeSampleClip[]>([])
  const busy = ref(false)
  const failed = ref(false)
  let version = 0
  const persisted = computed(() => {
    const ids = new Set(tracks.value.map(({ id }) => id))
    return saved.value.filter((clip) =>
      clip.trackId ? ids.has(clip.trackId) : !!clip.externalSource
    )
  })
  const clips = computed(() => persisted.value.map(refreshQuantizedSample))
  async function load(id: string) {
    const token = ++version
    failed.value = false
    saved.value = []
    busy.value = !!id
    if (!id) return
    try {
      const value: unknown = await window.electron.ipcRenderer.invoke('mixtape:sample-clips', {
        playlistId: id
      })
      if (token === version) saved.value = readMixtapeSampleClips(value)
    } catch (error) {
      console.error('[mixtape] could not load sample clips', error)
      if (token === version) failed.value = true
    } finally {
      if (token === version) busy.value = false
    }
  }
  async function save(clip: MixtapeSampleClip | null, clipId: string) {
    const before = clips.value.find((item) => item.id === clipId) ?? null
    return apply({ positions: [], samples: [{ id: clipId, before, after: clip }] })
  }
  async function apply(
    change: ArrangementChanges,
    onPersisted?: () => void,
    importSampleIds?: string[]
  ) {
    const id = playlistId()
    if (!id || busy.value || failed.value) return false
    const before = readMixtapeSampleClips(persisted.value)
    const items = new Map(before.map((clip) => [clip.id, clip]))
    for (const patch of change.samples) {
      const current = items.get(patch.id)
      const expected = readMixtapeSampleClips([patch.before])[0]
      if (
        JSON.stringify(current && refreshQuantizedSample(current)) !==
        JSON.stringify(expected && refreshQuantizedSample(expected))
      )
        return false
      if (patch.after) items.set(patch.id, refreshQuantizedSample(patch.after))
      else items.delete(patch.id)
    }
    const after = readMixtapeSampleClips([...items.values()])
    if (after.length !== items.size) return false
    if (
      !change.timeCuts &&
      !change.mashupTrack &&
      !change.mixOut &&
      !change.orderClock &&
      !change.order &&
      !change.transition?.automation.length &&
      !change.positions.length &&
      JSON.stringify(before) === JSON.stringify(after)
    )
      return true
    const token = version
    busy.value = true
    try {
      const value: unknown = await window.electron.ipcRenderer.invoke('mixtape:sample-clips', {
        playlistId: id,
        before,
        after,
        ...(importSampleIds ? { importSampleIds } : {}),
        ...(change.mashupTrack
          ? { mashupTrack: JSON.parse(JSON.stringify(change.mashupTrack)) }
          : {}),
        ...(change.timeMarkers
          ? { timeMarkers: JSON.parse(JSON.stringify(change.timeMarkers)) }
          : {}),
        ...(change.timeCuts ? { timeCuts: JSON.parse(JSON.stringify(change.timeCuts)) } : {}),
        ...(change.mixOut ? { mixOut: { ...change.mixOut } } : {}),
        ...(change.transition ? { transition: JSON.parse(JSON.stringify(change.transition)) } : {}),
        ...(change.tempoPairs ? { tempoPairs: JSON.parse(JSON.stringify(change.tempoPairs)) } : {}),
        ...(change.orderClock ? { orderClock: JSON.parse(JSON.stringify(change.orderClock)) } : {}),
        ...(change.order ? { order: JSON.parse(JSON.stringify(change.order)) } : {}),
        positions: change.positions.map((move) => ({ ...move }))
      })
      if (token !== version) return false
      onPersisted?.()
      for (const edit of change.timeCuts ?? []) {
        const track = tracks.value.find((t) => t.id === edit.id)
        if (!track) continue
        track.studioCuts = edit.after.cuts
        if (edit.after.blocks) track.studioTrackBlocks = edit.after.blocks
        track.mixOutSec = edit.after.mixOutSec ?? undefined
        Object.assign(track, edit.after.ranges)
      }
      if (change.mixOut) {
        const track = tracks.value.find((t) => t.id === change.mixOut!.id)
        if (track) track.mixOutSec = change.mixOut.after ?? undefined
      }
      for (const move of change.positions) {
        const track = tracks.value.find((track) => track.id === move.id)
        if (track) track.startSec = move.afterImplicit ? undefined : move.after
      }
      for (const edit of change.transition?.automation ?? []) {
        const track = tracks.value.find((item) => item.id === edit.id)
        if (track) Object.assign(track, { [edit.field]: edit.after })
      }
      if (change.order?.length) {
        const slots = new Map(change.order.map((row) => [row.id, row.after]))
        tracks.value = tracks.value
          .map((track) => {
            const slot = slots.get(track.id)
            if (!slot) return track
            const next = {
              ...track,
              mixOrder: slot.order,
              laneIndex: slot.lane ?? undefined,
              ...(slot.pitch === undefined ? {} : { pitchSemitones: slot.pitch })
            }
            if (slot.mix) applyOrderMixState(next, slot.mix)
            return next
          })
          .sort((a, b) => a.mixOrder - b.mixOrder)
      }
      if (change.mashupTrack) {
        const edit = change.mashupTrack
        const order = mashupTrackOrder(edit, edit.insert)
        const next = tracks.value
          .filter((t) => t.id !== edit.id)
          .map((t) =>
            order.get(t.id) === t.mixOrder ? t : { ...t, mixOrder: order.get(t.id) ?? t.mixOrder }
          )
        if (edit.insert) next.push(parseSnapshot(mashupTrackRow(edit), next.length, edit.title))
        tracks.value = next.sort((a, b) => a.mixOrder - b.mixOrder)
      }
      saved.value = readMixtapeSampleClips(value)
      return true
    } catch (error) {
      console.error('[mixtape] could not save sample clip', error)
      if (token === version) await load(id)
      return false
    } finally {
      if (token === version) busy.value = false
    }
  }
  watch(playlistId, (id) => void load(id), { immediate: true })
  return { clips, rawClips: clips, busy, failed, save, apply }
}
