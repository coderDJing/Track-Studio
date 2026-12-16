import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import {
  bindMidi,
  decodeMidi,
  midiActions,
  knobModes,
  type KnobMode,
  midiInputState,
  type MidiAction,
  type MidiBindings
} from './mixtapeMidi'

const deviceKey = 'frkb_mixtape_midi_device'
const prefix = 'frkb_mixtape_midi_bindings_'
const actions = midiActions(4)
function parseBindings(raw: unknown): MidiBindings {
  const result: MidiBindings = {}
  if (!raw || typeof raw !== 'object') return result
  const source =
    'bindings' in raw && raw.bindings && typeof raw.bindings === 'object'
      ? (raw.bindings as Record<string, unknown>)
      : (raw as Record<string, unknown>)
  for (const action of actions) {
    const entry = source[action] as
      { control?: unknown; mode?: unknown; invert?: unknown } | undefined
    if (!entry || typeof entry !== 'object') continue
    const c = entry.control
    if (typeof c === 'string' && /^(?:Pitch:\d{1,2}|(?:Note|CC):\d{1,2}:\d{1,3})$/.test(c))
      result[action] = {
        control: c,
        mode: knobModes.includes(entry.mode as KnobMode) ? (entry.mode as KnobMode) : undefined,
        invert: entry.invert === true
      }
  }
  return result
}
function readBindings(id: string): MidiBindings {
  try {
    return parseBindings(JSON.parse(localStorage.getItem(prefix + id) || '{}'))
  } catch {
    return {}
  }
}
function savedDevice() {
  try {
    const v = JSON.parse(localStorage.getItem(deviceKey) || 'null')
    if (v && typeof v.id === 'string' && typeof v.name === 'string')
      return { id: v.id as string, name: v.name as string }
  } catch {}
  return { id: '', name: '' }
}

export function useMixtapeMidi(
  dispatch: (action: MidiAction, value: number, relative: boolean) => void,
  blocked: () => boolean
) {
  const panel = ref(false)
  const ports = shallowRef<{ id: string; name: string }[]>([])
  const device = ref(savedDevice())
  const bindings = ref(readBindings(device.value.id))
  const learning = ref<MidiAction>()
  const status = ref<'idle' | 'connecting' | 'ready' | 'denied' | 'failed'>('idle')
  const connected = computed(
    () => !!device.value.id && ports.value.some((p) => p.id === device.value.id)
  )
  const inputState = midiInputState()
  let access: MIDIAccess | undefined
  let input: MIDIInput | undefined
  let disposed = false

  function saveBinding(action: MidiAction, control?: string) {
    if (!device.value.id) return
    const next = bindMidi(readBindings(device.value.id), action, control)
    localStorage.setItem(prefix + device.value.id, JSON.stringify(next))
    bindings.value = next
    learning.value = undefined
  }
  function clearAllBindings() {
    if (!device.value.id) return
    localStorage.setItem(prefix + device.value.id, JSON.stringify({}))
    bindings.value = {}
    learning.value = undefined
  }
  function importBindings(raw: unknown): number {
    if (!device.value.id) return 0
    const parsed = parseBindings(raw)
    const count = Object.keys(parsed).length
    if (!count) return 0
    localStorage.setItem(prefix + device.value.id, JSON.stringify(parsed))
    bindings.value = parsed
    learning.value = undefined
    return count
  }
  function knobOptions(action: MidiAction, options: { mode?: KnobMode; invert?: boolean }) {
    const next = readBindings(device.value.id)
    const binding = next[action]
    if (!binding) return
    next[action] = { ...binding, ...options }
    localStorage.setItem(prefix + device.value.id, JSON.stringify(next))
    bindings.value = next
  }
  function receive(e: MIDIMessageEvent) {
    if (!document.hasFocus()) return
    const msg = decodeMidi(e.data)
    if (!msg) return
    const result = inputState.accept(msg, bindings.value, panel.value ? learning.value : undefined)
    if (result?.learn && learning.value) saveBinding(learning.value, result.learn)
    else if (
      result?.action &&
      !panel.value &&
      !blocked() &&
      !document.querySelector('dialog[open], [aria-modal="true"], .dialog-visible')
    )
      dispatch(result.action, result.value, result.relative)
  }
  function route() {
    if (!access || disposed) return
    const live: MIDIInput[] = []
    access.inputs.forEach((p) => {
      if (p.state === 'connected') live.push(p)
    })
    ports.value = live.map((p) => ({ id: p.id, name: p.name || p.manufacturer || p.id }))
    const next = live.find((p) => p.id === device.value.id)
    if (input === next) return
    if (input) {
      input.onmidimessage = null
      void input.close().catch(() => {})
    }
    inputState.reset()
    learning.value = undefined
    input = next
    if (next) {
      status.value = 'ready'
      next.onmidimessage = receive
      void next.open().catch(() => {
        if (next === input && !disposed) status.value = 'failed'
      })
    }
  }
  async function connect() {
    if (disposed || status.value === 'connecting') return
    if (access) {
      if (status.value === 'failed' && input) {
        input.onmidimessage = null
        input = undefined
      }
      status.value = 'ready'
      route()
      return
    }
    status.value = 'connecting'
    try {
      const a = await navigator.requestMIDIAccess({ sysex: false })
      if (disposed) return
      access = a
      a.onstatechange = route
      status.value = 'ready'
      route()
    } catch (e) {
      status.value =
        e instanceof DOMException && (e.name === 'SecurityError' || e.name === 'NotAllowedError')
          ? 'denied'
          : 'failed'
    }
  }
  function select(id: string) {
    device.value = ports.value.find((p) => p.id === id) ?? { id: '', name: '' }
    localStorage.setItem(deviceKey, JSON.stringify(device.value))
    bindings.value = readBindings(device.value.id)
    learning.value = undefined
    route()
  }
  function sync(e: StorageEvent) {
    if (e.key !== null && e.key !== deviceKey && e.key !== prefix + device.value.id) return
    device.value = savedDevice()
    bindings.value = readBindings(device.value.id)
    learning.value = undefined
    route()
    if (device.value.id && !access) void connect()
  }
  function close() {
    panel.value = false
    learning.value = undefined
  }
  onMounted(() => {
    window.addEventListener('blur', inputState.reset)
    window.addEventListener('storage', sync)
    if (device.value.id) void connect()
  })
  onUnmounted(() => {
    disposed = true
    window.removeEventListener('blur', inputState.reset)
    window.removeEventListener('storage', sync)
    if (access) access.onstatechange = null
    if (input) {
      input.onmidimessage = null
      void input.close().catch(() => {})
    }
  })
  return {
    panel,
    ports,
    device,
    bindings,
    learning,
    status,
    connected,
    select,
    connect,
    saveBinding,
    clearAllBindings,
    importBindings,
    knobOptions,
    close,
    open() {
      panel.value = true
      void connect()
    }
  }
}
