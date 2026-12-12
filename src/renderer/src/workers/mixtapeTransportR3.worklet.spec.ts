import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'

type ProbeProcessor = {
  onMessage: (message: Record<string, unknown>) => Promise<void>
  process: (
    inputs: unknown[],
    outputs: Float32Array[][],
    parameters: { tempo: Float32Array }
  ) => void
}

// Render through the shipped WASM and worklet, including start-pad removal and scheduled starts.
// Run: npx vitest run src/renderer/src/workers/mixtapeTransportR3.worklet.spec.ts
const createProbe = async (sampleRate: number, options: number) => {
  let Processor: (new () => ProbeProcessor) | undefined
  const errors: unknown[] = []
  const messages: string[] = []
  let position = 0
  const scope = {
    sampleRate,
    currentTime: 0,
    console,
    WebAssembly,
    Float32Array,
    Uint8Array,
    Int32Array,
    Math,
    AudioWorkletProcessor: class {
      port = {
        postMessage: (message: { type: string; error?: unknown; seconds?: number }) => {
          messages.push(message.type)
          if (typeof message.seconds === 'number') position = message.seconds
          if (message.type === 'error') errors.push(message.error)
        }
      }
    },
    registerProcessor: (_name: string, constructor: new () => ProbeProcessor) => {
      Processor = constructor
    }
  }
  vm.createContext(scope)
  vm.runInContext(
    readFileSync('src/renderer/src/workers/mixtapeTransportR3.worklet.js', 'utf8'),
    scope
  )
  if (!Processor) throw new Error('R3 processor did not register')
  const processor = new Processor()
  await processor.onMessage({
    type: 'initialise',
    channels: 1,
    wasm: new Uint8Array(readFileSync('node_modules/@ainsej/rubberband-wasm/dist/rubberband.wasm')),
    options
  })
  expect(errors).toEqual([])
  return { scope, processor, messages, position: () => position }
}

const renderBeats = async (bpm: number, anchorSec: number, seconds = 35, offset = 0) => {
  const sampleRate = 44100
  const targetBpm = 126
  const speed = targetBpm / bpm
  const { scope, processor, messages } = await createProbe(sampleRate, 536870913)
  const source = new Float32Array(sampleRate * seconds)
  for (let beat = 0; anchorSec + (beat * 60) / bpm < seconds; beat++) {
    const start = Math.round((anchorSec + (beat * 60) / bpm) * sampleRate)
    if (start < 0) continue
    for (let frame = 0; frame < 400 && start + frame < source.length; frame++) {
      source[start + frame] = Math.exp(-frame / 60) * Math.cos(frame * 0.2)
    }
  }
  await processor.onMessage({ type: 'buffer', channels: [source], sampleRate })
  await processor.onMessage({ type: 'speed', value: speed })
  await processor.onMessage({ type: 'prepare', seconds: offset, speed })
  expect(messages).toContain('prepared')
  await processor.onMessage({ type: 'play', startTimeSec: 0.5 - anchorSec / speed })
  expect(messages).toContain('scheduled')
  const output = new Float32Array(Math.ceil((seconds / speed + 0.6) * sampleRate))
  const block = new Float32Array(128)
  const tempo = new Float32Array([speed])
  for (let frame = 0; frame < output.length; frame += 128) {
    scope.currentTime = frame / sampleRate
    processor.process([], [[block]], { tempo })
    output.set(block.subarray(0, Math.min(128, output.length - frame)), frame)
  }
  await processor.onMessage({ type: 'close' })
  const peaks: number[] = []
  let previous = -sampleRate
  for (let frame = 0; frame < output.length; frame++) {
    if (Math.abs(output[frame]) > 0.1 && frame - previous > sampleRate * 0.3) {
      peaks.push(frame / sampleRate)
      previous = frame
    }
  }
  return peaks
}

