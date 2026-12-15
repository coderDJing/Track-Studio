import { computed, nextTick, ref } from 'vue'
import { MAX_PITCH_SEMITONES, normalizeCamelotKey } from '@shared/keyDisplay'
import { keyRelation, type HarmonyMode } from '@shared/mixtapeHarmony'
import {
  arrangementKey,
  isTrackPitch,
  pitchSettings,
  samePitch,
  pitchMode,
  switchPitchMode,
  type PitchMode,
  type PitchSettings,
  type PitchProfile
} from '@shared/mixtapeTrackPitch'
import type { useMixtape } from '../useMixtape'
import type { MixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'

export function useMixtapeTrackPitch(
  mix: ReturnType<typeof useMixtape>,
  selectedTrackId: () => string | undefined,
  editor: MixtapeGainEnvelopeEditor,
  notify: (s: string) => void
) {
  const busy = ref(false)
  const harmony = ref<HarmonyMode>('fuzzy')
  const relation = (key: string, other: string, step: number) =>
    step === 1 ? keyRelation(key, other, harmony.value) : keyRelation(other, key, harmony.value)
  const track = computed(() => mix.tracks.value.find((t) => t.id === selectedTrackId()))
  const neighbors = computed(() => {
    if (!track.value) return []
    const items = mix.laneTracks.value
      .flat()
      .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
    const i = items.findIndex((item) => item.track.id === track.value?.id)
    if (i < 0) return []
    const key = normalizeCamelotKey(arrangementKey(track.value))
    return ([-1, 1] as const).flatMap((step) => {
      const neighbor = items[i + step]?.track
      if (!neighbor) return []
      const other = normalizeCamelotKey(arrangementKey(neighbor))
      return [
        {
          step,
          title: mix.resolveTrackTitle(neighbor),
          key: mix.formatArrangementKey(neighbor),
          camelot: other,
          compatible: key && other ? relation(key, other, step) !== 'distant' : null
        }
      ]
    })
  })
  const choices = computed(() => {
    const source = track.value
    if (!source) return []
    return [-2, -1, 0, 1, 2].map((shift) => {
      const candidate = { ...source, pitchSemitones: shift }
      const key = normalizeCamelotKey(arrangementKey(candidate))
      return {
        shift,
        key: mix.formatArrangementKey(candidate),
        matches: neighbors.value.map(({ camelot, step }) => relation(key, camelot, step) ?? null)
      }
    })
  })
  const settings = computed(() => pitchSettings(track.value ?? {}))
  const mode = computed(() => pitchMode(settings.value))
  function shiftTrack(id: string, next: number) {
    const target = mix.tracks.value.find((t) => t.id === id)
    if (!target || target.fileMissing || !isTrackPitch(next) || pitchMode(target) === 'vinyl')
      return
    save({ ...pitchSettings(target), pitchSemitones: next }, target)
  }
  function change(next: number) {
    if (track.value) shiftTrack(track.value.id, next)
  }
  function setMode(next: PitchMode) {
    save(switchPitchMode(settings.value, next))
  }
  function configure(patch: Partial<Pick<PitchProfile, 'formants' | 'preset'>>) {
    if (mode.value !== 'repitch') return
    save({ ...settings.value, pitchProfile: { ...settings.value.pitchProfile, ...patch } })
  }
  function toggleMasterTempo() {
    const target = mix.trackContextTrack.value
    mix.closeTrackContextMenu()
    if (!target) return
    save(switchPitchMode(target, target.masterTempo === false ? 'repitch' : 'vinyl'), target)
  }
  function save(next: PitchSettings, target = track.value) {
    if (!target) return
    const id = target.id
    const before = pitchSettings(target)
    const project = mix.mixtapePlaylistId.value
    if (samePitch(next, before)) return
    async function apply(from: PitchSettings, to: PitchSettings) {
      if (busy.value || mix.outputRunning.value || project !== mix.mixtapePlaylistId.value)
        return false
      const current = mix.tracks.value.find((t) => t.id === id)
      if (!current || !samePitch(pitchSettings(current), from)) return false
      busy.value = true
      try {
        const ok = await window.electron.ipcRenderer.invoke('mixtape:project:set-track-pitch', {
          playlistId: project,
          itemId: current.id,
          before: from,
          after: to
        })
        if (project !== mix.mixtapePlaylistId.value) return false
        if (!ok) throw Error('MIXTAPE_TRACK_PITCH_CHANGED')
        const resume = mix.transportPlaying.value || mix.transportDecoding.value
        const position = mix.playheadSec.value
        mix.tracks.value = mix.tracks.value.map((t) => (t.id === current.id ? { ...t, ...to } : t))
        mix.clearTimelineLayoutCache()
        // The track watcher stops the old graph when master tempo changes.
        if (resume) {
          await nextTick()
          if (project === mix.mixtapePlaylistId.value) void mix.startTransportFrom(position)
        }
        return true
      } catch (error) {
        console.error('[mixtape] could not set track pitch', error)
        notify(mix.t('mixtape.trackPitch.failed'))
        return false
      } finally {
        busy.value = false
      }
    }
    void apply(before, next).then((ok) => {
      if (ok)
        editor.pushExternalUndoStep(
          () => apply(next, before),
          () => apply(before, next)
        )
    })
  }
  function shiftTracksBatch(
    trackIds: readonly string[],
    mode: { kind: 'delta'; delta: number } | { kind: 'reset' }
  ) {
    const project = mix.mixtapePlaylistId.value
    if (!project || busy.value || mix.outputRunning.value) return
    const entries: Array<{ id: string; before: PitchSettings; after: PitchSettings }> = []
    for (const id of trackIds) {
      const target = mix.tracks.value.find((t) => t.id === id)
      if (!target || target.fileMissing || pitchMode(target) === 'vinyl') continue
      const before = pitchSettings(target)
      const current = before.pitchSemitones ?? 0
      const rawNext = mode.kind === 'reset' ? 0 : current + mode.delta
      const clamped = Math.max(-MAX_PITCH_SEMITONES, Math.min(MAX_PITCH_SEMITONES, rawNext))
      if (!isTrackPitch(clamped)) continue
      const after: PitchSettings = { ...before, pitchSemitones: clamped }
      if (!samePitch(before, after)) entries.push({ id, before, after })
    }
    if (!entries.length) return
    async function applyBatch(direction: 'forward' | 'backward') {
      if (busy.value || mix.outputRunning.value || project !== mix.mixtapePlaylistId.value)
        return false
      busy.value = true
      const applied = new Map<string, PitchSettings>()
      try {
        for (const entry of entries) {
          const from = direction === 'forward' ? entry.before : entry.after
          const to = direction === 'forward' ? entry.after : entry.before
          const ok = await window.electron.ipcRenderer.invoke('mixtape:project:set-track-pitch', {
            playlistId: project,
            itemId: entry.id,
            before: from,
            after: to
          })
          if (project !== mix.mixtapePlaylistId.value) return false
          if (ok) applied.set(entry.id, to)
        }
        if (!applied.size) return false
        const resume = mix.transportPlaying.value || mix.transportDecoding.value
        const position = mix.playheadSec.value
        mix.tracks.value = mix.tracks.value.map((t) => {
          const updated = applied.get(t.id)
          return updated ? { ...t, ...updated } : t
        })
        mix.clearTimelineLayoutCache()
        if (resume) {
          await nextTick()
          if (project === mix.mixtapePlaylistId.value) void mix.startTransportFrom(position)
        }
        return true
      } catch (error) {
        console.error('[mixtape] could not batch update track pitch', error)
        notify(mix.t('mixtape.trackPitch.failed'))
        return false
      } finally {
        busy.value = false
      }
    }
    void applyBatch('forward').then((ok) => {
      if (ok)
        editor.pushExternalUndoStep(
          () => applyBatch('backward'),
          () => applyBatch('forward')
        )
    })
  }
  return {
    track,
    neighbors,
    harmony,
    choices,
    change,
    shiftTrack,
    shiftTracksBatch,
    mode,
    settings,
    setMode,
    toggleMasterTempo,
    configure,
    busy,
    keyOf: mix.formatArrangementKey
  }
}
