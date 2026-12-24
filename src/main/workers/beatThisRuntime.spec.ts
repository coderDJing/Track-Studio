// Run: pnpm exec vitest run src/main/workers/beatThisRuntime.spec.ts
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const spawnSync = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ default: { spawnSync } }))

const gpu = 'NVIDIA GeForce RTX 3070'
const simulate = (cuda: boolean) =>
  spawnSync.mockReturnValue({
    status: 0,
    stdout: JSON.stringify({ beat_this: true, cuda, cuda_name: cuda ? gpu : '', directml: cuda })
  })

describe.runIf(process.platform === 'win32')('Windows Beat This device selection', () => {
  let dir: string
  let cache: string
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beat-device-'))
    const python = path.join(dir, 'runtime-cuda', 'python.exe')
    fs.mkdirSync(path.dirname(python))
    fs.writeFileSync(python, '')
    cache = path.join(dir, 'device.json')
    vi.stubEnv('FRKB_USER_DATA_DIR', dir)
    vi.stubEnv('FRKB_BEAT_THIS_RUNTIME_CACHE', cache)
    vi.stubEnv('FRKB_BEAT_THIS_PYTHON', python)
    vi.stubEnv('FRKB_IGNORE_BUNDLED_DEMUCS_RUNTIME', '1')
    vi.stubEnv('FRKB_APP_PACKAGED', '1')
    vi.stubEnv('FRKB_BEAT_THIS_STRICT_DEVICE_PROBE', undefined)
    vi.stubEnv('FRKB_BEAT_THIS_DEVICE', undefined)
    vi.stubEnv('FRKB_DEMUCS_ROOT', undefined)
    spawnSync.mockReset()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.useRealTimers()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('prefers CUDA over DirectML, returns the model name and rechecks after restart', async () => {
    simulate(true)
    const { resolveBeatThisRuntime } = await import('./beatThisRuntime')
    expect(resolveBeatThisRuntime()).toMatchObject({ selectedDevice: 'cuda', deviceName: gpu })
    expect(spawnSync).toHaveBeenCalledTimes(1)
    const entry = JSON.parse(fs.readFileSync(cache, 'utf8'))
    fs.writeFileSync(cache, JSON.stringify({ ...entry, processId: process.pid + 1 }))
    const { readBeatThisRuntimeCache } = await import('./beatThisRuntimeCache')
    expect(readBeatThisRuntimeCache()).toBeNull()
  })

  it('rechecks automatic CPU after a minute without persisting it', async () => {
    simulate(false)
    const { resolveBeatThisRuntime } = await import('./beatThisRuntime')
    expect(resolveBeatThisRuntime()).toMatchObject({
      selectedDevice: 'cpu',
      cpuReason: 'cudaUnavailable'
    })
    expect(fs.existsSync(cache)).toBe(false)
    simulate(true)
    vi.advanceTimersByTime(59999)
    expect(resolveBeatThisRuntime()?.selectedDevice).toBe('cpu')
    vi.advanceTimersByTime(1)
    expect(resolveBeatThisRuntime()?.selectedDevice).toBe('cuda')
  })

  it('respects an explicit CPU selection even with CUDA available', async () => {
    simulate(true)
    vi.stubEnv('FRKB_BEAT_THIS_DEVICE', 'cpu')
    const { resolveBeatThisRuntime } = await import('./beatThisRuntime')
    expect(resolveBeatThisRuntime()).toMatchObject({ selectedDevice: 'cpu', cpuReason: 'forced' })
    expect(fs.existsSync(cache)).toBe(false)
  })

  it('reports an unavailable explicit CUDA device instead of switching to CPU', async () => {
    simulate(false)
    vi.stubEnv('FRKB_BEAT_THIS_DEVICE', 'cuda')
    const { resolveBeatThisRuntime } = await import('./beatThisRuntime')
    expect(() => resolveBeatThisRuntime()).toThrow(/device unavailable/)
  })
})
