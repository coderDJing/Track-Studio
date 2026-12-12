import { computed, ref, type Ref } from 'vue'
import type { StudioFxPoint } from '@shared/mixtapeStudioTransitionFx'
type Selection = { first: number; last: number }
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi))
export function shiftFxPoints(
  points: StudioFxPoint[],
  selection: Selection,
  dx: number,
  dy: number,
  min = 0
) {
  const { first, last } = selection
  const left = points[first - 1],
    right = points[last + 1]
  const lo = left ? left.at - points[first].at : 0
  const hi = right ? right.at - points[last].at : 0
  const dt = left && right ? clamp(dx, Math.min(0, lo + 0.00001), Math.max(0, hi - 0.00001)) : 0
  const values = points.slice(first, last + 1).map((p) => p.amount)
  const delta = clamp(dy, min - Math.min(...values), 1 - Math.max(...values))
  return points.map((p, i) =>
    i >= first && i <= last ? { ...p, at: p.at + dt, amount: clamp(p.amount + delta, min, 1) } : p
  )
}
export function useStudioFxSelection(
  points: Ref<StudioFxPoint[]>,
  apply: (points: StudioFxPoint[]) => void,
  beats: () => number,
  min: () => number = () => 0,
  pitch: () => boolean = () => false
) {
  const selected = ref<Selection>()
  const brush = ref<{ id: number; start: number; end: number }>()
  const current = computed(() =>
    selected.value && selected.value.last < points.value.length ? selected.value : undefined
  )
  const anchor = ref<number>()
  const band = computed(() => {
    const region = brush.value
    if (region) return [Math.min(region.start, region.end), Math.max(region.start, region.end)]
    const range = current.value
    return range ? [points.value[range.first].at, points.value[range.last].at] : undefined
  })
  function reset() {
    selected.value = undefined
    brush.value = undefined
    anchor.value = undefined
  }
  function includes(i: number) {
    return !!current.value && current.value.first <= i && current.value.last >= i
  }
  function mark() {
    const region = band.value
    if (!region) return
    const first = points.value.findIndex((p) => p.at >= region[0] - 1e-6)
    let last = points.value.length - 1
    while (last >= 0 && points.value[last].at > region[1] + 1e-6) last--
    selected.value = first < 0 || last < first ? undefined : { first, last }
  }
  function begin(e: PointerEvent, el: HTMLElement, index: number | undefined, at: number) {
    if (!e.shiftKey) {
      reset()
      anchor.value = index
      return false
    }
    const pos = index === undefined ? at : points.value[index].at
    const start =
      index !== undefined && anchor.value !== undefined
        ? (points.value[anchor.value]?.at ?? pos)
        : pos
    anchor.value = index
    brush.value = { id: e.pointerId, start, end: pos }
    el.focus({ preventScroll: true })
    el.setPointerCapture(e.pointerId)
    mark()
    return true
  }
  function move(e: PointerEvent, at: number) {
    if (brush.value?.id !== e.pointerId) return false
    brush.value.end = at
    mark()
    return true
  }
  function finish(e: PointerEvent) {
    if (brush.value?.id !== e.pointerId) return false
    if (e.type !== 'pointerup') reset()
    brush.value = undefined
    return true
  }
  function step(e: KeyboardEvent) {
    return pitch() ? (e.shiftKey ? 0.1 : 1) / 24 : e.shiftKey ? 0.01 : 0.05
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      reset()
      return false
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
      e.preventDefault()
      selected.value = { first: 0, last: points.value.length - 1 }
      return true
    }
    const region = current.value
    if (!region) return false
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault()
      if (!e.repeat)
        apply(
          points.value.filter((_, i) => i === 0 || i === points.value.length - 1 || !includes(i))
        )
      reset()
      return true
    }
    if (!e.key.startsWith('Arrow')) return false
    e.preventDefault()
    const dx = (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0) / beats()
    const dy = (e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0) * step(e)
    apply(shiftFxPoints(points.value, region, dx, dy, min()))
    return true
  }
  return { begin, move, finish, key, reset, includes, band, step }
}

// Recompute from the start of the gesture so dragging back restores crossed points.
export function moveFxPoint(points: StudioFxPoint[], index: number, at: number, amount: number) {
  const source = points[index]
  if (!index || index === points.length - 1 || at === source.at) {
    const curve = points.slice()
    curve[index] = { ...source, amount }
    return { curve, index }
  }
  const dest = clamp(at, 0, 1)
  const left = Math.min(source.at, dest)
  const right = Math.max(source.at, dest)
  const before = points.filter((p) => p.at < left)
  const after = points.filter((p) => p.at > right)
  return { curve: [...before, { ...source, amount, at: dest }, ...after], index: before.length }
}
