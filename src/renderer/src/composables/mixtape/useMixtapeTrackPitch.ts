import { computed, ref } from 'vue'
import { isHarmonicMixCompatible, normalizeCamelotKey } from '@shared/keyDisplay'
import { arrangementKey, isTrackPitch } from '@shared/mixtapeTrackPitch'
import type { useMixtape } from '../useMixtape'
import type { MixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'

export function useMixtapeTrackPitch(
  mix: ReturnType<typeof useMixtape>,
  selectedTrackId: () => string | undefined,
  editor: MixtapeGainEnvelopeEditor,
  notify: (s: string) => void
) {
  const busy = ref(false)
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
          compatible: key && other ? isHarmonicMixCompatible(key, other) : null
        }
      ]
    })
  })
  function change(next: number) {
    const target = track.value
    if (!target || !isTrackPitch(next)) return
    const id = target.id
    const before = target.pitchSemitones ?? 0
    const project = mix.mixtapePlaylistId.value
    if (next === before) return
    async function apply(from: number, to: number) {
      if (busy.value || mix.outputRunning.value || project !== mix.mixtapePlaylistId.value)
        return false
      const current = mix.tracks.value.find((t) => t.id === id)
      if (!current || (current.pitchSemitones ?? 0) !== from) return false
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
        mix.tracks.value = mix.tracks.value.map((t) =>
          t.id === current.id ? { ...t, pitchSemitones: to } : t
        )
        mix.clearTimelineLayoutCache()
        if (mix.transportPlaying.value || mix.transportDecoding.value)
          void mix.startTransportFrom(mix.playheadSec.value)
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
  return { track, neighbors, change, busy, keyOf: mix.formatArrangementKey }
}
