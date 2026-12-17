// pnpm exec vitest run mixtapeShortcuts
import { it, expect } from 'vitest'
import zhCN from '../../i18n/locales/zh-CN/index'
import enUS from '../../i18n/locales/en-US/index'
import { studioTransportKey, getMixtapeShortcutGroups, transportKeys } from './mixtapeShortcuts'

function lookupLocaleKey(root: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, part) => {
    if (!acc || typeof acc !== 'object') return undefined
    return (acc as Record<string, unknown>)[part]
  }, root)
}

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
    for (const stemMode of [false, true]) {
      const groups = getMixtapeShortcutGroups(mac, stemMode)
      const keys = groups.flatMap((g) => g.rows)
      expect(keys.find((r) => r.label === 'mixtape.shortcuts.jumpTransition')?.chords).toEqual([
        transportKeys.previous,
        transportKeys.next
      ])
      expect(keys.find((r) => r.label === 'mixtape.studio.loopPoint.start')?.chords).toEqual(['['])
      expect(keys.find((r) => r.label === 'mixtape.studio.advisor.shortcut')?.chords).toEqual([
        '1–3',
        'Shift+1–3'
      ])
      expect(keys.find((r) => r.label === 'mixtape.studio.voiceoverAutoFit')?.chords).toEqual(['A'])
      for (const group of groups) {
        expect(typeof lookupLocaleKey(zhCN, group.title)).toBe('string')
        expect(typeof lookupLocaleKey(enUS, group.title)).toBe('string')
        for (const row of group.rows) {
          expect(typeof lookupLocaleKey(zhCN, row.label), `zh-CN missing ${row.label}`).toBe(
            'string'
          )
          expect(typeof lookupLocaleKey(enUS, row.label), `en-US missing ${row.label}`).toBe(
            'string'
          )
          if (row.hint) {
            expect(typeof lookupLocaleKey(zhCN, row.hint), `zh-CN missing ${row.hint}`).toBe(
              'string'
            )
            expect(typeof lookupLocaleKey(enUS, row.hint), `en-US missing ${row.hint}`).toBe(
              'string'
            )
          }
        }
      }
    }
  }
})
