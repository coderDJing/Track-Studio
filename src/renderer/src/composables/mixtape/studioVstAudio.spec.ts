// pnpm exec vitest run studioVstAudio
import { it, expect, vi } from 'vitest'
import type { VstCommand, VstSlot } from '@shared/mixtapeVst'
import { renderVstInsert } from './studioVstAudio'

it('gates a track excerpt using source seconds before and after latency compensation', async () => {
  class TestBuffer {
    data: Float32Array[]
    sampleRate: number
    length: number
    numberOfChannels: number
    constructor(opts: AudioBufferOptions) {
      this.sampleRate = opts.sampleRate
      this.numberOfChannels = opts.numberOfChannels ?? 1
      this.length = opts.length
      this.data = Array.from({ length: this.numberOfChannels }, () => new Float32Array(opts.length))
    }
    getChannelData(i: number) {
      return this.data[i]
    }
  }
  const latency = 32
  const queue = Array<number>(latency * 2).fill(0)
  const input: number[] = []
  async function invoke(_: string, command: VstCommand) {
    if (command.action === 'start') {
      expect(command.lanes).toEqual([])
      return { session: 'gain', latency }
    }
    if (command.action === 'chunk') {
      for (const s of command.samples) {
        input.push(s)
        queue.push(s)
      }
      return Float32Array.from(queue.splice(0, command.samples.length), (x) => x * 0.5)
    }
  }
  vi.stubGlobal('AudioBuffer', TestBuffer)
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  try {
    const length = 132000
    const source = new AudioBuffer({ length, sampleRate: 10000, numberOfChannels: 2 })
    source.getChannelData(0).fill(1)
    source.getChannelData(1).fill(-1)
    const effect: VstSlot = {
      uid: 'b'.repeat(32),
      id: 'echo',
      name: 'echo',
      bypass: false,
      mix: 0.8,
      range: { start: 43, end: 43.15 },
      lanes: []
    }
    const out = await renderVstInsert(source, effect, 120, 30)
    expect(input[129999 * 2]).toBe(0)
    expect(input[130000 * 2]).toBe(1)
    expect(input[131500 * 2]).toBe(0)
    for (const i of [0, 129999, 130000, 131500, 131999]) {
      expect(out.getChannelData(0)[i]).toBe(1)
      expect(out.getChannelData(1)[i]).toBe(-1)
    }
    expect(out.getChannelData(0)[130025]).toBeCloseTo(0.8)
    for (const i of [131000, 131071, 131072, 131115, 131400]) {
      expect(out.getChannelData(0)[i]).toBeCloseTo(0.6)
      expect(out.getChannelData(1)[i]).toBeCloseTo(-0.6)
    }
    expect(source.getChannelData(0)[131072]).toBe(1)
    const curve = await renderVstInsert(
      source,
      {
        ...effect,
        mix: 0,
        lanes: [
          {
            id: -1,
            points: [
              [43.05, 0],
              [43.15, 1]
            ]
          }
        ]
      },
      120,
      30
    )
    expect(curve.getChannelData(0)[131000]).toBeCloseTo(0.75)
    expect(curve.getChannelData(1)[131072]).toBeCloseTo(-0.714)
    expect(curve.getChannelData(1)[131500]).toBe(-1)
  } finally {
    vi.unstubAllGlobals()
  }
})
