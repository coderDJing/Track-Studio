// pnpm exec vitest run studioVstStream
import { beforeEach, expect, it, vi } from 'vitest'
import type { VstCommand, VstSlot } from '@shared/mixtapeVst'
import { delayMix, openVstStream, soloVstChain } from './studioVstStream'
import { frameToSource } from './studioVstLive'
import { liveVstChannels } from './timelineTransportPlayableSource'

const ipc = vi.hoisted(() => vi.fn<(cmd: VstCommand) => Promise<unknown>>())
vi.mock('./studioVstAudio', () => ({
  vstCall: ipc,
  VstInsertError: Error,
  studioGraphError: vi.fn()
}))
vi.mock('./timelineTransportR3Source', () => ({}))
const slot = (id: string): VstSlot => ({
  id,
  uid: id.repeat(32),
  name: id,
  mix: 1,
  bypass: false,
  lanes: [
    {
      id: 1,
      points: [
        [0, 0],
        [1, 1]
      ]
    }
  ]
})
it('solos one processor during playback without changing the saved wet lanes or reopening sessions', async () => {
  const a = slot('a'),
    b = slot('b')
  a.lanes.push({
    id: -1,
    points: [
      [0, 1],
      [1, 0.5]
    ]
  })
  b.lanes.push({
    id: -1,
    points: [
      [0, 0.5],
      [1, 1]
    ]
  })
  const chain = [a, b]
  const original = structuredClone(chain)
  ipc.mockImplementation(async (req) => {
    if (req.action === 'start') return { session: req.uid, latency: 0 }
    if (req.action === 'chunk')
      return Float32Array.from(req.samples, (x) => x * (req.session === a.uid ? 2 : 3))
  })
  const stream = await openVstStream(chain, 48000, 120)
  try {
    for (const [id, expected] of [
      ['a', 1.75],
      ['b', 2.5],
      [undefined, 4.375],
      ['missing', 4.375]
    ] as const) {
      const packet = () =>
        stream.render(
          Float32Array.from({ length: 240 }, (_, i) => (i % 2 ? -1 : 1)),
          soloVstChain(chain, id),
          () => 0.5
        )
      const first = await packet()
      const second = await packet()
      if (id === 'b') {
        // The two inserts crossfade in series over exactly 240 stereo frames.
        const response = (frame: number) =>
          (1 + 0.75 * (1 - frame / 240)) * (1 + (1.5 * frame) / 240)
        expect(first[0]).toBeCloseTo(response(1), 6)
        expect(first[238]).toBeCloseTo(response(120), 6)
        expect(second[0]).toBeCloseTo(response(121), 6)
      }
      expect([...second.slice(-2)]).toEqual([expected, -expected])
    }
    expect(chain).toEqual(original)
    expect(ipc.mock.calls.filter(([req]) => req.action === 'start')).toHaveLength(2)
    b.bypass = true
    expect(soloVstChain(chain, 'b')).toBe(chain)
  } finally {
    stream.close()
  }
})
beforeEach(() => {
  ipc.mockReset()
})

