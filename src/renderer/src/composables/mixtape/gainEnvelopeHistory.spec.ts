// Run: pnpm exec vitest run src/renderer/src/composables/mixtape/gainEnvelopeHistory.spec.ts
import { describe, expect, it, vi } from 'vitest'
import type { MixParamUndoEntry } from './gainEnvelopeEditorTypes'
import { createGainEnvelopeHistory } from './gainEnvelopeHistory'

function createHistory() {
  const history = createGainEnvelopeHistory({
    inverse: (entry) =>
      entry.type === 'external' && entry.redo
        ? { ...entry, undo: entry.redo, redo: entry.undo }
        : null,
    restore: (entry) => (entry.type === 'external' ? entry.undo() : false),
    cancel: () => false
  })
  const edit = (
    transitionPresetKey?: string
  ): Extract<MixParamUndoEntry, { type: 'external' }> => ({
    type: 'external',
    undo: vi.fn(() => true),
    redo: vi.fn(() => true),
    transitionPresetKey
  })
  return { history, edit }
}

describe('Mixtape transition preset undo', () => {
  it('only restores the latest edit if it is a preset for the selected transition', () => {
    const { history, edit } = createHistory()
    const preset = edit('a:b')
    const unrelated = edit()
    history.push(preset)
    history.push(unrelated)

    expect(history.undoLastTransitionPreset('a:b')).toBe(false)
    expect(unrelated.undo).not.toHaveBeenCalled()
    expect(history.undoLastMixParamChange()).toBe(true)
    expect(history.undoLastTransitionPreset('b:c')).toBe(false)
    expect(history.undoLastTransitionPreset('a:b')).toBe(true)
    expect(preset.undo).toHaveBeenCalledOnce()

    expect(history.redoLastMixParamChange()).toBe(true)
    expect(history.lastUndoPresetKey.value).toBe('a:b')
    expect(preset.redo).toHaveBeenCalledOnce()
  })

  it('keeps the preset and the earlier edit if the preset could not be restored', () => {
    const { history, edit } = createHistory()
    const earlier = edit()
    history.push(earlier)
    history.push({ ...edit('a:b'), undo: () => false })

    expect(history.undoLastTransitionPreset('a:b')).toBe(false)
    expect(history.lastUndoPresetKey.value).toBe('a:b')
    expect(earlier.undo).not.toHaveBeenCalled()
    expect(history.canRedoMixParam.value).toBe(false)
  })
})
