import { monitorMaster } from './studioMasterVst'
import { soloVstChain } from './studioVstStream'
import { monitorRack } from './studioVstLive'
import { computed, ref, inject, watch, watchEffect, onScopeDispose, onMounted } from 'vue'
import type { useMixtape } from '../useMixtape'
import type { useStudioVst } from './useStudioVst'
import { fxRecorderKey } from './studioFxRecorder'
import { mergeVstLanes, useVstGestures } from './useVstGestures'
import { useVstEditor } from './useVstEditor'
import { readVstSlots, VST_MIX_ID, vstWetPoints, vstValue, type VstPoint } from '@shared/mixtapeVst'

export function useVstTake(v: ReturnType<typeof useStudioVst>, mix: ReturnType<typeof useMixtape>) {
  const recorder = inject(fxRecorderKey)
  const armed = ref(false)
  const pending = ref(false)
  const gestures = useVstGestures(v, armed)
  const { held, input, capture, release } = gestures
  const wet = computed(() => {
    const slot = v.slot.value
    if (!slot) return 0
    const touch = gestures.down.value.get(VST_MIX_ID)
    if (touch !== undefined) return touch
    if (v.param.value?.id === VST_MIX_ID) return v.value.value
    const points =
      v.traces.value.get(VST_MIX_ID) ??
      vstWetPoints(v.blockDraft.value ? { ...slot, ...v.blockDraft.value } : slot)
    return points ? vstValue(points, v.cursor.value) : slot.mix
  })
  const liveChain = computed(() => {
    const chain = readVstSlots(v.pendingChain.value ?? v.chain.value)
    const slot = chain.find((s) => s.id === v.slot.value?.id)
    if (!slot) return chain
    if (v.blockDraft.value) Object.assign(slot, v.blockDraft.value)
    const updates = new Map(v.traces.value)
    for (const [id, value] of gestures.down.value) updates.set(id, [[0, value]])
    const param = v.param.value
    const points: VstPoint[] | undefined = v.draft.value
    if (param && points) updates.set(param.id, points)
    slot.lanes = mergeVstLanes(slot.lanes, updates)
    return chain
  })
  const solo = ref<string>()
  const monitorChain = computed(() => soloVstChain(liveChain.value, solo.value))
  watch(
    [v.live, v.chain],
    ([enabled, chain]) => {
      if (!enabled || chain.length < 2 || !chain.some((s) => s.id === solo.value && !s.bypass))
        solo.value = undefined
    },
    { flush: 'sync' }
  )
  function toggleSolo(id: string) {
    if (solo.value === id) {
      solo.value = undefined
      return
    }
    if (!v.chain.value.some((s) => s.id === id && !s.bypass)) return
    v.live.value = true
    solo.value = id
  }
  watch(
    [v.live, v.trackId],
    ([enabled, id], _, cleanup) => {
      solo.value = undefined
      if (enabled && id) {
        const song = mix.tracks.value.find((t) => t.id === id)
        const unregister = (v.master ? monitorMaster : monitorRack)({
          trackId: id,
          read: (committed) =>
            committed ? (v.sample ? v.chain.value : (song?.studioVst ?? [])) : monitorChain.value,
          active: (change) => {
            v.streaming.value += change
          },
          fail() {
            mix.handleTransportStop()
            v.problem()
          }
        })
        cleanup(unregister)
      }
      if (
        !v.master &&
        v.chain.value.some((s) => !s.bypass) &&
        (mix.transportPlaying.value || mix.transportDecoding.value)
      )
        void mix.startTransportFrom(mix.playheadSec.value)
    },
    { immediate: true, flush: 'sync' }
  )
  const editor = useVstEditor(v, gestures, liveChain, armed, pending, toggle)
  let initialView: typeof v.zoom.value
  let started = false
  const previewEnd = ref<number>()
  function stopPreview() {
    if (previewEnd.value === undefined) return
    previewEnd.value = undefined
    mix.handleTransportStop()
  }
  async function preview() {
    if (previewEnd.value !== undefined) return stopPreview()
    const line = v.timeline.value
    if (!line || v.locked.value || armed.value || pending.value) return
    const { left, width } = v.view.value
    const at = (sec: number) => line.start + line.snap.timeMap.mapSourceToLocal(sec)
    const range = v.block.value
    previewEnd.value = at(range?.end ?? left + width)
    await mix.startTransportFrom(at(range?.start ?? left))
    if (!mix.transportPlaying.value) previewEnd.value = undefined
  }
  watch(mix.playheadSec, (sec) => {
    if (previewEnd.value !== undefined && mix.transportPlaying.value && sec >= previewEnd.value)
      stopPreview()
  })
  function finish(commit: boolean) {
    if (!armed.value && !pending.value) return
    const restore = armed.value
    armed.value = false
    pending.value = false
    if (started) {
      started = false
      mix.handleTransportStop()
    }
    const range = gestures.finish(commit, editor.finishTake(commit))
    if (range) v.focusRange(...range)
    else if (restore) v.zoom.value = initialView
  }
  async function toggle() {
    if (armed.value || pending.value) return finish(true)
    const line = v.timeline.value
    if (!line || !v.param.value?.automate || v.locked.value || editor.capturing.value) return
    previewEnd.value = undefined
    const range = v.block.value
    const at = (sec: number) => line.start + line.snap.timeMap.mapSourceToLocal(sec)
    const start = range ? at(range.start) : line.start
    const end = range ? at(range.end) : line.end
    const inRange = mix.playheadSec.value >= start && mix.playheadSec.value < end
    if (!mix.transportPlaying.value || !inRange) {
      pending.value = true
      started = true
      await mix.startTransportFrom(inRange ? mix.playheadSec.value : start)
      if (!pending.value) return
      pending.value = false
    }
    armed.value = mix.transportPlaying.value
    if (!armed.value) started = false
    else {
      initialView = v.zoom.value
      const span = Math.min(10, v.view.value.width)
      if (
        !v.zoom.value ||
        v.cursor.value < v.view.value.left ||
        v.cursor.value > v.view.value.left + span
      )
        v.frame(v.cursor.value - span * 0.15, span)
    }
  }
  watch(v.cursor, (now, prev) => {
    if (!armed.value) return
    if (
      now < prev - 0.01 ||
      (v.block.value && now >= v.block.value.end) ||
      mix.playheadSec.value >= (v.timeline.value?.end ?? 0)
    )
      finish(true)
    else {
      if (v.zoom.value && now > v.view.value.left + v.view.value.width * 0.92)
        v.frame(now - 0.7 * v.view.value.width, v.view.value.width)
      capture()
    }
  })
  watch(mix.transportPlaying, (on) => {
    if (!on && !mix.transportDecoding.value) previewEnd.value = undefined
    if (!on && armed.value) {
      started = false
      finish(true)
    }
  })
  watch(
    [v.inspectionId, () => v.slot.value?.id],
    () => {
      finish(false)
      gestures.finish(false)
    },
    { flush: 'sync' }
  )
  function key(e: KeyboardEvent) {
    if (previewEnd.value !== undefined && e.code === 'Escape') {
      e.preventDefault()
      e.stopImmediatePropagation()
      stopPreview()
      return
    }
    if ((armed.value || pending.value) && (e.code === 'Escape' || e.code === 'Space')) {
      e.preventDefault()
      e.stopImmediatePropagation()
      const stop = !started && e.code === 'Space'
      finish(e.code === 'Space')
      if (stop) mix.handleTransportStop()
    }
  }
  onMounted(() => {
    window.addEventListener('keydown', key, true)
    if (recorder) recorder.toggle.value = toggle
  })
  watchEffect(() => {
    if (!recorder || recorder.toggle.value !== toggle) return
    recorder.active.value = armed.value || pending.value
    recorder.disabled.value = !v.param.value?.automate || v.locked.value || editor.capturing.value
  })
  onScopeDispose(() => {
    stopPreview()
    window.removeEventListener('keydown', key, true)
    finish(false)
    if (recorder?.toggle.value === toggle) {
      recorder.active.value = false
      recorder.disabled.value = false
      recorder.toggle.value = undefined
    }
  })
  return {
    editor,
    solo,
    toggleSolo,
    gestures,
    wet,
    preview,
    previewEnd,
    toggle,
    armed,
    pending,
    held,
    input,
    release
  }
}
