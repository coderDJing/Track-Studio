import { describe, it, expect, vi, afterEach } from 'vitest'
import { inputCountIns, scheduleTransportStart } from './timelineTransportClock'

type Processor = {
  port: { onmessage: (event: { data: string | number }) => void }
  process: (input: Float32Array[][], output: Float32Array[][]) => boolean
}
async function capture() {
  const messages: { left?: Float32Array; right?: Float32Array; done?: boolean }[] = []
  let processor!: Processor
  vi.stubGlobal('sampleRate', 8000)
  vi.stubGlobal('currentFrame', 0)
  vi.stubGlobal(
    'AudioWorkletProcessor',
    class {
      port = { postMessage: (message: (typeof messages)[number]) => messages.push(message) }
    }
  )
  vi.stubGlobal('registerProcessor', (_name: string, Type: new () => Processor) => {
    processor = new Type()
  })
  await import('../../workers/mixtapeStudioInput.worklet')
  const send = (data: string | number) => processor.port.onmessage({ data })
  const block = (n: number, input: Float32Array[]) => {
    const output = new Float32Array(n)
    processor.process([input], [[output]])
    expect(output.every((v) => v === 0)).toBe(true)
  }
  return { messages, block, send }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('studio input capture', () => {
  it('consumes one count-in only on the matching audio clock', () => {
    const context = { currentTime: 3 } as AudioContext
    inputCountIns.set(context, (start) => start + 2)
    expect(scheduleTransportStart({ currentTime: 4 } as AudioContext, 30)).toBeCloseTo(4.03)
    expect(scheduleTransportStart(context, 30)).toBe(32)
    expect(scheduleTransportStart(context, 30)).toBeCloseTo(3.03)
  })
  it('excludes the countdown down to a sample and flushes a partial mono block in stereo', async () => {
    const { send, block, messages } = await capture()
    send(3 / 8000)
    block(5, [Float32Array.of(1, 2, 3, 4, 5)])
    send('stop')
    const audio = messages.filter((m) => m.left)
    expect(audio).toHaveLength(1)
    expect(audio[0].left).toEqual(Float32Array.of(4, 5))
    expect(audio[0].right).toEqual(audio[0].left)
    expect(messages.at(-1)).toEqual({ done: true })
  })
  it('preserves stereo and closes at the source asset limit', async () => {
    const { send, block, messages } = await capture()
    send(0)
    vi.stubGlobal('currentFrame', 360 * 8000 - 2)
    block(4, [Float32Array.of(1, 2, 3, 4), Float32Array.of(5, 6, 7, 8)])
    expect(messages[0]).toEqual({ left: Float32Array.of(1, 2), right: Float32Array.of(5, 6) })
    expect(messages.at(-1)).toEqual({ done: true })
  })
})
