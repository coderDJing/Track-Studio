import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

type Probe = {
  port: { onmessage: (event: { data: { effect: string; value: number; bands: number } }) => void }
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    params: Record<string, Float32Array>
  ): boolean
}
type Processor = new (options: {
  processorOptions: { echo: boolean; reverb: boolean; room?: string; routeBands?: boolean }
}) => Probe

function renderImpulse(
  echo: boolean,
  reverb: boolean,
  frames: number,
  room?: string,
  mask?: number,
  preview?: number
) {
  let Processor: Processor | undefined
  runInNewContext(readFileSync('src/renderer/src/workers/mixtapeSampleFx.worklet.js', 'utf8'), {
    sampleRate: 48000,
    AudioWorkletProcessor: class {
      port = {}
    },
    registerProcessor(_name: string, processor: Processor) {
      Processor = processor
    }
  })
  if (!Processor) throw new Error('Sample FX processor did not register')
  const node = new Processor({ processorOptions: { echo, reverb, room, routeBands: !!mask } })
  if (preview) node.port.onmessage({ data: { effect: room ?? 'echo', value: 1, bands: preview } })
  const left = new Float32Array(frames)
  const right = new Float32Array(frames)
  const inputLeft = new Float32Array(frames)
  const inputRight = new Float32Array(frames)
  inputLeft[0] = inputRight[0] = 0.5
  for (let frame = 0; frame < frames; frame += 128) {
    if (preview && frame === 128)
      node.port.onmessage({ data: { effect: room ?? 'echo', value: 0, bands: preview } })
    const range = (data: Float32Array) => data.subarray(frame, frame + 128)
    node.process([[range(inputLeft), range(inputRight)]], [[range(left), range(right)]], {
      active: Float32Array.of(1),
      echoBands: Float32Array.of(mask ?? 7),
      reverbBands: Float32Array.of(mask ?? 7),
      echoDelay: Float32Array.of(0.25),
      echoSend: Float32Array.of(frame === 0 ? 1 : 0),
      reverbSend: Float32Array.of(frame === 0 ? 1 : 0)
    })
  }
  return { left, right }
}

describe('Mixtape sample DSP', () => {
  it('returns a wet echo on the half-beat and keeps damped feedback after the send closes', () => {
    const { left, right } = renderImpulse(true, false, 26000)
    expect(left.slice(0, 12000).every((sample) => sample === 0)).toBe(true)
    expect(left[12000]).toBe(0.5)
    expect(right[12000]).toBe(0.5)
    expect(left[24000]).toBeGreaterThan(0.075)
    expect(left[24000]).toBeLessThan(0.15)
  })

  it('preserves the stereo spread of the reverb and decays with the send closed', () => {
    const { left, right } = renderImpulse(false, true, 6 * 48000)
    expect(left.findIndex((sample) => sample !== 0)).toBe(Math.floor((1116 * 48000) / 44100))
    expect(right.findIndex((sample) => sample !== 0)).toBe(Math.floor((1139 * 48000) / 44100))
    const peak = (data: Float32Array) =>
      data.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0)
    expect(peak(left.subarray(48000, 96000))).toBeGreaterThan(0.0001)
    expect(peak(left.subarray(5 * 48000))).toBeLessThan(0.0001)
  })
})

it('routes audition bands on a live bus initially created for full spectrum playback', () => {
  const levels = (ch: Float32Array) => ch.reduce((total, v) => total + v * v, 0)
  for (const room of ['plateHall', undefined]) {
    const wet = (mask?: number, preview?: number) =>
      levels(renderImpulse(!room, !!room, 18000, room, mask, preview).left)
    expect(wet(undefined, 2)).toBeCloseTo(wet(2), 6)
    expect(wet(undefined, 2)).toBeLessThan(wet())
  }
})
it('combines early stereo plate reflections with a diffuse hall tail', () => {
  const { left, right } = renderImpulse(false, true, 3 * 48000, 'plateHall')
  const first = (ch: Float32Array) => ch.findIndex((x) => x !== 0)
  const energy = (ch: Float32Array) => ch.reduce((sum, x) => sum + x * x, 0)
  expect(first(left)).toBeLessThan(0.02 * 48000)
  expect(first(right)).toBeGreaterThan(first(left))
  const late = energy(left.subarray(48000, 96000))
  expect(late).toBeGreaterThan(1e-6)
  expect(energy(left.subarray(96000))).toBeLessThan(late)
  expect(energy(renderImpulse(false, true, 48000, 'plateHall', 2).left)).toBeLessThan(energy(left))
})

it('distinguishes short room reflections, hall decay, and band-limited reverb', () => {
  const wet = (room: string) => renderImpulse(false, true, 96000, room).left
  const hall = wet('hall'),
    room = wet('room'),
    band = wet('reverbFilter')
  const first = (data: Float32Array) => data.findIndex((x) => x !== 0)
  const energy = (data: Float32Array) => data.reduce((sum, x) => sum + x * x, 0)
  expect(first(hall)).toBeGreaterThan(first(band))
  expect(first(room)).toBeLessThan(first(band))
  expect(energy(hall.slice(48000))).toBeGreaterThan(energy(room.slice(48000)) * 100)
  expect(energy(band)).toBeGreaterThan(0)
  expect(energy(band)).toBeLessThan(energy(wet('reverb')))
})
it.each(['echo', 'reverb'])('feeds only the routed spectrum into the %s tail', (name) => {
  const send = (mask: number) =>
    renderImpulse(name === 'echo', name === 'reverb', 33500, undefined, mask).left
  const full = send(7),
    bass = send(1),
    rest = send(6)
  let max = 0,
    change = 0
  for (let i = 0; i < full.length; i++) {
    max = Math.max(max, Math.abs(full[i] - bass[i] - rest[i]))
    change += Math.abs(full[i] - bass[i])
  }
  expect(max).toBeLessThan(0.00001)
  expect(change).toBeGreaterThan(0.001)
})
