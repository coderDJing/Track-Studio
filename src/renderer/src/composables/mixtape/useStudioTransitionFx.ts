import { computed, ref, type Ref } from 'vue'
import {
  studioTransitionEffects,
  type StudioTransitionEffect
} from '@shared/mixtapeStudioTransitionFx'
import type { useMixtape } from '../useMixtape'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { useMixtapePageUi } from './useMixtapePageUi'

export type StudioTransitionFxControls = {
  active: StudioTransitionEffect[]
  busy: boolean
  toggle: (effect: StudioTransitionEffect) => void
}

export function useStudioTransitionFx(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  transition: Ref<TransitionDirectoryRow | null>,
  notify: (message: string) => void
) {
  const busy = ref(false)
  return computed<StudioTransitionFxControls | undefined>(() => {
    const pair = transition.value
    if (!pair || pair.items.length !== 2) return
    const [outgoing, incoming] = pair.items
    const outgoingId = outgoing.track.id
    const incomingId = incoming.track.id
    const track = mix.tracks.value.find(({ id }) => id === outgoingId)
    const active = [...(track?.studioTransitionFx?.[incomingId] ?? [])]
    const playlistId = mix.mixtapePlaylistId.value

    async function write(before: StudioTransitionEffect[], after: StudioTransitionEffect[]) {
      if (busy.value || mix.mixtapePlaylistId.value !== playlistId) return false
      busy.value = true
      try {
        const saved = await window.electron.ipcRenderer.invoke('mixtape:studio-transition-fx', {
          playlistId,
          outgoingId,
          incomingId,
          before,
          after
        })
        if (!saved) throw Error('MIXTAPE_STUDIO_TRANSITION_EFFECT_CHANGED')
        if (mix.mixtapePlaylistId.value !== playlistId) return false
        const latest = mix.tracks.value.find(({ id }) => id === outgoingId)
        if (!latest) return false
        const next = { ...latest.studioTransitionFx }
        if (after.length) next[incomingId] = [...after]
        else delete next[incomingId]
        latest.studioTransitionFx = next
        if (mix.transportPlaying.value || mix.transportDecoding.value) {
          void mix.startTransportFrom(mix.playheadSec.value)
        }
        return true
      } catch (error) {
        console.error('[mixtape] failed to save the transition effects', error)
        notify(mix.t('mixtape.studio.transitionFxError'))
        return false
      } finally {
        busy.value = false
      }
    }

    return {
      active,
      busy: busy.value || mix.outputRunning.value,
      async toggle(effect) {
        const next = studioTransitionEffects.filter((key) =>
          key === effect ? !active.includes(key) : active.includes(key)
        )
        if (await write(active, next))
          ui.pushExternalUndoStep(
            () => write(next, active),
            () => write(active, next)
          )
      }
    }
  })
}
