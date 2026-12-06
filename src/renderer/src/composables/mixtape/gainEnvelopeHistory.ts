import { computed, shallowRef } from 'vue'
import { MIX_PARAM_UNDO_STACK_LIMIT } from './gainEnvelopeEditorConstants'
import type { MixParamUndoEntry } from './gainEnvelopeEditorTypes'

export const createGainEnvelopeHistory = (options: {
  inverse: (entry: MixParamUndoEntry) => MixParamUndoEntry | null
  restore: (entry: MixParamUndoEntry) => boolean | Promise<boolean>
  cancel: () => boolean
}) => {
  const undo = shallowRef<MixParamUndoEntry[]>([])
  const redo = shallowRef<MixParamUndoEntry[]>([])
  const push = (entry: MixParamUndoEntry) => {
    undo.value = [...undo.value, entry].slice(-MIX_PARAM_UNDO_STACK_LIMIT)
    redo.value = []
  }
  const lastUndoPresetKey = computed(() => undo.value.at(-1)?.transitionPresetKey)
  const travel = (forward: boolean, expected?: MixParamUndoEntry) => {
    if (options.cancel()) return true
    const source = forward ? redo : undo
    const target = forward ? undo : redo
    while (source.value.length) {
      const entry = source.value[source.value.length - 1]
      if (expected && entry !== expected) return false
      const remaining = source.value.slice(0, -1)
      source.value = remaining
      const inverse = options.inverse(entry)
      const transfer = () => {
        // Existing arrangement actions supply undo only; they form a redo boundary.
        target.value = inverse ? [...target.value, inverse].slice(-MIX_PARAM_UNDO_STACK_LIMIT) : []
      }
      const restored = options.restore(entry)
      if (restored instanceof Promise) {
        void restored.then((success) => {
          if (source.value !== remaining) return
          if (success) transfer()
          else source.value = [...remaining, entry]
        })
        return true
      }
      if (!restored) {
        if (expected) {
          source.value = [...remaining, entry]
          return false
        }
        continue
      }
      transfer()
      return true
    }
    return false
  }
  return {
    push,
    canUndoMixParam: computed(() => undo.value.length > 0),
    canRedoMixParam: computed(() => redo.value.length > 0),
    lastUndoPresetKey,
    undoLastTransitionPreset: (key: string) =>
      lastUndoPresetKey.value === key && travel(false, undo.value.at(-1)),
    undoLastMixParamChange: () => travel(false),
    redoLastMixParamChange: () => travel(true),
    clear: () => {
      undo.value = []
      redo.value = []
    }
  }
}
