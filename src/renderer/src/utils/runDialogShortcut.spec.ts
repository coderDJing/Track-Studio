import { describe, expect, it, vi } from 'vitest'
import { runDialogShortcut } from './runDialogShortcut'

describe('runDialogShortcut', () => {
  it.each([{ isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }])(
    'leaves input method and already handled events alone (%o)',
    (properties) => {
      const event = new Event('keydown', { cancelable: true })
      if ('defaultPrevented' in properties) event.preventDefault()
      else Object.assign(event, properties)
      const action = vi.fn()
      runDialogShortcut(event as KeyboardEvent, action)
      expect(action).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(Boolean('defaultPrevented' in properties))
    }
  )

  it.each([false, true])(
    'consumes Enter and only acts on the initial press (repeat=%s)',
    (repeat) => {
      const event = Object.assign(new Event('keydown', { cancelable: true }), { repeat })
      const action = vi.fn()
      runDialogShortcut(event as KeyboardEvent, action)
      expect(event.defaultPrevented).toBe(true)
      expect(action).toHaveBeenCalledTimes(repeat ? 0 : 1)
    }
  )
})
