import { expect, it, vi } from 'vitest'
import { createShortcutRegistration, type ShortcutBinding } from './shortcutRegistration'

function setup() {
  const registered = new Map<string, () => void>()
  const rejected = new Set<string>()
  const invalid = new Set<string>()
  const native = {
    register: vi.fn((accelerator: string, press: () => void) => {
      if (invalid.has(accelerator)) throw new TypeError('Invalid accelerator')
      if (rejected.has(accelerator)) return false
      registered.set(accelerator, press)
      return true
    }),
    unregister: vi.fn((accelerator: string) => registered.delete(accelerator)),
    isRegistered: (accelerator: string) => registered.has(accelerator)
  }
  return {
    registry: createShortcutRegistration(native, 'darwin'),
    registered,
    rejected,
    invalid,
    native
  }
}

const key = (accelerator: string, optional = false) => ({
  accelerator,
  optional,
  onPress: vi.fn()
})

function begin(
  registry: ReturnType<typeof createShortcutRegistration>,
  ...bindings: ShortcutBinding[]
) {
  const stage = registry.stage(bindings)
  if (!stage.success) throw new Error(stage.reason)
  return stage
}

it('keeps the old shortcut active while saving and rolls back a failed save', () => {
  const { registry, registered } = setup()
  const old = key('Command+1')
  const next = key('Command+2')
  begin(registry, old).commit()
  const pending = begin(registry, next)
  registered.get(old.accelerator)?.()
  registered.get(next.accelerator)?.()
  expect(old.onPress).toHaveBeenCalledTimes(1)
  expect(next.onPress).not.toHaveBeenCalled()
  pending.rollback()
  expect([...registered.keys()]).toEqual([old.accelerator])
  begin(registry, next).commit()
  expect([...registered.keys()]).toEqual([next.accelerator])
  registered.get(next.accelerator)?.()
  expect(next.onPress).toHaveBeenCalledTimes(1)
})

it.each(['conflict', 'invalid'] as const)(
  'keeps all existing seek keys when a required new key fails with %s',
  (reason) => {
    const { registry, registered, rejected, invalid } = setup()
    const previous = [key('Shift+Alt+3'), key('Shift+Alt+num3')]
    begin(registry, ...previous).commit()
    const unavailable = 'Ctrl+Shift+num3'
    const rejectedKeys = reason === 'conflict' ? rejected : invalid
    rejectedKeys.add(unavailable)
    expect(registry.stage([key('Ctrl+Shift+3'), key(unavailable)])).toEqual({
      success: false,
      reason,
      accelerator: unavailable
    })
    expect([...registered.keys()]).toEqual(previous.map((binding) => binding.accelerator))
    const optional = 'Ctrl+Shift+`'
    rejectedKeys.add(optional)
    begin(registry, key(optional, true), key('Ctrl+Shift+3')).commit()
    expect([...registered.keys()]).toEqual(['Ctrl+Shift+3'])
    begin(registry).commit()
    expect(registered.size).toBe(0)
  }
)

it('reuses an equivalent accelerator and retries a binding that is no longer active', () => {
  const { registry, registered, native } = setup()
  const previous = 'Command+Option+F'
  begin(registry, key(previous)).commit()
  begin(registry, key('Alt+Cmd+F')).commit()
  expect(native.register).toHaveBeenCalledTimes(1)
  expect(native.unregister).not.toHaveBeenCalled()
  registered.delete(previous)
  begin(registry, key('Alt+Cmd+F')).commit()
  expect([...registered.keys()]).toEqual(['Alt+Cmd+F'])
})

it('keeps the callback of a shortcut registered to another action', () => {
  const { registry, native, registered } = setup()
  const other = createShortcutRegistration(native, 'darwin')
  const focused = key('Command+F16')
  begin(other, focused).commit()
  expect(registry.stage([key(focused.accelerator)])).toMatchObject({
    success: false,
    reason: 'conflict',
    accelerator: focused.accelerator
  })
  registered.get(focused.accelerator)?.()
  expect(focused.onPress).toHaveBeenCalledTimes(1)
  expect(native.register).toHaveBeenCalledTimes(1)
})

it('releases staged and active keys on window close and ignores the late commit', () => {
  const { registry, registered } = setup()
  begin(registry, key('Ctrl+1')).commit()
  const pending = begin(registry, key('Ctrl+2'))
  registry.clear()
  const next = key('Ctrl+3')
  begin(registry, next).commit()
  pending.commit()
  expect([...registered.keys()]).toEqual([next.accelerator])
})
