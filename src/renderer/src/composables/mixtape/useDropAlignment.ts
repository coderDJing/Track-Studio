import { ref, shallowRef, watch, onScopeDispose } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { useTransitionAudition } from './useTransitionAudition'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'
import { buildMixtapeTrackCueMarkers } from './mixtapeTrackCueMarkers'
import { planArrangementMove, reverseArrangementChange } from './arrangementMove'
import type { ArrangementChanges } from '@shared/mixtapeSampleClips'
import type { TimelineTrackLayout } from './types'
import type { RecordEdit } from './mashupPair'
import { transitionBeatClock } from './timelineBeatNavigation'

type Section = { kind: string; startSec: number; endSec: number }
export function useDropAlignment(
  mix: ReturnType<typeof useMixtape>,
  audition: ReturnType<typeof useTransitionAudition>,
  record: RecordEdit,
  notify: (text: string) => void
) {
  const ready = shallowRef<ArrangementChanges>(),
    busy = ref(false)
  let version = 0,
    player: AudioBufferSourceNode | undefined
  function reset() {
    version++
    if (player) {
      player.stop()
      player.disconnect()
      player = undefined
    }
    ready.value = undefined
    busy.value = false
  }
  watch([audition.session, mix.tracks, mix.sampleClips.clips], reset, { deep: true })
  onScopeDispose(reset)
  async function preview() {
    reset()
    const pair = audition.session.value?.pair
    if (!pair) return
    if (audition.playing.value) audition.toggle()
    const items = mix.laneTracks.value.flat()
    const a = items.find((i) => i.track.id === pair.outgoing)!,
      b = items.find((i) => i.track.id === pair.incoming)!
    const token = version
    busy.value = true
    const sections = (item: TimelineTrackLayout): Promise<Section[]> =>
      window.electron.ipcRenderer.invoke('mixtape:library-structure', item.track.filePath)
    try {
      const [outgoing, incoming] = await Promise.all([sections(a), sections(b)])
      if (version !== token) return
      const end = outgoing.filter((s) => s.kind === 'outro').at(-1)?.endSec
      const drop = incoming.find((s) => s.kind === 'drop')?.startSec
      const localMark = (
        item: TimelineTrackLayout,
        startSec: number,
        source: number | undefined,
        label: RegExp
      ) => {
        const track = { ...item.track, startSec },
          sourceDurationSec = mix.resolveTrackSourceDurationSeconds(track)
        if (source !== undefined)
          return buildTrackRuntimeTempoSnapshot({
            track,
            sourceDurationSec
          }).timeMap.mapSourceToLocal(source)
        return buildMixtapeTrackCueMarkers({ track, sourceDurationSec, pxPerSec: 1 }).find((c) =>
          label.test([c.hotCue?.label, c.hotCue?.comment, c.memoryCue?.comment].join(' '))
        )?.localSec
      }
      const outLocal = localMark(a, a.startSec, end, /outro\s*end|end\s*outro|尾奏结束/i)
      const dropAt = (start: number) => localMark(b, start, drop, /\bdrop\b|高潮/i)
      if (outLocal === undefined || dropAt(0) === undefined) throw Error('noMarkers')
      const pivot = a.startSec + outLocal
      if (dropAt(0)! > pivot) throw Error('blocked')
      let low = 0,
        high = pivot
      for (let i = 0; i < 27; i++) {
        const mid = (low + high) / 2
        if (mid + dropAt(mid)! < pivot) low = mid
        else high = mid
      }
      const delta = (high + low) / 2 - b.startSec
      if (Math.abs(delta) < 0.001) throw Error('aligned')
      const plan = planArrangementMove(
        items.map((i) => ({
          id: i.track.id,
          start: i.startSec,
          lane: i.laneIndex,
          duration: mix.resolveTrackDurationSeconds(i.track),
          positionLockIds: i.track.positionLockIds
        })),
        mix.sampleClips.clips.value,
        mix.sampleClips.rawClips.value,
        new Set([b.track.id]),
        b.startSec,
        false
      )
      if (plan.ids.has(a.track.id) || Math.abs(plan.clamp(delta) - delta) > 0.001)
        throw Error('blocked')
      const change = plan.change(delta)
      const clock = transitionBeatClock(a, pivot, mix.resolveTrackSourceDurationSeconds)
      const range = {
        start: Math.max(0, clock(-16)),
        end: clock(16),
        positions: new Map(change.positions.map((p) => [p.id, p.after])),
        trackIds: [
          ...items.map((i) => i.track.id),
          ...mix.sampleClips.clips.value.map((c) => 'sample:' + c.id)
        ]
      }
      const { context, output } = mix.transitionAudio.output()
      await context.resume()
      const audio = await mix.transitionAudio.render(range, () => version !== token)
      if (version !== token) return
      player = context.createBufferSource()
      player.buffer = audio
      player.connect(output)
      player.start()
      ready.value = change
    } catch (error) {
      const key = error instanceof Error ? error.message : ''
      if (version === token)
        notify(
          mix.t(
            'mixtape.dropAlign.' +
              (['noMarkers', 'blocked', 'aligned'].includes(key) ? key : 'error')
          )
        )
    } finally {
      if (version === token) busy.value = false
    }
  }
  async function apply() {
    const change = ready.value,
      project = mix.mixtapePlaylistId.value
    if (!change || busy.value) return
    reset()
    const save = async (next: ArrangementChanges) => {
      if (mix.mixtapePlaylistId.value !== project || !(await mix.sampleClips.apply(next)))
        return false
      mix.clearTimelineLayoutCache()
      mix.updateTimelineWidth(false)
      mix.scheduleTimelineDraw()
      mix.scheduleFullPreRender()
      mix.scheduleWorkerPreRender()
      return true
    }
    audition.close()
    if (await save(change))
      record(
        () => save(reverseArrangementChange(change)),
        () => save(change)
      )
    else notify(mix.t('mixtape.dropAlign.error'))
  }
  return { ready, busy, preview, apply, reset }
}
