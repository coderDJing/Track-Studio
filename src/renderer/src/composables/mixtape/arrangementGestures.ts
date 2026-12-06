import { onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'
import type { ArrangementChanges } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '../useMixtape'
import { planArrangementMove } from './arrangementMove'
import { snapToMixtapeMasterBeat } from './timelineBeatNavigation'

type Rect = { left: number; top: number; width: number; height: number }
type Item = Rect & { id: string }
const selector = '[data-mixtape-item-id],[data-sample-id]'
const keyOf = (el: HTMLElement) => el.dataset.mixtapeItemId ?? 'sample:' + el.dataset.sampleId
const inside = (a: Rect, b: Rect) =>
  a.left <= b.left + b.width &&
  b.left <= a.left + a.width &&
  a.top <= b.top + b.height &&
  b.top <= a.top + a.height
export const rectStyle = (r: Rect) => ({
  left: r.left + 'px',
  top: r.top + 'px',
  width: r.width + 'px',
  height: r.height + 'px'
})

export function useArrangementGestures(
  root: Ref<HTMLElement | undefined>,
  mix: ReturnType<typeof useMixtape>,
  enabled: () => boolean,
  commit: (change: ArrangementChanges) => Promise<boolean>
) {
  const selection = mix.arrangementSelection
  const box = ref<Rect>()
  const ghosts = shallowRef<Item[]>([])
  let endGesture: (() => void) | undefined
  function clear() {
    endGesture?.()
    selection.value = new Set()
  }
  function down(event: PointerEvent) {
    const el = root.value
    if (
      !el ||
      !enabled() ||
      event.button !== 0 ||
      !event.isPrimary ||
      endGesture ||
      mix.sampleClips.busy.value ||
      mix.outputRunning.value ||
      mix.sampleClips.failed.value ||
      mix.mixtapeItemsLoading.value ||
      !(event.target instanceof Element)
    )
      return
    const item = event.target.closest<HTMLElement>(selector)
    if (
      event.target.closest(
        'button:not(.sample-clip__body),input,select,[role=slider],.sample-clip__options,.sample-volume-editor'
      )
    )
      return
    const selected = selection.value
    const id = item && keyOf(item)
    const additive = event.metaKey || event.ctrlKey
    if (id && additive) {
      event.preventDefault()
      event.stopPropagation()
      const next = new Set(selected)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      selection.value = next
      mix.timelineRootRef.value?.focus({ preventScroll: true })
      return
    }
    if (id && (!selected.has(id) || selected.size < 2)) {
      selection.value = new Set([id])
      return
    }
    event.preventDefault()
    event.stopPropagation()
    mix.timelineRootRef.value?.focus({ preventScroll: true })
    const bounds = el.getBoundingClientRect()
    const x = event.clientX - bounds.left,
      y = event.clientY - bounds.top
    const items = Array.from(el.querySelectorAll<HTMLElement>(selector), (node) => {
      const r = node.getBoundingClientRect()
      return {
        id: keyOf(node),
        left: r.left - bounds.left,
        top: r.top - bounds.top,
        width: r.width,
        height: r.height
      }
    })
    const tracks = mix.laneTracks.value.flat().map(({ track, startSec, laneIndex }) => ({
      id: track.id,
      lane: laneIndex,
      start: startSec,
      duration: mix.resolveTrackDurationSeconds(track),
      positionLockIds: track.positionLockIds
    }))
    const clips = mix.sampleClips.clips.value
    const anchor =
      tracks.find((t) => t.id === id)?.start ??
      clips.find((c) => 'sample:' + c.id === id)?.startSec ??
      0
    const move =
      id &&
      planArrangementMove(
        tracks,
        clips,
        mix.sampleClips.rawClips.value,
        selected,
        anchor,
        event.shiftKey
      )
    const px = mix.resolveSampleTimelineScale()
    let delta = 0
    const initial = additive ? selected : new Set<string>()
    if (!id) selection.value = initial
    function update(e: PointerEvent) {
      if (e.pointerId !== event.pointerId || !el) return
      const r = el.getBoundingClientRect()
      const cx = e.clientX - r.left,
        cy = e.clientY - r.top
      if (move) {
        const requested = anchor + (cx - x) / px
        delta =
          Math.abs(cx - x) < 3
            ? 0
            : move.clamp((e.altKey ? requested : snapToMixtapeMasterBeat(requested)) - anchor)
        ghosts.value = delta
          ? items
              .filter((i) => move.ids.has(i.id))
              .map((i) => ({ ...i, left: i.left + delta * px }))
          : []
      } else if (Math.abs(cx - x) + Math.abs(cy - y) >= 3) {
        box.value = {
          left: Math.min(x, cx),
          top: Math.min(y, cy),
          width: Math.abs(cx - x),
          height: Math.abs(cy - y)
        }
        selection.value = new Set([
          ...initial,
          ...items.filter((i) => inside(i, box.value!)).map((i) => i.id)
        ])
      }
    }
    function finish(e: PointerEvent) {
      if (e.pointerId !== event.pointerId) return
      update(e)
      endGesture?.()
      if (move && delta) void commit(move.change(delta))
    }
    el.setPointerCapture(event.pointerId)
    el.addEventListener('pointermove', update)
    el.addEventListener('pointerup', finish)
    el.addEventListener('lostpointercapture', cancel)
    window.addEventListener('blur', cancel)
    function cancel() {
      endGesture?.()
    }
    endGesture = () => {
      el.removeEventListener('pointermove', update)
      el.removeEventListener('pointerup', finish)
      el.removeEventListener('lostpointercapture', cancel)
      window.removeEventListener('blur', cancel)
      if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId)
      box.value = undefined
      ghosts.value = []
      endGesture = undefined
    }
  }
  function escape(e: KeyboardEvent) {
    if (
      e.target instanceof Element &&
      e.target.closest('.sample-volume-editor, #mixtape-order, .studio-track-pitch-popover')
    )
      return
    if (e.key === 'Escape' && (endGesture || selection.value.size) && enabled()) {
      e.preventDefault()
      e.stopPropagation()
      clear()
    }
  }
  watch([enabled, mix.mixtapePlaylistId], clear)
  window.addEventListener('keydown', escape, true)
  onBeforeUnmount(() => {
    clear()
    window.removeEventListener('keydown', escape, true)
  })
  return { selection, box, ghosts, down }
}
