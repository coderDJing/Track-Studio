import { expect, it, vi, afterEach } from 'vitest'
import { streamMixEntries } from './mixtapeStreamRender'
import type { TransportEntry } from './timelineTransportAudioData'
vi.mock('./timelineTransportSync', () => ({
  applyTimelineTransportSync: () => ({ masterTrackId: '' })
}))
vi.mock('./mixtapeTempoProbe', () => ({
  createMixtapeTempoProbe: () => ({ source: {}, readTargets: () => [] })
}))
afterEach(() => vi.unstubAllGlobals())
it.each([
  [undefined, 32000],
  [0, 24000],
  [0.25, 26000],
  [2, 40000]
] as const)(
  'renders the requested ending %s, including external sample echoes and silent padding',
  async (tailSec, expectedFrames) => {
    const rate = 8000
    const open = vi.fn(),
      parts: Array<[string, number, number]> = []
    vi.stubGlobal('OfflineAudioContext', class {})
    vi.stubGlobal('window', {
      electron: {
        ipcRenderer: {
          invoke: async (_: string, p: { action: string; frames: number }) => {
            if (p.action === 'open') open(p.frames)
            if (p.action === 'peak') return { peak: 0.5, sec: 0 }
          }
        }
      }
    })
    const entries = [
      { trackId: 'song', startSec: 0, duration: 2 },
      { trackId: 'sample', sampleClip: true, startSec: 2, duration: 1 },
      { trackId: 'echo', echoTap: { sourceId: 'sample', level: 0.5 }, startSec: 3, duration: 1 }
    ] as TransportEntry[]
    await streamMixEntries(
      entries,
      rate,
      {
        tailSec,
        id: 't',
        destination: { outputFormat: 'wav', outputFilename: 'file', outputPath: '/tmp' },
        shouldAbort: () => false,
        onProgress: () => {}
      },
      async (part) => {
        parts.push([part.entry.trackId, part.start, part.end])
        return {
          getChannelData: () => new Float32Array(Math.ceil((part.end - part.start) * rate))
        }
      },
      () => {}
    )
    expect(open).toHaveBeenCalledWith(expectedFrames)
    expect(parts.find((p) => p[0] === 'sample')?.[2]).toBe(3)
    expect(parts.at(-1)?.[2]).toBe(Math.min(4, expectedFrames / rate))
  }
)

it('writes only the requested mix frames but renders the effect history of each overlapping voice', async () => {
  const rate = 8000
  const writes: { frame: number; samples: Float32Array }[] = []
  const open = vi.fn()
  vi.stubGlobal('OfflineAudioContext', class {})
  vi.stubGlobal('window', {
    electron: {
      ipcRenderer: {
        invoke: async (_: string, p: { action: string; frame: number; samples: Float32Array }) => {
          if (p.action === 'open') open(p)
          if (p.action === 'add') writes.push(p)
          if (p.action === 'peak') return { peak: 0.6, sec: 0.25 }
        }
      }
    }
  })
  const entries = [
    { trackId: 'early', startSec: 0, duration: 1 },
    { trackId: 'playing', startSec: 1, duration: 5 },
    { trackId: 'second', startSec: 4, duration: 4 },
    { trackId: 'late', startSec: 7, duration: 1 }
  ] as TransportEntry[]
  const render = vi.fn(async (part: { start: number; end: number }) => ({
    getChannelData: () =>
      Float32Array.from(
        { length: Math.round((part.end - part.start) * rate) },
        (_, i) => i + Math.round(part.start * rate)
      )
  }))
  const result = await streamMixEntries(
    entries,
    rate,
    {
      id: 's',
      destination: { outputPath: 'dir', outputFormat: 'flac', outputFilename: 'part' },
      range: { start: 3.125, end: 4.5 },
      onProgress: () => {},
      shouldAbort: () => false
    },
    render,
    () => {}
  )
  expect(render).toHaveBeenCalledTimes(2)
  expect(render.mock.calls[0][0].start).toBeLessThanOrEqual(1)
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ frames: 11000 }))
  expect(writes[0].frame).toBe(0)
  expect(writes[0].samples[0]).toBe(25000)
  expect(writes[0].samples.at(-1)).toBe(35999)
  expect(writes[1].frame).toBe(7000)
  expect(result.sec).toBe(3.375)
})
