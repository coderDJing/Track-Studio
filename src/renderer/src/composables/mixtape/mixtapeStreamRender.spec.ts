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
