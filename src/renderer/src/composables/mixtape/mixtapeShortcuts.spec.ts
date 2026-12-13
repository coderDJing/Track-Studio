// pnpm exec vitest run mixtapeShortcuts
import { it, expect } from 'vitest'
import { studioTransportKey, getMixtapeShortcutGroups, transportKeys } from './mixtapeShortcuts'
const base = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, key: '', code: '' }
it('keeps loop markers separate from transition, cue, phrase and bar navigation', () => {
  expect(studioTransportKey({ ...base, key: 'Home' })).toBe('home')
  expect(studioTransportKey({ ...base, key: 'End' })).toBe('endOfMix')
  expect(studioTransportKey({ ...base, key: 'Escape' })).toBe('center')
  expect(studioTransportKey({ ...base, shiftKey: true, key: 'Home' })).toBeUndefined()
  expect(studioTransportKey({ ...base, shiftKey: true, key: 'End' })).toBeUndefined()
  expect(studioTransportKey({ ...base, key: '[' })).toBe('start')
  expect(studioTransportKey({ ...base, code: 'BracketRight' })).toBe('end')
  expect(studioTransportKey({ ...base, ctrlKey: true, key: 'ArrowLeft' })).toBe('previous')
  expect(studioTransportKey({ ...base, metaKey: true, key: 'ArrowRight' })).toBe('next')
  for (const modifiers of [
    {},
    { altKey: true },
    { shiftKey: true },
    { shiftKey: true, metaKey: true },
    { shiftKey: true, ctrlKey: true }
  ]) {
    expect(studioTransportKey({ ...base, ...modifiers, key: 'ArrowRight' })).toBeUndefined()
  }
  expect(studioTransportKey({ ...base, ctrlKey: true, code: 'BracketLeft' })).toBeUndefined()
  for (const mac of [true, false]) {
    const keys = getMixtapeShortcutGroups(mac, false).flatMap((g) => g.rows)
    expect(keys.find((r) => r.label === 'mixtape.shortcuts.jumpTransition')?.chords).toEqual([
      transportKeys.previous,
      transportKeys.next
    ])
    expect(keys.find((r) => r.label === 'mixtape.studio.loopPoint.start')?.chords).toEqual(['['])
  }
})
