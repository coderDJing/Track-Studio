import { shallowRef, onScopeDispose, watch, type InjectionKey, type Ref } from 'vue'
import { isolateStudioEffect, type BlockSolo } from './studioFxMonitor'
import type { useMixtape } from '../useMixtape'

export type SoloTransport = Pick<
  ReturnType<typeof useMixtape>,
  | 'transportPlaying'
  | 'transportDecoding'
  | 'playheadSec'
  | 'startTransportFrom'
  | 'handleTransportStop'
> & { mixtapePlaylistId: Readonly<Ref<string>>; transitionAudio: { seek: (value: number) => void } }
export function createBlockSolo(mix: SoloTransport, blocked: () => boolean) {
  const target = shallowRef<BlockSolo>()
  let reset: (() => void) | undefined
  function matches(value: BlockSolo) {
    const current = target.value
    return (
      current?.trackId === value.trackId &&
      current.blockId === value.blockId &&
      current.effect === value.effect
    )
  }
  function hold(value: BlockSolo, start: number, end: number) {
    if (target.value || blocked() || mix.transportDecoding.value || !(end > start)) return
    const resume = mix.transportPlaying.value
    const initial = mix.playheadSec.value
    const release = isolateStudioEffect(value)
    target.value = value
    const from = initial >= start && initial < end ? initial : start
    reset = release
    void mix.startTransportFrom(from)
    return () => {
      if (reset !== release) return
      reset = undefined
      release()
      target.value = undefined
      if (resume) {
        if (mix.transportPlaying.value || mix.transportDecoding.value)
          void mix.startTransportFrom(from === initial ? mix.playheadSec.value : initial)
      } else {
        mix.handleTransportStop()
        mix.transitionAudio.seek(initial)
      }
    }
  }
  function clear() {
    reset?.()
    reset = undefined
    target.value = undefined
  }
  watch(mix.mixtapePlaylistId, clear, { flush: 'sync' })
  onScopeDispose(clear)
  return { target, hold, matches, blocked }
}
export const blockSoloKey: InjectionKey<ReturnType<typeof createBlockSolo>> = Symbol('blockSolo')
