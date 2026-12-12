import { computed, type Ref } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { useTransitionAudition } from './useTransitionAudition'
import type { createMixtapeGainEnvelopeEditor } from './useGainEnvelopeEditor'
import { type AutomationChange } from '@shared/mixtapeTransitionMove'
import { planTransitionMove } from './transitionMove'
import { transitionBeatClock } from './timelineBeatNavigation'
import { buildTrackRuntimeTempoSnapshot } from './trackRuntimeTempoSnapshot'

export function useTransitionMove(
  mix: ReturnType<typeof useMixtape>,
  audition: ReturnType<typeof useTransitionAudition>,
  editor: ReturnType<typeof createMixtapeGainEnvelopeEditor>,
  busy: Ref<boolean>,
  notify: (s: string) => void
) {
  const plan = computed(() => {
    const pair = audition.session.value?.pair
    if (!pair) return null
    const tracks = mix.laneTracks.value
      .flat()
      .filter((item) => item.track.id === pair.outgoing || item.track.id === pair.incoming)
    if (tracks.length !== 2) return null
    const data = tracks.map(({ track, startSec }) => {
      const {
        durationSec: duration,
        baseDurationSec: baseDuration,
        timeMapInput
      } = buildTrackRuntimeTempoSnapshot({
        track,
        sourceDurationSec: mix.resolveTrackSourceDurationSeconds(track)
      })
      return { track, startSec, duration, baseDuration, cuts: timeMapInput.localCuts }
    })
    return planTransitionMove(pair, data, mix.mixtapeMixMode.value === 'stem')
  })
  function offset(request: number, unit: 'px' | 'beat') {
    const model = plan.value,
      pair = audition.session.value?.pair
    if (!model || !pair) return 0
    const item = mix.laneTracks.value.flat().find((it) => it.track.id === pair.outgoing)
    if (!item) return 0
    const clock = transitionBeatClock(item, model.first, mix.resolveTrackSourceDurationSeconds)
    const direction = Math.sign(request)
    if (!direction) return 0
    const target =
      unit === 'beat' ? clock(request) - model.first : request / mix.resolveSampleTimelineScale()
    const limit = direction > 0 ? model.max : -model.min
    let best = 0
    for (let i = 1; i <= 4096; i++) {
      const delta = clock(i * direction) - model.first
      if (Math.abs(delta) > limit + 0.00005 || Math.abs(delta - target) > Math.abs(best - target))
        break
      best = delta
      if (Math.abs(delta) >= Math.abs(target)) break
    }
    return Number(best.toFixed(4))
  }
  async function move(delta: number) {
    const project = mix.mixtapePlaylistId.value,
      model = plan.value
    if (
      !model ||
      !delta ||
      busy.value ||
      !audition.ready.value ||
      delta < model.min - 0.00005 ||
      delta > model.max + 0.00005
    )
      return
    const changes = model.changes(delta)
    const reverse = changes.map((c) => ({ ...c, before: c.after, after: c.before }))
    async function apply(batch: AutomationChange[]) {
      if (busy.value || project !== mix.mixtapePlaylistId.value) return false
      busy.value = true
      try {
        await Promise.all([
          editor.flushPendingMixEnvelopePersist(),
          editor.flushPendingVolumeMutePersist()
        ])
        if (project !== mix.mixtapePlaylistId.value) return false
        const tracks = mix.tracks.value
        if (
          batch.some(
            (c) =>
              JSON.stringify(tracks.find((t) => t.id === c.id)?.[c.field]) !==
              JSON.stringify(c.before)
          )
        )
          return false
        await window.electron.ipcRenderer.invoke('mixtape:move-transition', {
          playlistId: project,
          changes: JSON.parse(JSON.stringify(batch))
        })
        if (project !== mix.mixtapePlaylistId.value) return false
        for (const c of batch) {
          const track = mix.tracks.value.find((t) => t.id === c.id)
          if (track) Object.assign(track, { [c.field]: c.after })
        }
        audition.followMovedEffects(batch)
        if (mix.transportPlaying.value || mix.transportDecoding.value)
          void mix.startTransportFrom(mix.playheadSec.value)
        return true
      } catch (error) {
        console.error('[mixtape] transition move failed', error)
        notify(mix.t('mixtape.transitionMove.failed'))
        return false
      } finally {
        busy.value = false
      }
    }
    if (await apply(changes))
      editor.pushExternalUndoStep(
        () => apply(reverse),
        () => apply(changes)
      )
  }
  return {
    plan,
    offset,
    move,
    style: audition.markRange,
    room: computed(() => !!plan.value && !!(offset(-1, 'beat') || offset(1, 'beat'))),
    disabled: computed(() => busy.value || !audition.ready.value || audition.busy.value)
  }
}
