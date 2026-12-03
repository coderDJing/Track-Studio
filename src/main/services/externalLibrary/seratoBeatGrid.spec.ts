import { expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { getTrackMetadata } from 'serato-connect'
import { createSongBeatGridMapV2FromClips } from '../../../shared/songBeatGridMapV2'
import { hydrateSeratoTracks } from './serato'
import { writeSeratoHotCues } from './seratoMarkersWriter'
import { captureSourceVersions, recyclableSources } from './sourceRetention'

it('writes Serato cue and tempo changes inside a WAV ID3 chunk and keeps PCM intact', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'serato-tags-'))
  try {
    const file = path.join(folder, 'track.wav')
    const wave = Buffer.alloc(46)
    wave.write('RIFF')
    wave.writeUInt32LE(38, 4)
    wave.write('WAVEfmt ', 8)
    wave.writeUInt32LE(16, 16)
    wave.writeUInt16LE(1, 20)
    wave.writeUInt16LE(1, 22)
    wave.writeUInt32LE(44100, 24)
    wave.writeUInt32LE(88200, 28)
    wave.writeUInt16LE(2, 32)
    wave.writeUInt16LE(16, 34)
    wave.write('data', 36)
    wave.writeUInt32LE(2, 40)
    wave.writeInt16LE(1234, 44)
    await fs.writeFile(file, wave)
    const grid = createSongBeatGridMapV2FromClips(
      [
        { startSec: 0, anchorSec: 0.25, downbeatBeatOffset: 1, bpm: 120 },
        { startSec: 4.75, anchorSec: 4.75, downbeatBeatOffset: 0, bpm: 150 }
      ],
      'manual'
    )!
    for (let i = 0; i < 2; i++)
      await writeSeratoHotCues(file, [{ slot: 2, sec: 1, label: 'drop' }], grid)
    const memory = [
      { sec: 1.5, comment: 'Verse', color: '#010203' },
      { sec: 2, isLoop: true, loopEndSec: 3, comment: 'Saved loop' }
    ]
    await writeSeratoHotCues(file, [], undefined, memory)
    const firstWrite = await fs.readFile(file)
    await writeSeratoHotCues(file, [], undefined, memory)
    expect(await fs.readFile(file)).toEqual(firstWrite)
    await expect(
      writeSeratoHotCues(
        file,
        [],
        undefined,
        Array.from({ length: 8 }, (_, i) => ({ sec: 4 + i }))
      )
    ).rejects.toThrow('槽位已满')
    expect(await fs.readFile(file)).toEqual(firstWrite)
    const updated = await fs.readFile(file)
    expect(updated.subarray(8, wave.length)).toEqual(wave.subarray(8))
    expect(updated.readUInt32LE(4)).toBe(updated.length - 8)
    const tags = await getTrackMetadata(file)
    expect(tags?.markers?.cuePoints).toMatchObject([
      { index: 0, position: 1500, name: 'Verse', color: { r: 1, g: 2, b: 3 } },
      { index: 2, position: 1000, name: 'drop' }
    ])
    expect(tags?.markers?.loops).toMatchObject([
      { index: 0, startPosition: 2000, endPosition: 3000, name: 'Saved loop' }
    ])
    const hydrated = await hydrateSeratoTracks([{ id: 'test', filePath: file, cues: [] }])
    expect(hydrated.tracks[0].cues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'hotCue', slot: 0, positionMs: 1500 }),
        expect.objectContaining({ kind: 'loop', slot: undefined, endPositionMs: 3000 })
      ])
    )
    expect(tags?.beatgrid?.markers).toMatchObject([
      { position: 0.75, beatsToNext: 8 },
      { position: 4.75, bpm: 150 }
    ])
  } finally {
    await fs.rm(folder, { recursive: true, force: true })
  }
})

it('reads saved cues from the ID3 chunk of an AIFF file', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'serato-aiff-'))
  try {
    const file = path.join(folder, 'one.aiff')
    // One sample of mono 8 kHz PCM in an AIFF COMM/SSND container.
    await fs.writeFile(
      file,
      Buffer.from(
        'Rk9STQAAADBBSUZGQ09NTQAAABIAAQAAAAEAEEAL+gAAAAAAAABTU05EAAAACgAAAAAAAAAAAAA=',
        'base64'
      )
    )
    await writeSeratoHotCues(file, [], undefined, [{ sec: 0, comment: 'Start' }])
    const { tracks, warnings } = await hydrateSeratoTracks([{ id: '1', filePath: file, cues: [] }])
    expect(warnings).toEqual([])
    expect(tracks[0].cues).toMatchObject([
      { kind: 'hotCue', slot: 0, positionMs: 0, name: 'Start' }
    ])
  } finally {
    await fs.rm(folder, { recursive: true, force: true })
  }
})

it('recycles only confirmed independent source files, including when paths alias each other', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dj-retention-'))
  try {
    const a = path.join(folder, 'original'),
      b = path.join(folder, 'stored'),
      alias = path.join(folder, 'alias')
    await fs.writeFile(a, 'song')
    await fs.copyFile(a, b)
    await fs.link(b, alias)
    const versions = await captureSourceVersions([a, alias])
    expect(await recyclableSources([a, alias], [b, b], [b], versions)).toEqual([
      expect.objectContaining({ filePath: a })
    ])
    expect(await recyclableSources([a], [b], [], versions)).toEqual([])
    expect(
      await recyclableSources(
        [a],
        [path.join(folder, 'gone')],
        [path.join(folder, 'gone')],
        versions
      )
    ).toEqual([])
  } finally {
    await fs.rm(folder, { recursive: true, force: true })
  }
})
