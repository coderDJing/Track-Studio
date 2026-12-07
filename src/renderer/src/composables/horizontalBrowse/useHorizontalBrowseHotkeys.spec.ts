import { describe, expect, it } from 'vitest'
import {
  isHorizontalBrowseHotCueHotkey,
  resolveHorizontalBrowseHotCueSlotByCode
} from './useHorizontalBrowseHotkeys'

const buildKeyEvent = (code: string, init: Partial<KeyboardEvent> = {}) =>
  ({
    code,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...init
  }) as KeyboardEvent

describe('resolveHorizontalBrowseHotCueSlotByCode', () => {
  it('maps main row and numpad digits 1~8 to hot cue slots A~H', () => {
    expect(resolveHorizontalBrowseHotCueSlotByCode('Digit1')).toBe(0)
    expect(resolveHorizontalBrowseHotCueSlotByCode('Digit8')).toBe(7)
    expect(resolveHorizontalBrowseHotCueSlotByCode('Numpad1')).toBe(0)
    expect(resolveHorizontalBrowseHotCueSlotByCode('Numpad8')).toBe(7)
  })

  it('ignores digits outside 1~8 and non-digit keys', () => {
    expect(resolveHorizontalBrowseHotCueSlotByCode('Digit0')).toBeNull()
    expect(resolveHorizontalBrowseHotCueSlotByCode('Digit9')).toBeNull()
    expect(resolveHorizontalBrowseHotCueSlotByCode('Numpad0')).toBeNull()
    expect(resolveHorizontalBrowseHotCueSlotByCode('Numpad9')).toBeNull()
    expect(resolveHorizontalBrowseHotCueSlotByCode('Backquote')).toBeNull()
    expect(resolveHorizontalBrowseHotCueSlotByCode('KeyA')).toBeNull()
    expect(resolveHorizontalBrowseHotCueSlotByCode('')).toBeNull()
  })
})

describe('isHorizontalBrowseHotCueHotkey', () => {
  it('accepts bare digits 1~8 for the top deck', () => {
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('Digit1'))).toBe(true)
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('Digit8'))).toBe(true)
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('Numpad3'))).toBe(true)
  })

  it('accepts Shift + main row digits 1~8 for the bottom deck', () => {
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('Digit3', { shiftKey: true }))).toBe(true)
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('Digit8', { shiftKey: true }))).toBe(true)
  })

  it('rejects Shift + numpad digits so a lost shiftKey cannot land on the wrong deck', () => {
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('Numpad3', { shiftKey: true }))).toBe(false)
  })

  it('rejects Alt, Ctrl and Meta combinations', () => {
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('Digit3', { altKey: true }))).toBe(false)
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('Digit3', { ctrlKey: true }))).toBe(false)
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('Digit3', { metaKey: true }))).toBe(false)
    expect(
      isHorizontalBrowseHotCueHotkey(buildKeyEvent('Digit3', { altKey: true, shiftKey: true }))
    ).toBe(false)
  })

  it('rejects keys that are not hot cue slots', () => {
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('Digit9'))).toBe(false)
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('Digit0'))).toBe(false)
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('Backquote'))).toBe(false)
    expect(isHorizontalBrowseHotCueHotkey(buildKeyEvent('KeyA'))).toBe(false)
  })
})
