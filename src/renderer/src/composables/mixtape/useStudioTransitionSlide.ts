import { onScopeDispose, shallowRef } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { useMixtapePageUi } from './useMixtapePageUi'
import type { TransitionDirectoryRow } from './transitionDirectory'
import type { TransitionPair } from './transitionPresets'
import type { OverlapPreview } from './transitionLengthFade'
import { transitionMusicalClock } from './timelineBeatNavigation'

export function useStudioTransitionSlide(
  mix: ReturnType<typeof useMixtape>,
  ui: ReturnType<typeof useMixtapePageUi>,
  locked: (row: TransitionDirectoryRow) => boolean
) {
  const preview = shallowRef<OverlapPreview>()
  let stop: (() => void) | undefined
  let preventClick = false
  function available(row: TransitionDirectoryRow) {
    return (
      row.items.length === 2 &&
      !locked(row) &&
      !ui.projectGainBusy.value &&
      !ui.savingPositionLock.value &&
      !mix.outputRunning.value
    )
  }
  function pairOf(row: TransitionDirectoryRow) {
    return ui.audition.resolveTarget(row, (row.start + row.end) / 2, true)?.pair
  }
  function commit(row: TransitionDirectoryRow, pair: TransitionPair, shiftBeats: number) {
    if (available(row) && shiftBeats) void ui.transitionResize.resize(null, pair, { shiftBeats })
  }
  function step(row: TransitionDirectoryRow, beats: number) {
    const pair = pairOf(row)
    if (pair) commit(row, pair, beats)
  }
  function begin(row: TransitionDirectoryRow, event: PointerEvent) {
    stop?.()
    preventClick = false
    if (!available(row) || event.button !== 0 || !event.isPrimary) return
    const pair = pairOf(row)
    if (!pair) return
    const clock = transitionMusicalClock(row.items[0], mix.resolveTrackSourceDurationSeconds)
    const first = clock.beatAt(row.start),
      scale = mix.resolveSampleTimelineScale(),
      x = event.clientX
    const el = event.currentTarget as HTMLElement,
      id = event.pointerId
    let beats = 0
    function move(e: PointerEvent) {
      if (e.pointerId !== id) return
      const dx = e.clientX - x
      if (!preventClick && Math.abs(dx) < 4) return
      preventClick = true
      const next = Math.round(clock.beatAt(row.start + dx / scale) - first)
      if (next === beats) return
      beats = next
      preview.value = beats ? ui.transitionResize.previewSlide(pair!, beats) : undefined
    }
    function cancel() {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('keydown', escape, true)
      el.removeEventListener('lostpointercapture', cancel)
      if (el.hasPointerCapture(id)) el.releasePointerCapture(id)
      preview.value = undefined
      stop = undefined
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }
    }
    function finish(e: PointerEvent) {
      if (e.pointerId !== id) return
      move(e)
      cancel()
      if (preventClick) commit(row, pair!, beats)
    }
    el.setPointerCapture(id)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('keydown', escape, true)
    el.addEventListener('lostpointercapture', cancel)
    stop = cancel
  }
  function consumeClick() {
    const dragged = preventClick
    preventClick = false
    return dragged
  }
  onScopeDispose(() => stop?.())
  return { begin, step, preview, consumeClick }
}
