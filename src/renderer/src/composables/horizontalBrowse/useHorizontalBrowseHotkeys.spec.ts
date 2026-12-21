// Run: pnpm exec vitest run src/renderer/src/composables/horizontalBrowse/useHorizontalBrowseHotkeys.spec.ts
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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

describe('next-track trigger vs open popover hotkey isolation', () => {
  it('only marks the teleported next-track panel (never the deck trigger anchor) as hotkey-isolated', () => {
    const source = readFileSync(
      resolve(__dirname, '../../components/HorizontalBrowseNextTrack.vue'),
      'utf8'
    )
    expect(source).not.toMatch(/class="next-track-anchor"[^>]*data-horizontal-browse-next-track/)
    expect(source).toMatch(/class="next-track-panel"[\s\S]*?data-horizontal-browse-next-track/)
  })

  it('isolates the teleported pitch popover from deck hotkeys and protects tempo nudge Space activation', () => {
    const pitchSource = readFileSync(
      resolve(__dirname, '../../components/HorizontalBrowsePitchControl.vue'),
      'utf8'
    )
    expect(pitchSource).not.toMatch(/class="pitch-anchor"[^>]*data-horizontal-browse-popover/)
    expect(pitchSource).toMatch(/class="pitch-panel"[\s\S]*?data-horizontal-browse-popover/)

    const toolbarSource = readFileSync(
      resolve(__dirname, '../../components/HorizontalBrowseDeckToolbarRow.vue'),
      'utf8'
    )
    expect(toolbarSource).toMatch(
      /class="overview__toolbar-group overview__tempo-nudge-control"[\s\S]*?data-native-space-activation/
    )

    const moveButtonSource = readFileSync(
      resolve(__dirname, '../../components/HorizontalBrowseDeckMoveButton.vue'),
      'utf8'
    )
    expect(moveButtonSource).toMatch(
      /class="deck-move-button__menu[\s\S]*?data-horizontal-browse-popover/
    )
  })
})
