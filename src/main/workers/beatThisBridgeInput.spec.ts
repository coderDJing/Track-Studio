// Run: pnpm exec vitest run src/main/workers/beatThisBridgeInput.spec.ts
import { EventEmitter } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  analyzeBeatGridWithBeatThisSlidingWindowsFromPcm as analyze,
  createBeatThisWindowSession,
  setBeatThisPerformanceMode
} from './beatThisAnalyzer'

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), terminate: vi.fn(), device: 'cpu' }))
vi.mock('node:child_process', () => ({ default: { spawn: mocks.spawn } }))
vi.mock('../services/childProcessRegistry', () => ({
  registerChildProcess: vi.fn(),
  terminateChildProcess: mocks.terminate
}))
vi.mock('./analysisRuntimeTuning', () => ({ lowerAnalysisProcessPriority: vi.fn() }))
vi.mock('./beatThisRuntime', () => ({
  resolveBeatThisProjectRoot: () => process.cwd(),
  normalizeBeatThisFsPath: (value: string) => value,
  resolveBeatThisRuntime: () => ({
    candidate: { command: 'test', args: [] },
    selectedDeviceArg: mocks.device
  }),
  buildBeatThisChildEnv: () => ({}),
  resetBeatThisRuntimeResolution: vi.fn()
}))

const input = { pcmData: Buffer.alloc(44100 * 4 * 8, 'test-pcm'), sampleRate: 44100, channels: 1 }

const mockProcess = (failWrite = false) => {
  const stdout = new PassThrough()
  const chunks: Buffer[] = []
  let request: { requestId: string; byteLength: number } | undefined
  let received = 0
  const stdin = new Writable({
    write(data: Buffer, _encoding, done) {
      if (!request) {
        request = JSON.parse(data.toString())
        done()
        return
      }
      chunks.push(data)
      if (failWrite) {
        done(new Error('write UNKNOWN'))
        return
      }
      received += data.length
      if (received === request.byteLength) {
        const { requestId } = request
        request = undefined
        received = 0
        stdout.write(
          JSON.stringify({ type: 'result', requestId, result: { bpm: 125, firstBeatMs: 0 } }) + '\n'
        )
      }
      done()
    }
  })
  const child = Object.assign(new EventEmitter(), { stdin, stdout, stderr: new PassThrough() })
  mocks.spawn.mockImplementationOnce(() => {
    queueMicrotask(() => stdout.write('{"type":"ready"}\n'))
    return child
  })
  return { child, chunks }
}

describe('Beat This PCM transfer', () => {
  afterEach(() => {
    setBeatThisPerformanceMode(true)
    setBeatThisPerformanceMode(false)
    mocks.device = 'cpu'
    vi.clearAllMocks()
  })

  it('replaces a reused CPU model when CUDA becomes available between tracks', async () => {
    const cpu = mockProcess()
    mockProcess()
    await analyze(input)
    await analyze(input)
    expect(mocks.spawn).toHaveBeenCalledTimes(1)
    mocks.device = 'cuda'
    await analyze(input)
    expect(cpu.child.stdin.writableEnded).toBe(true)
    expect(mocks.spawn).toHaveBeenCalledTimes(2)
    expect(mocks.spawn.mock.calls[1][1]).toContain('cuda')
  })

  it('sends bounded slices in order without changing the PCM or leaking drain listeners', async () => {
    const { child, chunks } = mockProcess()
    await expect(analyze(input)).resolves.toMatchObject({ bpm: 125 })
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((chunk) => chunk.length <= 256 * 1024)).toBe(true)
    expect(Buffer.concat(chunks).equals(input.pcmData)).toBe(true)
    expect(child.stdin.listenerCount('drain')).toBe(0)
  })

  it('retires a failed pipe before dispatching the next queued track', async () => {
    const broken = mockProcess(true)
    mockProcess()
    const first = analyze(input)
    const next = analyze(input)
    await expect(first).rejects.toThrow('write UNKNOWN')
    await expect(next).resolves.toMatchObject({ bpm: 125 })
    expect(mocks.terminate).toHaveBeenCalledWith(broken.child, 'beat-this:bridge')
    expect(mocks.spawn).toHaveBeenCalledTimes(2)
    broken.child.emit('exit', 1)
    await expect(analyze(input)).resolves.toMatchObject({ bpm: 125 })
    expect(mocks.spawn).toHaveBeenCalledTimes(2)
  })

  it('closes a broken Dynamic session without waiting for an inference response', async () => {
    const broken = mockProcess(true)
    const session = createBeatThisWindowSession()
    await expect(
      session.analyzeWindows({
        ...input,
        chunkStartAudioSec: 0,
        windows: [{ windowId: 'w0', localStartSec: 0, durationSec: 8 }]
      })
    ).rejects.toThrow('write UNKNOWN')
    expect(mocks.terminate).toHaveBeenCalledWith(broken.child, 'beat-this:dynamic-windows')
    await session.close()
  })
})
