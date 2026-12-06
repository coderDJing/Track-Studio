import { expect, it, vi } from 'vitest'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { findLibraryBackings } from './mixtapeLibraryMatch'
import { readLibraryBacking } from './mixtapeStemWindow'
import { matchPlacements } from './mixtapeMatchPlacements'
import { readyMatchStems } from '../../shared/mixtapeLibraryMatch'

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
vi.mock('./libraryStemSeparationService', () => ({
  getLibraryStemStatusSnapshot: async () => ({ status: 'idle' })
}))
vi.mock('../libraryDb', () => ({ getLibraryDb: () => ({}) }))
vi.mock('./cacheMaintenance', () => ({ findSongListRoot: async () => '' }))
vi.mock('../libraryCacheDb', () => ({
  loadExternalAnalysisCacheEntryByFilePath: async () => undefined
}))

it('finds the unmarked sung return on the right channel, ignores synth bleed and one-bar breathing, and auditions that same stem', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vocal-candidate-test-'))
  try {
    const tone = async (name: string, expression: string) => {
      const file = join(dir, name + '.wav')
      await run(ffmpeg, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'aevalsrc=' + expression + ':s=24000:d=26',
        '-c:a',
        'pcm_f32le',
        file
      ])
      return file
    }
    const synth = 'sin(2*PI*718*t)'
    const voice = '0.26*sin(2*PI*307*t)*(lt(t\\,4)+between(t\\,8\\,12)+gte(t\\,14))'
    const vocal = await tone('voice', '0.035*' + synth + '|0.035*' + synth + '+' + voice)
    const inst = await tone('synth', '0.3*' + synth + '|0.3*' + synth)
    const drums = await tone('drums', '0|0')
    const info = {
      key: '7B',
      bpm: 120,
      durationSec: 26,
      stemStatus: 'ready',
      stemVocalPath: vocal,
      stemInstPath: inst,
      stemDrumsPath: drums,
      stemBassPath: drums
    }
    const input = {
      scanVocalEntry: true,
      target: { filePath: inst, info },
      key: '7B',
      bpm: 120,
      duration: 4,
      filePath: 'source'
    }
    for (const role of ['instrumental', 'vocal'] as const) {
      const result = await findLibraryBackings({ ...input, role })
      expect(
        result?.[0]?.placements?.filter((p) => p.vocalEntry).map((p) => [p.start, p.bar])
      ).toEqual([[8, 5]])
      expect(result?.[0]?.start).toBe(8)
    }
    const audio = await readLibraryBacking({
      filePath: inst,
      stems: readyMatchStems(info),
      start: 8,
      end: 10,
      role: 'vocal',
      speed: 1,
      shift: 0
    })
    if (!Buffer.isBuffer(audio)) throw Error('Expected stereo PCM')
    expect(audio.length).toBe(2 * 44100 * 8)
    let crossings = 0
    for (let i = 0; i < 44100; i++)
      if (audio.readFloatLE(i * 8 + 4) <= 0 && audio.readFloatLE((i + 1) * 8 + 4) > 0) crossings++
    expect(Math.abs(crossings - 307)).toBeLessThan(3)
    expect(separate).not.toHaveBeenCalled()
    // Unseparated EQ/library tracks use the preview separator and reuse its compact analysis.
    separate.mockResolvedValue({
      vocalPath: vocal,
      drumsPath: drums,
      instPath: inst,
      bassPath: drums
    })
    const raw = {
      ...input,
      target: { filePath: inst, info: { bpm: 120, key: '7B', durationSec: 26 } }
    }
    for (let i = 0; i < 2; i++) expect((await findLibraryBackings(raw))?.[0]?.start).toBe(8)
    expect(separate).toHaveBeenCalledTimes(1)
    // Continuous singing and an instrumental-only track each have no return.
    for (const expression of ['0|0.2*sin(2*PI*307*t)', '0.035*' + synth + '|0.035*' + synth]) {
      const path = await tone(expression.startsWith('0|') ? 'continuous' : 'bleed', expression)
      const result = await findLibraryBackings({
        ...input,
        target: { filePath: inst, info: { ...info, stemVocalPath: path } }
      })
      expect(result?.[0]?.placements?.filter((p) => p.vocalEntry)).toEqual([])
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('counts quiet bars on the local grid, excludes the outro and never infers a pause across a phase reset', () => {
  const step = 0.125,
    levels = new Float32Array(64 / step)
  levels.fill(0.2, 0, 8 / step)
  levels.fill(0.2, 12 / step, 14 / step)
  levels.fill(0.2, 16 / step, 18 / step)
  levels.fill(0.2, 22.5 / step, 30 / step)
  levels.fill(0.2, 38.5 / step)
  const result = matchPlacements({
    grid: {
      version: 2,
      source: 'manual',
      clips: [
        { startSec: 0, anchorSec: 0, bpm: 120, downbeatBeatOffset: 0 },
        { startSec: 16, anchorSec: 16.5, bpm: 120, downbeatBeatOffset: 0 }
      ]
    },
    bpm: 120,
    firstBeatMs: 0,
    offset: 0,
    seconds: 64,
    projectBpm: 120,
    duration: 4,
    shift: 0,
    sections: [],
    cues: [
      { sec: 12, slot: 0, label: 'A', comment: 'Groove' },
      { sec: 36.5, slot: 1, label: 'B', comment: 'Outro' }
    ],
    vocal: false,
    source: {},
    repeated: false,
    vocalFrames: { levels, step }
  })
  expect(result.placements.filter((p) => p.vocalEntry).map((p) => p.start)).toEqual([12, 22.5])
  expect(result.placements.find((p) => p.start === 12)?.label).toBe('Groove')
})
