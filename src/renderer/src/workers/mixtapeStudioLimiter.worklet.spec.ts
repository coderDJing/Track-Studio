// pnpm exec vitest run mixtapeStudioLimiter.worklet
import { it, expect, vi, afterEach } from 'vitest'

type Processor = {
  port: { onmessage: (event: { data: unknown }) => void }
  process(input: Float32Array[][], output: Float32Array[][]): boolean
}
async function create() {
  let Bus: new (options: AudioWorkletNodeOptions) => Processor
  const messages: unknown[] = []
  vi.stubGlobal(
    'AudioWorkletProcessor',
    class {
      port = { postMessage: (message: unknown) => messages.push(message) }
    }
  )
  vi.stubGlobal('registerProcessor', (name: string, processor: typeof Bus) => {
    if (name === 'mixtape-master-insert') Bus = processor
  })
  await import('./mixtapeStudioLimiter.worklet')
  const bus = new Bus!({ processorOptions: { packet: 4, delay: 8 } })
  function block(frame: number) {
    vi.stubGlobal('currentFrame', frame)
    const channel = Float32Array.from([frame, frame + 1, frame + 2, frame + 3])
    const output = [new Float32Array(4), new Float32Array(4)]
    const alive = bus.process([[channel]], [output])
    return { alive, output }
  }
  const send = (data: unknown) => bus.port.onmessage({ data })
  return { block, send, messages }
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('starts mid-quantum and outputs only returned stereo samples at a constant delay', async () => {
  const { block, send, messages } = await create()
  block(0)
  send(6)
  block(4)
  expect(messages).toEqual([])
  block(8)
  expect(messages[0]).toEqual({ offset: 0, samples: new Float32Array([6, 6, 7, 7, 8, 8, 9, 9]) })
  send(new Float32Array([0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 1, -1]))
  const { output } = block(12)
  expect([...output[0]]).toEqual([0, 0, 0.25, 0.5])
  expect([...output[1]]).toEqual([0, 0, -0.25, -0.5])
  send(new Float32Array(8))
  expect([...block(16).output[0]]).toEqual([0.75, 1, 0, 0])
  send('close')
  expect(block(20).alive).toBe(false)
})
it('stops on a missed deadline instead of sending untreated audio to the output', async () => {
  const { block, send, messages } = await create()
  send(0)
  block(0)
  block(4)
  const { output, alive } = block(8)
  expect(alive).toBe(false)
  expect(messages.at(-1)).toBe('late')
  expect([...output[0]]).toEqual([0, 0, 0, 0])
})
