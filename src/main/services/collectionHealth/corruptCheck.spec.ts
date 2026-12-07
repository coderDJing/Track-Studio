import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkLocalFileIntegrity,
  CORRUPT_DURATION_ABS_SEC,
  __corruptCheckTest
} from './corruptCheck'

const mocks = vi.hoisted(() => ({
  existsSync: vi.fn(),
  access: vi.fn(),
  stat: vi.fn(),
  execFile: vi.fn()
}))

vi.mock('node:fs', () => ({ existsSync: mocks.existsSync }))
vi.mock('node:fs/promises', () => ({
  access: mocks.access,
  stat: mocks.stat,
  constants: { R_OK: 4 }
}))
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util')
  return { execFile: Object.assign(vi.fn(), { [promisify.custom]: mocks.execFile }) }
})

const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
const ffprobeName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
const toolDir = path.resolve('test tools', 'ffmpeg')

describe('collection health corrupt check', () => {
  beforeEach(() => {
    vi.stubEnv('FRKB_FFMPEG_PATH', path.join(toolDir, ffmpegName))
    mocks.existsSync.mockImplementation(
      (target: string) => target.includes(ffmpegName) || target.includes(ffprobeName)
    )
    mocks.access.mockReset()
    mocks.stat.mockReset()
    mocks.execFile.mockReset()
    mocks.access.mockResolvedValue(undefined)
  })

  afterEach(() => vi.unstubAllEnvs())

  it('flags zero-length files without invoking ffmpeg', async () => {
    await expect(checkLocalFileIntegrity('empty.flac', 0)).resolves.toEqual({
      ok: false,
      reason: 'empty',
      cacheable: true
    })
    expect(mocks.execFile).not.toHaveBeenCalled()
  })

  it('flags unreadable files', async () => {
    mocks.access.mockRejectedValueOnce(new Error('ENOENT'))
    await expect(checkLocalFileIntegrity('missing.mp3', 128)).resolves.toEqual({
      ok: false,
      reason: 'unreadable',
      cacheable: true
    })
    expect(mocks.execFile).not.toHaveBeenCalled()
  })

  it('flags bad headers when ffprobe finds no audio stream', async () => {
    mocks.execFile.mockResolvedValueOnce({
      stdout: JSON.stringify({ format: { duration: '120' }, streams: [] })
    })
    await expect(checkLocalFileIntegrity('bad.mp3', 1024)).resolves.toEqual({
      ok: false,
      reason: 'badHeader',
      cacheable: true
    })
  })

  it('flags truncated decode when out_time is meaningfully shorter than declared', async () => {
    mocks.execFile
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          format: { duration: '100' },
          streams: [{ codec_type: 'audio' }]
        })
      })
      .mockResolvedValueOnce({
        stdout: 'out_time_us=50000000\nprogress=end\n',
        stderr: ''
      })
    await expect(checkLocalFileIntegrity('cut.flac', 4096)).resolves.toEqual({
      ok: false,
      reason: 'truncated',
      cacheable: true
    })
  })

  it('does not flag healthy files with harmless stderr when decode completes', async () => {
    mocks.execFile
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          format: { duration: '100' },
          streams: [{ codec_type: 'audio' }]
        })
      })
      .mockResolvedValueOnce({
        stdout: 'out_time_us=100000000\nprogress=end\n',
        stderr: 'Skipping 0 bytes of junk at 1234\n'
      })
    await expect(checkLocalFileIntegrity('ok.mp3', 4096)).resolves.toEqual({
      ok: true,
      cacheable: true
    })
  })

  it('flags decode failures from non-zero ffmpeg exit', async () => {
    mocks.execFile
      .mockResolvedValueOnce({
        stdout: JSON.stringify({
          format: { duration: '100' },
          streams: [{ codec_type: 'audio' }]
        })
      })
      .mockRejectedValueOnce(
        Object.assign(new Error('ffmpeg failed'), {
          stderr: 'Error while decoding stream #0:0: Invalid data found when processing input\n'
        })
      )
    await expect(checkLocalFileIntegrity('broken.flac', 4096)).resolves.toEqual({
      ok: false,
      reason: 'checksumFailed',
      cacheable: true
    })
  })

  it('skips decode when ffmpeg path is unset and file is readable', async () => {
    vi.stubEnv('FRKB_FFMPEG_PATH', '')
    await expect(checkLocalFileIntegrity('ok.wav', 2048)).resolves.toEqual({
      ok: true,
      cacheable: false
    })
    expect(mocks.execFile).not.toHaveBeenCalled()
  })

  it('keeps duration shortfall conservative', () => {
    expect(__corruptCheckTest.isDurationShortfall(10, 9)).toBe(false)
    expect(__corruptCheckTest.isDurationShortfall(100, 100 - CORRUPT_DURATION_ABS_SEC)).toBe(false)
    expect(__corruptCheckTest.isDurationShortfall(100, 90)).toBe(true)
  })
})
