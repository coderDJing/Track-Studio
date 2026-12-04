import { computed, ref, type Ref } from 'vue'
import {
  isRhythmField,
  rhythmShapes,
  supportsShape,
  type RhythmShape,
  type RhythmSide,
  type RhythmField,
  type RhythmRange
} from '@shared/mixtapeRhythmFx'
import type { useMixtape } from '../useMixtape'
import type { useTransitionAudition } from './useTransitionAudition'
import type { MixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'

export function useTransitionRhythm(
  mix: ReturnType<typeof useMixtape>,
  audition: ReturnType<typeof useTransitionAudition>,
  editor: MixtapeGainEnvelopeEditor,
  busy: Ref<boolean>,
  notify: (s: string) => void
) {
  const side = ref<RhythmSide>('outgoing')
  const selection = computed(() => {
    const pair = audition.session.value?.pair
    const item = pair && mix.laneTracks.value.flat().find((i) => i.track.id === pair[side.value])
    if (!item || !pair) return null
    return {
      item,
      track: item.track,
      startSec: Number((pair.start - item.startSec).toFixed(4)),
      endSec: Number((pair.end - item.startSec).toFixed(4))
    }
  })
  function active(field: RhythmField) {
    const selected = selection.value
    if (!selected) return undefined
    let best: RhythmRange | undefined,
      longest = 0
    for (const range of selected.track[field] ?? []) {
      const overlap =
        Math.min(range.endSec, selected.endSec) - Math.max(range.startSec, selected.startSec)
      if (overlap > longest) {
        longest = overlap
        best = range
      }
    }
    return best
  }
  const onBeat = computed(() => {
    const s = selection.value
    return (
      !!s &&
      editor
        .trackBeatTimes(s.item, mix.resolveTrackDurationSeconds(s.track))
        .some(
          (beat) =>
            beat >= s.startSec + s.item.startSec - 0.0001 && beat < s.endSec + s.item.startSec
        )
    )
  })
  async function set(
    field: RhythmField,
    amount: number,
    shape: RhythmShape = active(field)?.shape ?? rhythmShapes[field][0]
  ) {
    const selected = selection.value,
      project = mix.mixtapePlaylistId.value
    if (
      !selected ||
      !isRhythmField(field) ||
      !supportsShape(field, shape) ||
      !Number.isFinite(amount) ||
      amount < 0 ||
      amount > 1 ||
      !audition.ready.value
    )
      return
    const { track, startSec, endSec } = selected,
      current = active(field)
    if (amount === (current?.amount ?? 0) && shape === (current?.shape ?? rhythmShapes[field][0]))
      return
    const before = (track[field] ?? []).map((r) => ({ ...r }))
    const after = (track[field] ?? []).filter((r) => r !== current).map((r) => ({ ...r }))
    if (amount)
      after.push({
        startSec: current?.startSec ?? startSec,
        endSec: current?.endSec ?? endSec,
        amount,
        ...(shape === rhythmShapes[field][0] ? {} : { shape })
      })
    after.sort((a, b) => a.startSec - b.startSec)
    async function apply(previous: RhythmRange[], next: RhythmRange[]) {
      if (busy.value || project !== mix.mixtapePlaylistId.value) return false
      const item = mix.tracks.value.find((t) => t.id === track.id)
      if (!item || JSON.stringify(item[field] ?? []) !== JSON.stringify(previous)) return false
      busy.value = true
      try {
        await window.electron.ipcRenderer.invoke('mixtape:move-transition', {
          playlistId: project,
          changes: [{ id: item.id, field, before: previous, after: next }]
        })
        if (project !== mix.mixtapePlaylistId.value) return false
        const latest = mix.tracks.value.find((t) => t.id === item.id)
        if (!latest) return false
        latest[field] = next.map((r) => ({ ...r }))
        if (mix.transportPlaying.value || mix.transportDecoding.value)
          void mix.startTransportFrom(mix.playheadSec.value)
        return true
      } catch (error) {
        console.error('[mixtape] rhythm effect save failed', error)
        notify(mix.t('mixtape.rhythmFx.failed'))
        return false
      } finally {
        busy.value = false
      }
    }
    if (await apply(before, after))
      editor.pushExternalUndoStep(
        () => apply(after, before),
        () => apply(before, after)
      )
  }
  return { side, onBeat, active, set }
}
