import { ref, onScopeDispose, watch, type ComputedRef, type Ref } from 'vue'
import {
  vstValue,
  nativeVstLanes,
  type VstControl,
  type VstEdit,
  type VstEditorUpdate,
  type VstSlot
} from '@shared/mixtapeVst'
import type { useStudioVst } from './useStudioVst'
import type { useVstGestures } from './useVstGestures'
import { vstCall } from './studioVstAudio'

export function useVstEditor(
  v: ReturnType<typeof useStudioVst>,
  gestures: ReturnType<typeof useVstGestures>,
  liveChain: ComputedRef<VstSlot[]>,
  armed: Ref<boolean>,
  pending: Ref<boolean>,
  toggleRecord: () => Promise<void>
) {
  const opened = ref(false),
    loading = ref(false)
  const capturing = ref(false)
  let requested = false
  let afterCapture: (() => void) | undefined
  function captureState() {
    if (!opened.value || capturing.value || armed.value || pending.value || v.locked.value) return
    capturing.value = requested = true
  }
  function capturePreset(store: () => void) {
    if (!opened.value) return store()
    if (capturing.value || armed.value || pending.value || v.locked.value) return
    afterCapture = store
    captureState()
  }
  const held = new Set<number>()
  const stopped = new Set<number>()
  watch(
    armed,
    (recording) => {
      if (recording) return
      // A knob can still be down when recording stops. Do not append the
      // tail of that gesture as a second, unarmed edit.
      for (const id of held) stopped.add(id)
      loose.clear()
    },
    { flush: 'sync' }
  )
  const loose = new Map<number, number>()
  let session: string | undefined
  let version = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const sent = new Map<number, number>()

  function changes() {
    const slots = liveChain.value
    const slot = slots.find((s) => s.id === v.slot.value?.id)
    const changed: VstControl[] = []
    const current = new Map<number, number>(
      slot ? nativeVstLanes(slot).map((l) => [l.id, vstValue(l.points, v.cursor.value)]) : []
    )
    for (const id of sent.keys()) {
      if (!current.has(id)) {
        const p = v.parameters.value.find((p) => p.id === id)
        if (p) current.set(id, p.value)
      }
    }
    for (const [id, value] of current) {
      if (sent.get(id) === value || held.has(id) || loose.has(id)) continue
      sent.set(id, value)
      changed.push([id, value])
      if (changed.length === 512) break
    }
    return changed
  }
  function dispose(id: string) {
    void vstCall({ action: 'close', session: id }).catch((e: unknown) =>
      console.error('VST3 editor close failed', e)
    )
  }
  function close(commit = true) {
    version++
    clearTimeout(timer)
    if (session) dispose(session)
    session = undefined
    loading.value = opened.value = false
    capturing.value = requested = false
    afterCapture = undefined
    const active = [...held, ...loose.keys()]
    if (commit && active.length) void gestures.lift(active)
    stopped.clear()
    held.clear()
    loose.clear()
    sent.clear()
  }

  let take: VstEditorUpdate | undefined
  function finishTake(commit: boolean) {
    const latest = take
    take = undefined
    if (latest && !commit) close(false)
    return latest
  }
  async function accept(edits: VstEdit[], update: VstEditorUpdate) {
    const now = Date.now(),
      released = new Set<number>()
    for (const edit of edits) {
      const id = edit.id
      const param = v.parameters.value.find((p) => p.id === id)
      if (!param) continue
      if (edit.kind === 'EndGesture') {
        held.delete(id)
        loose.delete(id)
        released.add(id)
        if (stopped.delete(id)) sent.delete(id)
        continue
      }
      if (edit.kind === 'BeginGesture') {
        stopped.delete(id)
        held.add(id)
        loose.delete(id)
        released.delete(id)
      } else if (
        !stopped.has(id) &&
        !pending.value &&
        !v.locked.value &&
        (!armed.value || param.automate) &&
        edit.kind === 'ValueChange' &&
        typeof edit.value === 'number' &&
        Number.isFinite(edit.value)
      ) {
        v.paramId.value = id
        gestures.input(edit.value, id)
        sent.set(id, edit.value)
        if (!held.has(id)) loose.set(id, now)
        released.delete(id)
      }
    }
    // Some controllers send performEdit without beginEdit / endEdit.
    for (const [id, time] of loose) {
      // Some synths report a program change with unbracketed values and
      // setDirty together. Save both parts now, without splitting the undo.
      if (now - time < 180 && (!update.state || armed.value)) continue
      loose.delete(id)
      released.add(id)
    }
    if (update.stateFailed) {
      if (!requested) {
        capturing.value = false
        afterCapture = undefined
      }
      v.reportState(false)
    }
    const state = update.state
    if (!state) {
      if (released.size) await gestures.lift([...released])
      return
    }
    // A native change can emit both endEdit and setDirty in the same tick.
    // Keep its binary state and parameter edits in a single undo step.
    // A patch is static, unlike a lane. Keep only the last one in this
    // take, and commit or discard it together with all the recorded lanes.
    sent.clear()
    if (armed.value) {
      take = update
      await gestures.lift([...released])
      return
    }
    const manual = capturing.value && !requested
    const store = manual ? afterCapture : undefined
    const token = version
    try {
      const saved = await gestures.lift([...released], update)
      if (token !== version) return
      if (saved && store) store()
      else if (manual || !saved) v.reportState(!!saved)
    } finally {
      if (manual && token === version) {
        capturing.value = false
        afterCapture = undefined
      }
    }
  }
  function failed(error: unknown) {
    close()
    console.error('VST3 native editor failed', error)
    v.editorError()
  }
  async function tick(id: string) {
    if (session !== id) return
    try {
      const recording = armed.value
      const capture = requested
      requested = false
      const result = await vstCall<VstEditorUpdate>({
        action: 'editorTick',
        capture,
        session: id,
        recording,
        controls: changes()
      })
      if (session !== id) return
      if (recording && !armed.value && result.state) return close(false)
      await accept(result.edits, result)
      if (session !== id) return
      if (result.closed) return close()
      if (result.record && !pending.value && !capturing.value) void toggleRecord()
      timer = setTimeout(() => void tick(id), 22)
    } catch (e) {
      if (session === id) failed(e)
    }
  }
  async function toggle() {
    if (opened.value || loading.value) return close()
    const uid = v.slot.value?.uid
    if (!uid || !v.hasEditor.value) return
    const token = ++version
    loading.value = true
    try {
      const id = await vstCall<string>({
        action: 'editor',
        uid,
        state: v.slot.value?.state,
        controls: changes()
      })
      if (token !== version) return dispose(id)
      session = id
      opened.value = true
      loading.value = false
      void tick(id)
    } catch (e) {
      if (token === version) failed(e)
    }
  }
  watch([v.inspectionId, () => v.slot.value?.id], () => close(false), { flush: 'sync' })
  onScopeDispose(() => close(false))
  return { toggle, opened, loading, capturing, captureState, capturePreset, finishTake }
}
