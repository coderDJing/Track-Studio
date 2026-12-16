import { onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'
import type { ArrangementChanges } from '@shared/mixtapeSampleClips'
import type { useMixtape } from '../useMixtape'
import { planArrangementMove } from './arrangementMove'
import { snapToMixtapeMasterBeat, stepMixtapeMasterBeats } from './timelineBeatNavigation'

export function toggleArrangementSelection(selected: ReadonlySet<string>, id: string) {
  const next = new Set(selected)
  if (!next.delete(id)) next.add(id)
  return next
}
export function nudgeArrangementSelection(
  mix: ReturnType<typeof useMixtape>,
  selected: ReadonlySet<string>,
  beats: number,
  commit: (change: ArrangementChanges) => Promise<boolean>
) {
  const firstId = [...selected][0]
  if (!firstId || !beats) return
  const tracks = mix.laneTracks.value.flat().map(({ track, startSec, laneIndex }) => ({
    id: track.id,
    lane: laneIndex,
    start: startSec,
    duration: mix.resolveTrackDurationSeconds(track),
    positionLockIds: track.positionLockIds
  }))
  const clips = mix.sampleClips.clips.value
  const anchor =
    tracks.find((item) => item.id === firstId)?.start ??
    clips.find((clip) => `sample:${clip.id}` === firstId)?.startSec ??
    0
  const move = planArrangementMove(
    tracks,
    clips,
    mix.sampleClips.rawClips.value,
    selected,
    anchor,
    false
  )
  if (!move) return
  const target = stepMixtapeMasterBeats(anchor, beats)
  const delta = move.clamp(target - anchor)
  if (Math.abs(delta) < 0.0001) return
  void commit(move.change(delta))
}
export async function deleteStudioSamples(
  mix: ReturnType<typeof useMixtape>,
  ids: string[],
  commit: (change: ArrangementChanges) => Promise<boolean>
) {
  const remove = new Set(ids)
  const samples = mix.sampleClips.rawClips.value
    .filter((clip) => remove.has(clip.id))
    .map((before) => ({ id: before.id, before, after: null }))
  if (
    !samples.length ||
    samples.length !== remove.size ||
    !(await commit({ positions: [], samples }))
  )
    return
  const keep = new Set(
    [...mix.arrangementSelection.value].filter(
      (id) => !id.startsWith('sample:') || !remove.has(id.slice(7))
    )
  )
  mix.arrangementSelection.value = keep
  mix.timelineRootRef.value?.focus({ preventScroll: true })
}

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
    if (event.target.closest('dialog,.inline-beatgrid-overlay,.inline-beatgrid-popover')) return
    const sampleArea = event.target.closest('[data-sample-row],[data-sample-id]')
    if (!enabled() && !sampleArea) return
    const item = event.target.closest<HTMLElement>(selector)
    if (
      event.target.closest(
        'button:not(.sample-clip__body),input,select,[role=slider],.sample-clip__options,.sample-pitch,.sample-volume-editor'
      )
    )
      return
    const selected = selection.value
    const id = item && keyOf(item)
    const modifier = event.metaKey || event.ctrlKey
    const sampleClick = !!item?.dataset.sampleId
    const additive = sampleClick ? event.shiftKey : modifier
    if (id && additive) {
      event.preventDefault()
      event.stopPropagation()
      selection.value = toggleArrangementSelection(selected, id)
      mix.timelineRootRef.value?.focus({ preventScroll: true })
      return
    }
    if (id && (!selected.has(id) || selected.size < 2)) {
      if (!sampleClick || !modifier) selection.value = new Set([id])
      if (!sampleClick) mix.timelineRootRef.value?.focus({ preventScroll: true })
      return
    }
    event.preventDefault()
    event.stopPropagation()
    mix.timelineRootRef.value?.focus({ preventScroll: true })
    const bounds = el.getBoundingClientRect()
    const x = event.clientX - bounds.left,
      y = event.clientY - bounds.top
    const targets =
      sampleArea && (!enabled() || (!id && event.shiftKey)) ? '[data-sample-id]' : selector
    const items = Array.from(el.querySelectorAll<HTMLElement>(targets), (node) => {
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
        const free = e.altKey || (sampleClick && (e.ctrlKey || e.metaKey))
        delta =
          Math.abs(cx - x) < 3
            ? 0
            : move.clamp((free ? requested : snapToMixtapeMasterBeat(requested)) - anchor)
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
      else if (id && sampleClick && modifier && Math.abs(e.clientX - event.clientX) < 3)
        selection.value = toggleArrangementSelection(selected, id)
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
      e.target.closest(
        'dialog, .sample-volume-editor, #mixtape-order, .studio-track-pitch-popover, [data-fx-library]'
      )
    )
      return
    if (
      enabled() &&
      selection.value.size !== 1 &&
      e.target === mix.timelineRootRef.value &&
      !e.defaultPrevented &&
      !e.isComposing &&
      (e.ctrlKey || e.metaKey) &&
      !e.shiftKey &&
      !e.altKey &&
      e.key.toLowerCase() === 'a' &&
      !endGesture &&
      !document.querySelector('[aria-modal=true],:popover-open')
    ) {
      const trackIds = mix.tracks.value.map((track) => track.id)
      if (trackIds.length) {
        e.preventDefault()
        e.stopImmediatePropagation()
        selection.value = new Set(trackIds)
      }
      return
    }
    if (
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
      selection.value.size >= 2 &&
      e.target === mix.timelineRootRef.value &&
      !e.defaultPrevented &&
      !e.isComposing &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !endGesture &&
      !mix.outputRunning.value &&
      !mix.sampleClips.busy.value &&
      !document.querySelector('[aria-modal=true],:popover-open')
    ) {
      e.preventDefault()
      e.stopImmediatePropagation()
      const dir = e.key === 'ArrowLeft' ? -1 : 1
      nudgeArrangementSelection(mix, selection.value, e.shiftKey ? 4 * dir : dir, commit)
      return
    }
    if (
      (e.key === 'Delete' || e.key === 'Backspace') &&
      e.target === mix.timelineRootRef.value &&
      !e.defaultPrevented &&
      !e.isComposing &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      !e.altKey &&
      !endGesture &&
      !document.querySelector('[aria-modal=true],:popover-open')
    ) {
      const ids = [...selection.value]
      if (ids.length && ids.every((id) => id.startsWith('sample:'))) {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (!e.repeat)
          void deleteStudioSamples(
            mix,
            ids.map((id) => id.slice(7)),
            commit
          )
      }
      return
    }
    if (
      e.key === 'Escape' &&
      (endGesture || selection.value.size) &&
      !document.querySelector(':popover-open,[data-phrase-dragging]')
    ) {
      // Let the focused range consume Escape before clearing whole-track selection.
      if (
        !endGesture &&
        e.target instanceof Element &&
        (e.target.closest('.sample-selection[data-quick-range]') ||
          e.target.closest('.sample-selection')?.querySelector('.sample-selection__range'))
      )
        return
      e.preventDefault()
      e.stopPropagation()
      clear()
    }
  }
  watch([enabled, mix.mixtapePlaylistId], clear, { flush: 'sync' })
  window.addEventListener('keydown', escape, true)
  onBeforeUnmount(() => {
    clear()
    window.removeEventListener('keydown', escape, true)
  })
  return { selection, box, ghosts, down }
}
