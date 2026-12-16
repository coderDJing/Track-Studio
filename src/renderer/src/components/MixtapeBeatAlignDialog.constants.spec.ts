import { describe, expect, it } from 'vitest'
import {
  PREVIEW_SHORTCUT_BEATS,
  resolveBeatAlignShortcutAction,
  resolveBeatAlignShortcutBeats,
  type BeatAlignShortcutContext
} from './MixtapeBeatAlignDialog.constants'

const baseCtx: BeatAlignShortcutContext = {
  editable: false,
  canAdjustGrid: true,
  gridControlsDisabled: false,
  canStopPlayback: true,
  canToggleMetronome: true
}

const keyEvent = (
  overrides: Partial<
    Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'repeat'>
  >
) => ({
  key: '',
  code: '',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  ...overrides
})

describe('MixtapeBeatAlignDialog shortcuts', () => {
  it('supports two-stage Escape (blur input first, cancel dialog when unfocused)', () => {
    expect(
      resolveBeatAlignShortcutAction(keyEvent({ key: 'Escape', code: 'Escape' }), baseCtx)
    ).toBe('cancel')
    expect(
      resolveBeatAlignShortcutAction(keyEvent({ key: 'Escape', code: 'Escape' }), {
        ...baseCtx,
        editable: true
      })
    ).toBe('blur')
  })

  it('commits save with Mod+Enter even while editing BPM input', () => {
    expect(
      resolveBeatAlignShortcutAction(keyEvent({ key: 'Enter', code: 'Enter', ctrlKey: true }), {
        ...baseCtx,
        editable: true
      })
    ).toBe('save')
    expect(
      resolveBeatAlignShortcutAction(
        keyEvent({ key: 'Enter', code: 'Enter', metaKey: true }),
        baseCtx
      )
    ).toBe('save')
  })

  it('maps transport, metronome, tap BPM, downbeat, and bracket grid nudges', () => {
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: ' ', code: 'Space' }), baseCtx)).toBe(
      'toggle-playback'
    )
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: 'Home', code: 'Home' }), baseCtx)).toBe(
      'stop-to-start'
    )
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: 'm', code: 'KeyM' }), baseCtx)).toBe(
      'cycle-metronome'
    )
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: 't', code: 'KeyT' }), baseCtx)).toBe(
      'tap-bpm'
    )
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: 'd', code: 'KeyD' }), baseCtx)).toBe(
      'set-downbeat'
    )
    expect(
      resolveBeatAlignShortcutAction(keyEvent({ key: '[', code: 'BracketLeft' }), baseCtx)
    ).toBe('shift-left-small')
    expect(
      resolveBeatAlignShortcutAction(
        keyEvent({ key: '{', code: 'BracketLeft', shiftKey: true }),
        baseCtx
      )
    ).toBe('shift-left-large')
    expect(
      resolveBeatAlignShortcutAction(keyEvent({ key: ']', code: 'BracketRight' }), baseCtx)
    ).toBe('shift-right-small')
    expect(
      resolveBeatAlignShortcutAction(
        keyEvent({ key: '}', code: 'BracketRight', shiftKey: true }),
        baseCtx
      )
    ).toBe('shift-right-large')
  })

  it('respects disabled grid and editable target guards and Shift fine beat nudge', () => {
    expect(
      resolveBeatAlignShortcutAction(keyEvent({ key: 'd', code: 'KeyD' }), {
        ...baseCtx,
        gridControlsDisabled: true
      })
    ).toBeNull()
    expect(
      resolveBeatAlignShortcutAction(keyEvent({ key: 't', code: 'KeyT' }), {
        ...baseCtx,
        editable: true
      })
    ).toBeNull()
    expect(resolveBeatAlignShortcutBeats(false)).toBe(PREVIEW_SHORTCUT_BEATS)
    expect(resolveBeatAlignShortcutBeats(true)).toBe(1)
  })
})
