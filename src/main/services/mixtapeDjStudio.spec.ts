import { afterEach, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { readDjStudioEdit } from './djStudioMixEdits'
import { djStudioCues, openDjStudioDatabase } from './mixtapeDjStudio'

const roots: string[] = []
afterEach(async () => {
  for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true })
})

it('uses beat positions for cue seconds and preserves the labels of pads beyond H', () => {
  const cues = djStudioCues({
    bpmLine: [
      { beatNr: 0, time: -0.2 },
      { beatNr: 8, time: 3.8 },
      { beatNr: 16, time: 6.8 }
    ],
    cueData: {
      hotCuePoints: [
        { beat: -1 },
        { beat: 12, time: 99, name: 'Break' },
        ...Array(6).fill({ beat: -1 }),
        { beat: 16 }
      ],
      memCuePoints: [{ beat: 8, name: 'Hook' }],
      systemCuePoints: [{ beat: 0 }, { beat: 4 }]
    }
  })
  expect(cues.hotCues).toMatchObject([{ slot: 1, sec: 5.3, label: 'Break' }])
  expect(cues.memoryCues).toMatchObject([
    { comment: 'Hot Cue 9', sec: 6.8 },
    { comment: 'Hook', sec: 3.8 },
    { comment: 'Mix In', sec: 0 },
    { comment: 'Mix Out', sec: 1.8 }
  ])
})

it('selects the latest extant revision, ignores deleted projects and keeps repeated or unavailable entries in order', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'djs-spec-'))
  roots.push(dir)
  async function put(name: string, value: unknown, extra = '') {
    const file = path.join(dir, name)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, JSON.stringify(value) + extra)
  }
  await put('projects-meta-table/p', {
    name: 'Dance',
    versions: [{ key: 'old' }, { key: 'new' }, { key: 'gone' }]
  })
  await put('projects-meta-table/q', { name: 'Gone', isDeleted: true, versions: [{ key: 'old' }] })
  await put('projects-table/old', { mixList: [{ libraryKey: 'old_file' }] })
  await put(
    'projects-table/new',
    { mixList: ['a', 'x', 'a'].map((libraryKey) => ({ libraryKey })) },
    ' extra'
  )
  await put('audio-library-table/7/a', {
    key: 'a',
    externalRec: { fileLocationPath: 'C:\\sets\\a.wav' }
  })
  const db = await openDjStudioDatabase(dir)
  expect(db.projects).toEqual([{ key: 'new', name: 'Dance', count: 3 }])
  const tracks = await db.tracks('new')
  expect(tracks.map((t) => t.key)).toEqual(['a', 'x', 'a'])
  expect(tracks[0]).toMatchObject({ location: 'C:\\sets\\a.wav', audio: null })
  await expect(db.tracks('../old')).rejects.toThrow()
})

it('imports representable semitone shifts and reports fractional or out-of-range pitches', async () => {
  for (const pitch of [-2, 1, 0, 1.5, 14]) {
    const edit = await readDjStudioEdit('/db', 'v', {}, { key: 'v/a' }, 120, async (file) => {
      if (file.includes('mix-data-table'))
        return { pitch, mixMap: [{ time: 0, duration: 0.5, trackBeatIx: 0 }] }
      return {}
    })
    const valid = Number.isInteger(pitch) && Math.abs(pitch) <= 12
    expect(edit?.pitchSemitones).toBe(valid && pitch ? pitch : undefined)
    expect(edit?.omissions.includes('pitch')).toBe(!valid)
  }
})
