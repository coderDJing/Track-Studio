import type { ShortcutRegistrationFailure } from '../../../shared/playerGlobalShortcuts'

type NativeShortcuts = {
  register(accelerator: string, onPress: () => void): boolean
  unregister(accelerator: string): void
  isRegistered(accelerator: string): boolean
}

export type ShortcutBinding = {
  accelerator: string
  onPress: () => void
  optional?: boolean
}

type RegisteredBinding = ShortcutBinding & { enabled: boolean }

const aliases: Readonly<Record<string, string>> = {
  control: 'ctrl',
  option: 'alt',
  cmd: 'command',
  meta: 'super'
}

function identity(accelerator: string, platform: string) {
  const tokens = accelerator.trim().toLowerCase().split('+')
  const key = tokens.pop()?.trim()
  const modifiers = tokens.map((raw) => {
    const token = raw.trim()
    let modifier = Object.hasOwn(aliases, token) ? aliases[token] : token
    if (modifier === 'commandorcontrol' || modifier === 'cmdorctrl') {
      modifier = platform === 'darwin' ? 'command' : 'ctrl'
    }
    if (modifier === 'super' && platform === 'darwin') modifier = 'command'
    return modifier
  })
  return [...modifiers.sort(), key].join('+')
}

export function createShortcutRegistration(native: NativeShortcuts, platform: string) {
  let active = new Map<string, RegisteredBinding>()
  let staged: Map<string, RegisteredBinding> | null = null

  function release(binding: RegisteredBinding) {
    binding.enabled = false
    try {
      native.unregister(binding.accelerator)
    } catch {}
  }

  function stage(
    desired: readonly ShortcutBinding[]
  ): ShortcutRegistrationFailure | { success: true; commit(): void; rollback(): void } {
    if (staged) return { success: false, reason: 'unavailable' }
    const next = new Map<string, RegisteredBinding>()
    const added = new Map<string, RegisteredBinding>()
    staged = added
    const rollback = () => {
      if (staged !== added) return
      staged = null
      for (const binding of added.values()) release(binding)
    }

    for (const choice of desired) {
      const key = identity(choice.accelerator, platform)
      const previous = active.get(key)
      if (previous && native.isRegistered(previous.accelerator)) {
        next.set(key, previous)
        continue
      }
      if (next.has(key)) continue
      const binding = { ...choice, enabled: false }
      let reason: 'invalid' | 'conflict' = 'conflict'
      try {
        if (
          !native.isRegistered(binding.accelerator) &&
          native.register(binding.accelerator, () => {
            if (binding.enabled) binding.onPress()
          })
        ) {
          added.set(key, binding)
          next.set(key, binding)
          continue
        }
      } catch {
        reason = 'invalid'
      }
      // Backtick is unavailable on some layouts. The number keys are required.
      if (binding.optional) continue
      rollback()
      return { success: false, reason, accelerator: binding.accelerator }
    }

    return {
      success: true,
      commit() {
        if (staged !== added) return
        staged = null
        for (const [key, binding] of active) {
          if (!next.has(key)) release(binding)
        }
        for (const binding of next.values()) binding.enabled = true
        active = next
      },
      rollback
    }
  }

  function clear() {
    const pending = staged
    staged = null
    for (const binding of pending?.values() ?? []) release(binding)
    for (const [key, binding] of active) {
      if (!pending?.has(key)) release(binding)
    }
    active.clear()
  }

  return { stage, clear }
}
