import { zoomToTimelineRange } from './timelineRangeZoom'
import { studioTransportKey } from './mixtapeShortcuts'
import { editStudioLoop, type LoopAction, type LoopPart } from './studioLoopEdit'
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  provide,
  type ComputedRef,
  type InjectionKey
} from 'vue'
import type { useMixtape } from '../useMixtape'
import type { useTransitionAudition } from './useTransitionAudition'
import { TIMELINE_SIDE_PADDING_PX } from './constants'
import { masterClock, snapToMixtapeMasterBeat } from './timelineBeatNavigation'
import { mixtapeGlobalTempoPhaseOffsetSec } from './mixtapeGlobalTempoState'
import type { TransitionRange } from './transitionPresets'

export const studioSelectionKey: InjectionKey<ComputedRef<TransitionRange | null>> =
  Symbol('studioSelection')
export function useStudioLoopRegion(
  mix: ReturnType<typeof useMixtape>,
  audition: ReturnType<typeof useTransitionAudition>,
  jump: (direction: 'previous' | 'next') => void
) {
  const start = ref<number | null>(null),
    end = ref<number | null>(null)
  const draft = ref<TransitionRange | null>(null)
  const range = computed(() =>
    start.value !== null && end.value !== null && end.value > start.value
      ? { start: start.value, end: end.value }
      : null
  )
  provide(studioSelectionKey, range)
  const active = computed(() => audition.session.value?.source === 'region')
  const close = () => {
    if (active.value) audition.close()
  }
  function clear() {
    close()
    cancel()
    start.value = end.value = null
  }
  watch(mix.mixtapePlaylistId, clear)
  watch(mix.timelineDurationSec, (duration) => {
    if (start.value !== null && start.value >= duration) clear()
    else if (end.value !== null && end.value > duration) {
      close()
      end.value = duration
    }
  })
  function setPoint(edge: 'start' | 'end') {
    close()
    const point = Math.min(mix.timelineDurationSec.value, Math.max(0, mix.playheadSec.value))
    if (edge === 'start') {
      start.value = point
      if (end.value !== null && end.value <= point) end.value = null
    } else {
      end.value = point
      if (start.value === null || start.value >= point) start.value = 0
    }
  }
  function listenTo(span: TransitionRange) {
    const last = Math.min(span.end, mix.timelineDurationSec.value)
    if (!(span.start >= 0 && last > span.start)) return
    start.value = span.start
    end.value = last
    audition.openRegion({ start: span.start, end: last })
  }
  function toggle() {
    if (active.value) {
      close()
      return
    }
    if (!range.value) {
      const length = mix.timelineDurationSec.value
      if (!length) return
      const clock = masterClock(mixtapeGlobalTempoPhaseOffsetSec.value)
      const first = start.value ?? Math.max(0, Math.min(mix.playheadSec.value, length))
      const last = Math.min(length, clock ? clock.timeAt(clock.beatAt(first) + 16) : first + 8)
      if (last <= first) return
      start.value = first
      end.value = last
    }
    if (range.value) audition.openRegion(range.value)
  }
  const editor = computed(
    () =>
      range.value &&
      editStudioLoop(
        range.value,
        mix.timelineDurationSec.value,
        masterClock(mixtapeGlobalTempoPhaseOffsetSec.value)
      )
  )
  function change(span?: TransitionRange | null) {
    if (
      !span ||
      span.start < 0 ||
      span.end - span.start < 0.01 ||
      span.end > mix.timelineDurationSec.value
    )
      return
    const current = range.value
    if (
      current &&
      Math.abs(current.start - span.start) < 0.00001 &&
      Math.abs(current.end - span.end) < 0.00001
    )
      return
    const listening = active.value && audition.playingOrStarting.value
    if (listening) listenTo(span)
    else {
      close()
      start.value = span.start
      end.value = span.end
    }
  }
  const actions = computed(() =>
    (['previous', 'half', 'double', 'next'] as const).map((id) => {
      const next = editor.value?.action(id),
        current = range.value
      const disabled =
        !next ||
        !current ||
        next.end - next.start < 0.01 ||
        (Math.abs(current.start - next.start) < 0.00001 &&
          Math.abs(current.end - next.end) < 0.00001)
      return { id, disabled }
    })
  )
  function adjust(part: LoopPart, deltaPx: number, free: boolean) {
    draft.value =
      editor.value?.adjust(
        part,
        deltaPx / mix.resolveSampleTimelineScale(),
        free ? 'free' : 'snap'
      ) ?? null
  }
  function applyDraft() {
    const span = draft.value
    draft.value = null
    change(span)
  }
  function step(part: LoopPart, beats: number) {
    change(editor.value?.adjust(part, beats, 'step'))
  }
  function resize(action: LoopAction) {
    change(editor.value?.action(action))
  }
  const ordinary = mix.rulerNavigation
  let drag: { id: number; anchor: number; el: HTMLElement } | undefined
  function sec(event: PointerEvent) {
    const x = event.clientX - (event.currentTarget as HTMLElement).getBoundingClientRect().left
    const raw =
      (x + mix.timelineScrollLeft.value - TIMELINE_SIDE_PADDING_PX) /
      mix.resolveSampleTimelineScale()
    return Math.max(
      0,
      Math.min(mix.timelineDurationSec.value, event.altKey ? raw : snapToMixtapeMasterBeat(raw))
    )
  }
  function escape(e: KeyboardEvent) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    cancel()
  }
  function cancel() {
    const old = drag
    if (old) window.removeEventListener('keydown', escape, true)
    drag = undefined
    draft.value = null
    if (old?.el.hasPointerCapture(old.id)) old.el.releasePointerCapture(old.id)
  }
  function keydown(event: KeyboardEvent) {
    const command = studioTransportKey(event)
    if (
      !command ||
      event.isComposing ||
      event.defaultPrevented ||
      drag ||
      draft.value ||
      !mix.timelineDurationSec.value ||
      mix.outputRunning.value ||
      mix.transportPreloading.value ||
      mix.trackContextMenuVisible.value ||
      mix.beatAlignDialogVisible.value ||
      mix.outputDialogVisible.value ||
      mix.autoGainDialogVisible.value ||
      mix.chapterDialogVisible.value ||
      document.querySelector(
        '[aria-modal=true], .dialog-visible, :popover-open, [data-harmonize-steps]'
      ) ||
      (event.target instanceof Element &&
        event.target.closest(
          'input,textarea,select,[role=slider],[role=dialog],[role=combobox],[contenteditable=true]'
        ))
    )
      return
    if (command === 'center') {
      if (
        event.target !== document.body &&
        !(event.target instanceof Element && event.target.closest('.timeline'))
      )
        return
      if (
        audition.session.value ||
        !mix.playheadVisible.value ||
        !document.querySelector('#mixtape-studio-timeline')?.clientWidth
      )
        return
      const time = mix.playheadSec.value
      void zoomToTimelineRange(mix, time - 1, time + 1)
      return
    }
    event.preventDefault()
    if (event.repeat) return
    if (command === 'home') {
      if (audition.session.value) audition.close()
      mix.transitionNavigation.home()
      return
    }
    if (command === 'endOfMix') {
      if (audition.session.value) audition.close()
      mix.transitionAudio.seek(Math.max(0, mix.timelineDurationSec.value - 0.05))
      mix.scrollTimelineToRatio(1)
      return
    }
    if (command === 'start' || command === 'end') setPoint(command)
    else jump(command)
  }
  onMounted(() => window.addEventListener('keydown', keydown))
  onBeforeUnmount(() => window.removeEventListener('keydown', keydown))
  onBeforeUnmount(cancel)
  const navigation = {
    pointerdown(e: PointerEvent) {
      if (!e.shiftKey || e.button !== 0 || !e.isPrimary) return ordinary.pointerdown(e)
      const el = e.currentTarget as HTMLElement
      const anchor = sec(e)
      el.setPointerCapture(e.pointerId)
      drag = { id: e.pointerId, anchor, el }
      window.addEventListener('keydown', escape, true)
      draft.value = { start: anchor, end: anchor }
    },
    pointermove(e: PointerEvent) {
      if (drag?.id !== e.pointerId) return ordinary.pointermove(e)
      const point = sec(e)
      draft.value = { start: Math.min(drag.anchor, point), end: Math.max(drag.anchor, point) }
    },
    pointerup(e: PointerEvent) {
      if (drag?.id !== e.pointerId) return ordinary.pointerup(e)
      const from = drag.anchor,
        to = sec(e)
      cancel()
      if (Math.abs(to - from) < 0.001) return
      change({ start: Math.min(from, to), end: Math.max(from, to) })
    },
    pointercancel(e: PointerEvent) {
      if (drag?.id === e.pointerId) cancel()
      else ordinary.pointercancel(e)
    },
    lostpointercapture(e: PointerEvent) {
      if (drag?.id === e.pointerId) cancel()
      else ordinary.lostpointercapture(e)
    }
  }
  return {
    actions,
    resize,
    adjust,
    step,
    applyDraft,
    navigation,
    start,
    end,
    range,
    draft,
    active,
    clear,
    setPoint,
    change,
    listenTo,
    toggle,
    cancel
  }
}
