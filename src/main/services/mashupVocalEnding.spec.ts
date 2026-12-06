import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, it, vi } from 'vitest'
import { readLibraryBacking } from './mixtapeStemWindow'

const ffmpeg = resolve(
  'vendor/ffmpeg',
  process.platform + '-' + process.arch,
  process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
)
const run = promisify(execFile)
vi.mock('../ffmpeg', () => ({ resolveBundledFfmpegPath: () => ffmpeg }))
vi.mock('./mixtapeStemSeparationShared', () => ({
  runProcess: (command: string, args: string[]) => run(command, args)
}))
vi.mock('./mixtapeStemSeparationRun', () => ({
  runStemSeparation: async ({ filePath }: { filePath: string }) => ({
    vocalPath: filePath,
    bassPath: filePath,
    instPath: filePath,
    drumsPath: filePath
  })
}))

it.skipIf(!existsSync(ffmpeg))(
  'takes the final beat from the pitch-shifted and time-stretched stereo vocal while retaining the mono ranking reference',
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vocal-entry-test-'))
    const filePath = join(dir, 'stereo.wav')
    try {
      await run(ffmpeg, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'aevalsrc=0.25*sin(2*PI*263*t)|0.4*sin(2*PI*611*t):d=4:s=44100',
        '-c:a',
        'pcm_f32le',
        filePath
      ])
      const req = { filePath, start: 0.25, end: 3.85, shift: -2, speed: 1.2 }
      const full = await readLibraryBacking({ ...req, role: 'vocal' })
      const analysis = await readLibraryBacking({
        ...req,
        role: 'instrumental',
        analysis: true,
        vocalEntrySec: 2.48
      })
      if (
        !Buffer.isBuffer(full) ||
        Buffer.isBuffer(analysis) ||
        !('vocalEntry' in analysis) ||
        !analysis.vocalEntry
      )
        throw Error('Missing vocal PCM')
      const tail = analysis.vocalEntry
      expect(analysis.reference?.length).toBeGreaterThan(0)
      const startFrame = Math.round(2.48 * 44100)
      const expected = Buffer.alloc(tail.length)
      full.copy(expected, 0, startFrame * 8)
      expect(tail.length).toBe((3 * 44100 - startFrame) * 8)
      expect(tail.equals(expected)).toBe(true)
      expect(tail.readFloatLE(8)).not.toBe(tail.readFloatLE(12))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
)

it.skipIf(!existsSync(ffmpeg))(
  'auditions the original stereo after the selected phrase with the selected pitch and tempo',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mashup-continuation-test-'))
    try {
      const filePath = join(directory, 'hand-off.wav')
      const tone = (hz: number) => '0.2*sin(2*PI*t*if(lt(t\\,2)\\,200\\,' + hz + '))'
      await run(ffmpeg, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'aevalsrc=' + tone(500) + '|' + tone(700) + ':s=44100:d=6',
        '-c:a',
        'pcm_f32le',
        filePath
      ])
      const result = await readLibraryBacking({
        filePath,
        start: 2,
        end: 5,
        shift: 2,
        speed: 1.2,
        continuation: true
      })
      if (!Buffer.isBuffer(result)) throw Error('Expected full stereo PCM')
      expect(result.length / (8 * 44100)).toBeCloseTo(2.5, 1)
      for (const [channel, freq] of [500, 700].entries()) {
        let crossings = 0
        for (let i = 22050; i < 66150; i++)
          if (
            result.readFloatLE(8 * i + 4 * channel) <= 0 &&
            result.readFloatLE(8 * (i + 1) + 4 * channel) > 0
          )
            crossings++
        expect(Math.abs(crossings - freq * 2 ** (2 / 12))).toBeLessThan(3)
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
)
