import { describe, expect, it } from 'vitest'
import {
  decodeMidi,
  bindMidi,
  knobValue,
  midiActions,
  midiInputState,
  type MidiBindings
} from './mixtapeMidi'

const msg = (...bytes: number[]) => decodeMidi(Uint8Array.from(bytes))!
describe('MIDI learn and transport', () => {
  it('keeps note, CC, pitch bend and channel identities distinct', () => {
    expect(msg(0x92, 64, 127)).toEqual({ control: 'Note:3:64', kind: 'Note', value: 1 })
    expect(msg(0xb2, 64, 127).control).toBe('CC:3:64')
    expect(msg(0xe5, 127, 127)).toEqual({ control: 'Pitch:6', kind: 'Pitch', value: 1 })
    expect(msg(0xe5, 0, 64).value).toBe(8192 / 16383)
    expect(msg(0x82, 64, 127).value).toBe(0)
    expect(msg(0x92, 64, 0).value).toBe(0)
    for (const bytes of [[0xf8], [0x90, 60], [0xa0, 1, 1], [0xf0, 2, 0xf7], [0xb0, 255, 0]])
      expect(decodeMidi(Uint8Array.from(bytes))).toBeNull()
  })
  it('consumes the learn press, ignores repeated presses and re-arms on release', () => {
    const s = midiInputState()
    const b: MidiBindings = {}
    const on = msg(0x90, 62, 100),
      off = msg(0x80, 62, 55)
    expect(s.accept(off, b, 'play')).toBeNull()
    expect(s.accept(on, b, 'play')).toEqual({ learn: 'Note:1:62' })
    const bound = bindMidi(b, 'play', on.control)
    expect(s.accept(on, bound)).toBeNull()
    expect(s.accept(off, bound)).toBeNull()
    expect(s.accept(on, bound)?.action).toBe('play')
    expect(s.accept(msg(0x91, 62, 110), bound)).toBeNull()
  })
  it('supports CC presses and selects continuous sources only for the volume control', () => {
    const s = midiInputState(),
      cc = msg(0xb0, 1, 127),
      pitch = msg(0xe0, 1, 64)
    expect(s.accept(msg(0x90, 41, 120), {}, 'volume')).toBeNull()
    expect(s.accept(pitch, {}, 'follow')).toBeNull()
    expect(s.accept(cc, {}, 'play')?.learn).toBe('CC:1:1')
    expect(s.accept(msg(0xb0, 1, 0), {}, 'volume')?.learn).toBe('CC:1:1')
    expect(s.accept(pitch, {}, 'volume')?.learn).toBe('Pitch:1')
  })
  it('learns all three EQ bands on each available lane, with zero gain at the hardware detent', () => {
    const state = midiInputState()
    const binding = { control: 'CC:2:12' }
    for (const action of ['low3', 'mid3', 'high3'] as const) {
      expect(midiActions(4)).toContain(action)
      expect(midiActions(2)).not.toContain(action)
      expect(state.accept(msg(0x90, 12, 99), {}, action)).toBeNull()
      expect(state.accept(msg(0xb1, 12, 0), {}, action)?.learn).toBe(binding.control)
      for (const [v, k] of [
        [0, 0],
        [64, 0.5],
        [127, 1]
      ]) {
        expect(state.accept(msg(0xb1, 12, v), { [action]: binding })).toEqual({
          action,
          value: k,
          relative: false
        })
      }
      expect(
        state.accept(msg(0xb1, 12, 127), {
          [action]: { ...binding, mode: 'twosComplement' as const }
        })
      ).toEqual({ action, value: -1 / 127, relative: true })
    }
    expect(
      state.accept(msg(0xe0, 0, 64), { mid0: { control: 'Pitch:1', invert: true } })
    ).toMatchObject({ value: 0.5 })
  })
  it('replaces assignments per physical control and allows unbinding', () => {
    const solo = bindMidi({}, 'solo0', 'Note:1:44')
    const mute = bindMidi(solo, 'mute0', 'Note:1:44')
    expect(mute).toEqual({ mute0: { control: 'Note:1:44' } })
    expect(bindMidi(mute, 'mute0')).toEqual({})
    expect(midiActions(4)).toContain('solo3')
    expect(midiActions(2)).not.toContain('mute2')
  })
  it.each([
    ['twosComplement', 1, 127, 0],
    ['binaryOffset', 65, 63, 64],
    ['signBit', 1, 65, 64]
  ] as const)(
    'decodes relative %s without jumping and supports reverse',
    (mode, up, down, neutral) => {
      const binding = { mode, control: 'CC:2:54' }
      const s = midiInputState()
      for (const [v, step] of [
        [up, 1],
        [down, -1]
      ])
        expect(s.accept(msg(0xb1, 54, v), { volume: binding })).toMatchObject({
          action: 'volume',
          value: step / 127,
          relative: true
        })
      expect(s.accept(msg(0xb1, 54, neutral), { volume: binding })).toBeNull()
      expect(knobValue(up / 127, { ...binding, invert: true }).value).toBe(-1 / 127)
      expect(knobValue(0, { control: 'Pitch:2', mode, invert: true })).toEqual({
        relative: false,
        value: 1
      })
    }
  )
})
