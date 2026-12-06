import { monitorBands, type MonitorBand } from './laneMonitorEq'
// Web MIDI uses zero-based channels internally. Keep the device separate so two identical
// controllers can use the same notes without sharing assignments.
export const transportMidiActions = [
  'play',
  'previous',
  'next',
  'volume',
  'compare',
  'follow',
  'zoomIn',
  'zoomOut'
] as const
type LaneControl = 'solo' | 'mute' | MonitorBand
export type MidiAction = (typeof transportMidiActions)[number] | `${LaneControl}${number}`
const laneControls: LaneControl[] = ['solo', 'mute', ...monitorBands]
export function laneMidiTarget(action: MidiAction) {
  for (const control of laneControls) {
    if (action.startsWith(control)) return { control, lane: Number(action.slice(control.length)) }
  }
  return null
}
export function continuousMidiAction(action: MidiAction) {
  return action === 'volume' || monitorBands.some((band) => action.startsWith(band))
}
export const knobModes = ['absolute', 'twosComplement', 'binaryOffset', 'signBit'] as const
export type KnobMode = (typeof knobModes)[number]
export interface MidiBinding {
  control: string
  mode?: KnobMode
  invert?: boolean
}
export type MidiBindings = Partial<Record<MidiAction, MidiBinding>>
export function knobValue(normalized: number, binding: MidiBinding) {
  const mode = binding.mode
  if (!mode || mode === 'absolute' || !binding.control.startsWith('CC:'))
    return { value: binding.invert ? 1 - normalized : normalized, relative: false }
  const raw = Math.round(normalized * 127)
  let steps: number
  switch (mode) {
    case 'binaryOffset':
      steps = raw - 64
      break
    case 'signBit':
      steps = raw & 64 ? -(raw & 63) : raw
      break
    case 'twosComplement':
      steps = raw >= 64 ? raw - 128 : raw
      break
  }
  return { value: (binding.invert ? -steps : steps) / 127, relative: true }
}
export const midiActions = (lanes: number): MidiAction[] => [
  ...transportMidiActions,
  ...Array.from({ length: lanes }, (_, lane) =>
    laneControls.map((control): MidiAction => `${control}${lane}`)
  ).flat()
]
export interface MidiMessage {
  control: string
  value: number
  kind: 'CC' | 'Note' | 'Pitch'
}

export function decodeMidi(data: Uint8Array | null): MidiMessage | null {
  if (!data || data.length !== 3 || data[1] > 127 || data[2] > 127) return null
  const [status, number, raw] = data
  const cmd = status >> 4,
    channel = (status & 15) + 1
  if (cmd === 14)
    return { kind: 'Pitch', control: `Pitch:${channel}`, value: (number + (raw << 7)) / 16383 }
  if (cmd !== 8 && cmd !== 9 && cmd !== 11) return null
  const kind = cmd === 11 ? 'CC' : 'Note'
  return { kind, control: `${kind}:${channel}:${number}`, value: cmd === 8 ? 0 : raw / 127 }
}

export function bindMidi(
  current: MidiBindings,
  action: MidiAction,
  control?: string
): MidiBindings {
  const next: MidiBindings = { ...current }
  for (const key of Object.keys(next) as MidiAction[]) {
    if (key === action || next[key]?.control === control) delete next[key]
  }
  if (control) next[action] = current[action]?.control === control ? current[action] : { control }
  return next
}

// Device messages often repeat while a pad or CC button is held. Only its press edge
// triggers a toggle, including the press used to learn a binding.
type MidiInputResult =
  | { learn: string; action?: never }
  | { action: MidiAction; value: number; relative: boolean; learn?: never }
  | null
export function midiInputState() {
  const held = new Set<string>()
  return {
    reset: () => held.clear(),
    accept(message: MidiMessage, bindings: MidiBindings, learning?: MidiAction): MidiInputResult {
      const { kind, control, value } = message
      const press = value > 0 && !held.has(control)
      if (value === 0) held.delete(control)
      else held.add(control)
      if (learning) {
        const matches = continuousMidiAction(learning) ? kind !== 'Note' : kind !== 'Pitch' && press
        return matches ? { learn: control } : null
      }
      const action = (Object.keys(bindings) as MidiAction[]).find(
        (a) => bindings[a]?.control === control
      )
      if (!action || (!continuousMidiAction(action) && !press)) return null
      if (continuousMidiAction(action)) {
        const binding = bindings[action]!
        let position = value
        if (
          action !== 'volume' &&
          (kind === 'Pitch' || !binding.mode || binding.mode === 'absolute')
        ) {
          // MIDI's physical centre detent is 64 (8192 for pitch bend).
          const middle = kind === 'Pitch' ? 8192 / 16383 : 64 / 127
          position =
            value <= middle ? (0.5 * value) / middle : 0.5 + (0.5 * (value - middle)) / (1 - middle)
        }
        const movement = knobValue(position, binding)
        return movement.relative && !movement.value ? null : { action, ...movement }
      }
      return { action, value, relative: false }
    }
  }
}
