import { expect, it, vi } from 'vitest'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { readLibraryBacking } from './mixtapeStemWindow'
import { choosePhrasePitch } from '../../shared/mixtapePhraseHarmony'
const run = promisify(execFile)
const ffmpeg = resolve(
  'vendor/ffmpeg',
  process.platform + '-' + process.arch,
  process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
)
vi.mock('../ffmpeg', () => ({ resolveBundledFfmpegPath: () => ffmpeg }))
vi.mock('./mixtapeStemSeparationShared', () => ({
  runProcess: (cmd: string, args: string[]) => run(cmd, args)
}))
const separate = vi.hoisted(() => vi.fn())
vi.mock('./mixtapeStemSeparationRun', () => ({ runStemSeparation: separate }))
function note(pitchClass: number) {
  const bin = new Float64Array(12)
  bin[pitchClass] = 1
  return bin
}
it('compares all allowed shifts in the incoming role, limits changes and keeps weak or unpitched phrases in tune', () => {
  const a = note(9),
    bb = note(10),
    ab = note(8)
  for (const vocal of [true, false]) {
    expect(choosePhrasePitch([a, a], [bb, bb], vocal, 2)).toEqual({ shift: -1, measured: true })
    expect(choosePhrasePitch([a, a], [ab, ab], vocal, 2)).toEqual({ shift: 1, measured: true })
    expect(choosePhrasePitch([a], [bb], vocal, 0).shift).toBe(0)
    expect(choosePhrasePitch([a], [a], vocal, 3).shift).toBe(0)
    expect(choosePhrasePitch([a, null, null, null, null], [bb, bb, bb, bb, bb], vocal, 3)).toEqual({
      shift: 0,
      measured: false
    })
    expect(choosePhrasePitch([new Float64Array(12).fill(1 / 12)], [bb], vocal, 3).measured).toBe(
      false
    )
  }
  // G sung over C is already a fifth; moving the G accompaniment down to F
  // instead creates a fifth for a singer holding C.
  expect(choosePhrasePitch([note(0)], [note(7)], true, 2).shift).toBe(0)
  expect(choosePhrasePitch([note(0)], [note(7)], false, 2).shift).toBe(-2)
})
it('auditions each position at its own winning pitch in stereo, with speed applied once, from both isolated and unseparated inputs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'frkb-phrase-pitch-test-'))
  try {
    const tones = join(dir, 'tone.wav'),
      silent = join(dir, 'silent.wav')
    const hz = 'if(lt(t\\,4)\\,466.16376\\,415.3047)'
    await run(ffmpeg, [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.25*sin(2*PI*t*' + hz + ')|-0.25*sin(2*PI*t*' + hz + '):s=44100:d=9',
      '-c:a',
      'pcm_f32le',
      tones
    ])
    await run(ffmpeg, [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=stereo',
      '-t',
      '9',
      silent
    ])
    const stems = { vocal: tones, inst: tones, bass: silent, drums: silent }
    for (const role of ['vocal', 'instrumental'] as const) {
      for (const [start, expected] of [
        [0, -1],
        [5, 1]
      ]) {
        const bytes = await readLibraryBacking({
          filePath: tones,
          stems,
          start,
          end: start + 3.09,
          speed: 1.03,
          shift: 0,
          role,
          analysis: true,
          stereoAnalysis: true,
          pitchSearch: { starts: [0, 1, 2], limit: 2, chroma: [note(9), note(9), note(9)] }
        })
        if (!bytes || !('pcm' in bytes)) throw Error('missing PCM')
        expect(bytes.pitch).toEqual({ shift: expected, measured: true })
        expect(bytes.pcm.length / 8 / 44100).toBeCloseTo(3, 1)
        for (const ch of [0, 1]) {
          let count = 0
          for (let i = 44100; i < 88200; i++)
            if (
              bytes.pcm.readFloatLE(8 * i + 4 * ch) <= 0 &&
              bytes.pcm.readFloatLE(8 * (i + 1) + 4 * ch) > 0
            )
              count++
          expect(Math.abs(count - 440)).toBeLessThan(3)
        }
      }
    }
    separate.mockResolvedValue({
      vocalPath: tones,
      instPath: tones,
      bassPath: silent,
      drumsPath: silent
    })
    const bytes = await readLibraryBacking({
      filePath: tones,
      start: 0,
      end: 2,
      speed: 1,
      shift: 0,
      role: 'vocal',
      analysis: true,
      pitchSearch: { limit: 2, starts: [0], chroma: [note(9)] }
    })
    expect(bytes && 'pcm' in bytes && bytes.pitch?.shift).toBe(-1)
    expect(separate).toHaveBeenCalledTimes(1)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
