import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { createSongBeatGridMapV2FromFixedGrid } from '../../../shared/songBeatGridMapV2'
import { hydrateSeratoTracks } from './serato'
import { writeSeratoHotCues } from './seratoMarkersWriter'

const ffmpeg = path.resolve(
  'vendor',
  'ffmpeg',
  process.platform + '-' + process.arch,
  process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
)

it.each(['aac', 'alac'])(
  'round-trips %s cues, saved loops and beatgrid without changing decoded audio',
  async (codec) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'serato-m4a-'))
    try {
      const file = path.join(dir, 'sample.m4a')
      execFileSync(ffmpeg, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=duration=2',
        '-metadata',
        'title=Original',
        '-c:a',
        codec,
        ...(codec === 'aac' ? ['-movflags', '+faststart'] : []),
        file
      ])
      const hash = () =>
        execFileSync(ffmpeg, [
          '-v',
          'error',
          '-i',
          file,
          '-map',
          '0:a:0',
          '-f',
          'hash',
          '-hash',
          'sha256',
          '-'
        ]).toString()
      const before = hash()
      const grid = createSongBeatGridMapV2FromFixedGrid({
        bpm: 120,
        firstBeatMs: 250,
        downbeatBeatOffset: 0
      })!
      const memory = [
        { sec: 0.75, comment: 'Verse' },
        { sec: 1, loopEndSec: 1.5, isLoop: true, comment: 'Loop' }
      ]
      await writeSeratoHotCues(file, [{ slot: 0, sec: 0.5, label: 'Intro' }], grid)
      await writeSeratoHotCues(file, [], undefined, memory)
      const first = await fs.readFile(file)
      await writeSeratoHotCues(file, [], undefined, memory)
      expect(await fs.readFile(file)).toEqual(first)
      expect(hash()).toBe(before)
      const { parseFile } = await import('music-metadata')
      expect((await parseFile(file)).common.title).toBe('Original')
      const result = await hydrateSeratoTracks([{ id: '1', filePath: file, cues: [] }])
      expect(result.warnings).toEqual([])
      expect(result.tracks[0].cues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'Intro', slot: 0, positionMs: 500 }),
          expect.objectContaining({ name: 'Verse', slot: 1, positionMs: 750 }),
          expect.objectContaining({ name: 'Loop', positionMs: 1000, endPositionMs: 1500 }),
          expect.objectContaining({ kind: 'grid', positionMs: 250, bpm: 120 })
        ])
      )
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  }
)