it('preserves both channels of the dry signal with latency longer than a packet', () => {
  const blend = delayMix(3)
  const a = new Float32Array(4),
    b = new Float32Array(4),
    c = new Float32Array(4)
  blend(new Float32Array([0.5, -0.5, 0.2, -0.2]), a, 0.5)
  blend(new Float32Array([0.8, -0.8, 0.6, -0.6]), b, 0.5)
  blend(new Float32Array(4), c, 0)
  expect([...a]).toEqual([0, 0, 0, 0])
  expect([...b]).toEqual([0, 0, 0.25, -0.25])
  expect(c).toEqual(new Float32Array([0.2, -0.2, 0.8, -0.8]))
})
it('compensates the preceding plugin when reading automation and closes each helper once', async () => {
  ipc.mockImplementation(async (req) => {
    if (req.action === 'start') return { session: req.uid, latency: 128 }
    if (req.action === 'chunk') return req.samples.slice()
  })
  const slots = [slot('a'), slot('b')]
  const stream = await openVstStream(slots, 48000, 120)
  try {
    expect(stream.latency).toBe(256)
    await stream.render(new Float32Array(512), slots, (offset) => (256 + offset) / 512)
    const packets = ipc.mock.calls.flatMap(([c]) => (c.action === 'chunk' ? [c.controls] : []))
    expect(packets).toEqual([[[1, 0.5]], [[1, 0.25]]])
  } finally {
    stream.close()
    stream.close()
  }
  expect(ipc.mock.calls.filter(([c]) => c.action === 'close')).toHaveLength(2)
})
it('gates plugin input and delays the wet window along with both dry channels', async () => {
  const fx = { ...slot('a'), range: { start: 10.01, end: 10.03 } }
  const incoming: number[] = []
  const delayed = [0, 0, 0, 0]
  ipc.mockImplementation(async (req) => {
    if (req.action === 'start') return { session: 'rack', latency: 2 }
    if (req.action === 'chunk') {
      incoming.push(...req.samples)
      delayed.push(...req.samples)
      return Float32Array.from(delayed.splice(0, req.samples.length), (x) => x * 2)
    }
  })
  const stream = await openVstStream([fx], 48000, 120)
  const out: number[] = []
  try {
    for (let start = 0; start < 6; start += 2) {
      const data = Float32Array.from([1, -1, 1, -1])
      out.push(...(await stream.render(data, [fx], (i) => 10 + (start + i) / 100)))
      expect([...data]).toEqual([1, -1, 1, -1])
    }
    expect(incoming).toEqual([0, 0, 1, -1, 1, -1, 0, 0, 0, 0, 0, 0])
    expect(out).toEqual([0, 0, 0, 0, 1, -1, 1, -1, 2, -2, 1, -1])
  } finally {
    stream.close()
  }
})

it('keeps host wet motion out of plugin controls and aligns it to delayed dry packets', async () => {
  const fx = { ...slot('a'), mix: 0 }
  fx.lanes.push({
    id: -1,
    points: [
      [0, 0],
      [0.04, 1]
    ]
  })
  const delayed = [0, 0, 0, 0]
  ipc.mockImplementation(async (req) => {
    if (req.action === 'start') return { session: 'echo', latency: 2 }
    if (req.action === 'chunk') {
      expect(req.controls?.map((c) => c[0])).toEqual([1])
      delayed.push(...req.samples)
      return Float32Array.from(delayed.splice(0, req.samples.length), (x) => x * 2)
    }
  })
  const stream = await openVstStream([fx], 48000, 120)
  const out: number[] = []
  try {
    for (let start = 0; start < 8; start += 2)
      out.push(
        ...(await stream.render(Float32Array.from([1, -1, 1, -1]), [fx], (i) => (start + i) / 100))
      )
    expect(out).toEqual([0, 0, 0, 0, 1, -1, 1.25, -1.25, 1.5, -1.5, 1.75, -1.75, 2, -2, 2, -2])
  } finally {
    stream.close()
  }
})
it('closes earlier plugin sessions if the next processor fails to initialise', async () => {
  ipc
    .mockResolvedValueOnce({ session: 'first', latency: 0 })
    .mockRejectedValueOnce(Error('missing'))
    .mockResolvedValueOnce(undefined)
  await expect(openVstStream([slot('a'), slot('b')], 44100, 128)).rejects.toThrow()
  expect(ipc).toHaveBeenCalledWith({ action: 'close', session: 'first' })
})
it('maps repeated clips and cuts back to source frame coordinates', () => {
  const list = [
    { startFrame: 100, endFrame: 160 },
    { startFrame: 100, endFrame: 160 },
    { startFrame: 200, endFrame: 240 }
  ]
  expect([0, 59, 60, 119, 120, 160].map((f) => frameToSource(list, f))).toEqual([
    100, 159, 100, 159, 200, 240
  ])
  expect(frameToSource([], 12)).toBe(12)
})
it('keeps a bounded power-of-two stereo ring at common rates', () => {
  for (const rate of [8000, 44100, 48000, 96000, 192000]) {
    const [a, b] = liveVstChannels(rate)
    expect(a.length).toBe(b.length)
    expect(a.length & (a.length - 1)).toBe(0)
    expect(a.length).toBeGreaterThan(rate)
    expect(a === b).toBe(false)
  }
})
