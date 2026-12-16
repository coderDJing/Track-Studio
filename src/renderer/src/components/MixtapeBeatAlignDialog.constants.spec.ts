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
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: 'End', code: 'End' }), baseCtx)).toBe(
      'jump-to-end'
    )
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: 'h', code: 'KeyH' }), baseCtx)).toBe(
      'half-bpm'
    )
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: 'x', code: 'KeyX' }), baseCtx)).toBe(
      'double-bpm'
    )
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: 'r', code: 'KeyR' }), baseCtx)).toBe(
      'reset-grid'
    )
    expect(
      resolveBeatAlignShortcutAction(keyEvent({ key: 'PageUp', code: 'PageUp' }), baseCtx)
    ).toBe('nudge-bar-left')
    expect(
      resolveBeatAlignShortcutAction(keyEvent({ key: 'PageDown', code: 'PageDown' }), baseCtx)
    ).toBe('nudge-bar-right')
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

  it('maps dynamic grid scope, boundary deletion, and detail waveform zoom shortcuts', () => {
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: 'w', code: 'KeyW' }), baseCtx)).toBe(
      'select-whole'
    )
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: 's', code: 'KeyS' }), baseCtx)).toBe(
      'split-after'
    )
    expect(
      resolveBeatAlignShortcutAction(keyEvent({ key: 'Delete', code: 'Delete' }), baseCtx)
    ).toBeNull()
    expect(
      resolveBeatAlignShortcutAction(keyEvent({ key: 'Delete', code: 'Delete' }), {
        ...baseCtx,
        canDeleteBoundary: true
      })
    ).toBe('delete-boundary')
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: '+', code: 'Equal' }), baseCtx)).toBe(
      'zoom-in'
    )
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: '-', code: 'Minus' }), baseCtx)).toBe(
      'zoom-out'
    )
    expect(resolveBeatAlignShortcutAction(keyEvent({ key: '0', code: 'Digit0' }), baseCtx)).toBe(
      'zoom-reset'
    )
  })
})