describe('R3 scheduled audio beat alignment', () => {
  it('streams VST input starting across a ring wrap and signals a missed deadline', async () => {
    const sampleRate = 48000
    const { scope, processor, messages } = await createProbe(sampleRate, 0x34000001)
    const ring = 32768
    const channels = [new Float32Array(ring), new Float32Array(ring)]
    const from = ring - 80
    await processor.onMessage({ type: 'buffer', channels, sampleRate, vstLength: sampleRate * 6 })
    const left = Float32Array.from({ length: 24000 }, (_, i) => 0.5 * Math.sin(i * 0.08))
    await processor.onMessage({ type: 'vst', from, left, right: new Float32Array(left.length) })
    expect(channels[0][0]).toBe(left[80])
    await processor.onMessage({ type: 'prepare', seconds: from / sampleRate, speed: 1 })
    await processor.onMessage({ type: 'play' })
    const block = new Float32Array(128)
    let peak = 0
    for (let i = 0; i < sampleRate; i += 128) {
      scope.currentTime = i / sampleRate
      processor.process([], [[block]], { tempo: new Float32Array([1]) })
      peak = Math.max(peak, ...block)
    }
    await processor.onMessage({ type: 'close' })
    expect(peak).toBeGreaterThan(0.3)
    expect(messages).toContain('vst-read')
    expect(messages.filter((m) => m === 'vst-starved')).toHaveLength(1)
  })
  it('changes key and auditions the original during playback, including after a running seek', async () => {
    const rate = 48000
    const { scope, processor, position } = await createProbe(rate, 0x34000001)
    const source = Float32Array.from(
      { length: rate * 10 },
      (_, i) => 0.4 * Math.sin((2 * Math.PI * i * (i < rate * 4 ? 440 : 660)) / rate)
    )
    await processor.onMessage({ type: 'buffer', channels: [source], sampleRate: rate })
    await processor.onMessage({ type: 'pitch', value: 2 ** (-1 / 12) })
    await processor.onMessage({ type: 'play' })
    const block = new Float32Array(128)
    const tempo = new Float32Array([1])
    function checkFrequency(expected: number) {
      let previous = 0
      let crossings = 0
      for (let i = 0; i < rate * 1.5; i += block.length) {
        processor.process([], [[block]], { tempo })
        for (let j = 0; j < block.length; j++) {
          if (i + j >= rate / 2 && i + j < rate * 1.5 && block[j] > 0 && previous <= 0) crossings++
          previous = block[j]
        }
        scope.currentTime += block.length / rate
      }
      expect(Math.abs(crossings - expected)).toBeLessThan(2)
    }
    checkFrequency(415.305)
    await processor.onMessage({ type: 'pitch', value: 1 })
    checkFrequency(440)
    await processor.onMessage({ type: 'seek', seconds: 5 })
    await processor.onMessage({ type: 'pitch', value: 2 ** (2 / 12) })
    checkFrequency(740.83)
    expect(position()).toBeCloseTo(6.5, 1)
    await processor.onMessage({ type: 'close' })
  })
  it('restarts attacks at the tempo clock without stretching the slice, even after seeking', async () => {
    const rate = 48000
    const { processor, scope, messages } = await createProbe(rate, 0x30000001)
    const source = new Float32Array(rate)
    for (let i = 0; i < source.length; i += 12000) {
      source[i] = 1
      source[i + 6000] = 0.5
      source[i + 11999] = 0.9
    }
    await processor.onMessage({ type: 'buffer', channels: [source], sampleRate: rate })
    await processor.onMessage({ type: 'pitch', value: 1, slices: [0, 0.25, 0.5, 0.75] })
    await processor.onMessage({ type: 'prepare', seconds: 0.125, speed: 1.5 })
    await processor.onMessage({ type: 'play' })
    const pcm = new Float32Array(128 * 360)
    for (let frame = 0; frame < pcm.length; frame += 128) {
      scope.currentTime = frame / rate
      processor.process([], [[pcm.subarray(frame, frame + 128)]], {
        tempo: new Float32Array([frame < 12000 ? 1.5 : 0.75])
      })
    }
    expect(pcm[0]).toBe(0)
    expect(pcm[2000]).toBe(0.5)
    expect(pcm[4000]).toBe(1)
    expect(pcm[10000]).toBe(0.5)
    // The tempo changes on a render quantum, the next attack follows its integral.
    const beat = 12032 + Math.ceil((36000 - 6000 - 12032 * 1.5) / 0.75)
    expect(pcm[beat]).toBe(1)
    expect(pcm[beat + 6000]).toBe(0.5)
    expect(pcm[beat + 11999]).toBeLessThan(0.01)
    expect(pcm.slice(beat + 12000, beat + 16000).some(Boolean)).toBe(false)
    expect(messages.filter((m) => m === 'ended')).toHaveLength(1)
    await processor.onMessage({ type: 'close' })
  })
  it('renders distinct drum and vocal presets and applies formant correction to pitched audio', async () => {
    const rate = 44100
    const source = Float32Array.from({ length: rate * 2 }, (_, i) => {
      const phase = (2 * Math.PI * i * 220) / rate
      return (
        0.12 * (Math.sin(phase) + Math.sin(4 * phase) + Math.sin(9 * phase) + Math.sin(11 * phase))
      )
    })
    async function render(preset: string, formants: boolean) {
      const { processor, scope } = await createProbe(rate, 0x30000001)
      await processor.onMessage({ type: 'buffer', channels: [source], sampleRate: rate })
      await processor.onMessage({ type: 'pitch', value: 2 ** (4 / 12), preset, formants })
      await processor.onMessage({ type: 'speed', value: 1.1 })
      await processor.onMessage({ type: 'play' })
      const pcm = new Float32Array(128 * 320)
      for (let i = 0; i < pcm.length; i += 128) {
        scope.currentTime = i / rate
        processor.process([], [[pcm.subarray(i, i + 128)]], { tempo: new Float32Array([1.1]) })
      }
      await processor.onMessage({ type: 'close' })
      expect(pcm.every(Number.isFinite)).toBe(true)
      expect(pcm.some((x) => Math.abs(x) > 0.05)).toBe(true)
      return pcm
    }
    const voice = await render('vocals', false)
    for (const other of [await render('vocals', true), await render('drums', false)]) {
      const difference = other.reduce((sum, x, i) => sum + Math.abs(x - voice[i]), 0) / voice.length
      expect(difference).toBeGreaterThan(0.001)
    }
  })
  it('does not restart a short prewarmed tail from the beginning', async () => {
    const peaks = await renderBeats(126, 0.2, 0.3, 0.25)
    // The only transient is at 0.2s, before the seek position.
    expect(peaks).toEqual([])
  })
  it('keeps aiSet-style 124/125 BPM grids aligned at 126 BPM through 32 seconds', async () => {
    const outgoing = await renderBeats(124, 0.00275)
    const incoming = await renderBeats(125, -0.0155)
    for (const beat of [1, 8, 32, 64]) {
      const expected = 0.5 + (beat * 60) / 126
      const nearest = (peaks: number[]) => Math.min(...peaks.map((sec) => Math.abs(sec - expected)))
      expect(nearest(outgoing)).toBeLessThan(0.001)
      expect(nearest(incoming)).toBeLessThan(0.001)
    }
  })
})
