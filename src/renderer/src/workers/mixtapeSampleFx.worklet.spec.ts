import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

type Probe = {
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    params: Record<string, Float32Array>
  ): boolean
}
type Processor = new (options: { processorOptions: { echo: boolean; reverb: boolean } }) => Probe

function renderImpulse(echo: boolean, reverb: boolean, frames: number) {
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
  const node = new Processor({ processorOptions: { echo, reverb } })
  const left = new Float32Array(frames)
  const right = new Float32Array(frames)
  const inputLeft = new Float32Array(frames)
  const inputRight = new Float32Array(frames)
  inputLeft[0] = inputRight[0] = 0.5
  for (let frame = 0; frame < frames; frame += 128) {
    const range = (data: Float32Array) => data.subarray(frame, frame + 128)
    node.process([[range(inputLeft), range(inputRight)]], [[range(left), range(right)]], {
      active: Float32Array.of(1),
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
