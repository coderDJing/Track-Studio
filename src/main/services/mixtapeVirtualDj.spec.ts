import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { DOMParser } from '@xmldom/xmldom'
import { virtualDjSong, mergeVirtualDj, writeVirtualDj } from './mixtapeVirtualDj'

const file = '/Music/A & B.mp3'
const clip = { startSec: 0, anchorSec: 0.4, downbeatBeatOffset: 2, bpm: 120 }
const grid = {
  filePath: file,
  timeBasisOffsetMs: 100,
  beatGridMap: {
    version: 2 as const,
    source: 'manual' as const,
    clips: [clip],
    signature: 'grid'
  }
}
const source = virtualDjSong(
  file,
  42,
  {
    originalKey: '8A',
    key: '2A',
    title: '<Mix>',
    hotCues: [
      { slot: 0, sec: 2, label: 'Intro & build' },
      { slot: 1, sec: 3, source: 'rekordbox' },
      { slot: 2, sec: 4, isLoop: true, loopEndSec: 5 }
    ]
  },
  grid
)
const parse = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml')
const read = (file: string) => fs.readFile(file, 'utf8')
let dir = ''
afterEach(async () => {
  if (dir) await fs.rm(dir, { recursive: true, force: true })
  dir = ''
})
async function database() {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'track-studio-vdj-'))
  return path.join(dir, 'database.xml')
}
const closed = async () => {}
describe('VirtualDJ database export', () => {
  it('writes source timing, source key, downbeat phase and one-based cue slots', () => {
    const { xml, added, skippedCues } = mergeVirtualDj(null, [source])
    expect([added, skippedCues]).toEqual([1, 1])
    const doc = parse(xml)
    expect(doc.getElementsByTagName('Song')[0].getAttribute('FilePath')).toBe(file)
    const scan = doc.getElementsByTagName('Scan')[0]
    expect([scan.getAttribute('Bpm'), scan.getAttribute('Key')]).toEqual(['0.500000', 'Am'])
    expect(
      Array.from(doc.getElementsByTagName('Poi'), (p) => [
        p.getAttribute('Num'),
        p.getAttribute('Pos')
      ])
    ).toEqual([
      ['', '1.300000'],
      ['1', '1.900000'],
      ['2', '3.000000']
    ])
    expect(xml).toContain('Intro &amp; build')
  })
  const old =
    '<VirtualDJ_Database Version="8.4"><!--keep--><Song FilePath="/Other"><Note/></Song><Song FilePath="/Music/A &amp; B.mp3"><Tags Title="My title"/><Scan Volume="0.8"/><Poi Type="remix" Action="play"/><Poi Num="2" Type="loop" Size="4"/><Poi Num="1" Color="blue"/><Poi Num="7" Name="keep"/></Song></VirtualDJ_Database>'
  it('preserves unrelated tracks, POIs, tags and custom attributes across repeat merges', () => {
    const result = mergeVirtualDj(old, [source])
    expect([result.matched, result.added, result.skippedCues]).toEqual([1, 0, 2])
    for (const part of [
      '<!--keep-->',
      '<Note/>',
      'Title="My title"',
      'Volume="0.8"',
      'Type="remix"',
      'Size="4"',
      'Color="blue"',
      'Name="keep"'
    ])
      expect(result.xml).toContain(part)
    expect(mergeVirtualDj(result.xml, [source]).xml).toBe(result.xml)
  })
  it('protects variable grids in either the source or the destination', () => {
    const xml = old.replace(
      'Volume="0.8"/>',
      'Bpm="0.6" Volume="0.8"/><Poi Type="beatgrid"/><Poi Type="beatgrid" Pos="5"/>'
    )
    expect(mergeVirtualDj(xml, [source])).toMatchObject({ skippedGrids: 1 })
    expect(mergeVirtualDj(xml, [source]).xml).toContain('Bpm="0.6"')
    const dynamic = virtualDjSong(
      file,
      42,
      {},
      {
        ...grid,
        beatGridMap: { ...grid.beatGridMap, clips: [clip, { ...clip, startSec: 8, bpm: 140 }] }
      }
    )
    expect(mergeVirtualDj(null, [dynamic])).toMatchObject({ skippedGrids: 1 })
    expect(mergeVirtualDj(null, [dynamic]).xml).not.toContain('Type="beatgrid"')
  })
  it('recognizes Windows drive paths independent of spelling and detects ambiguous entries', () => {
    const xml = '<VirtualDJ_Database><Song FilePath="D:\\Songs\\DEMO.wav"/></VirtualDJ_Database>'
    const s = { ...source, filePath: 'd:/songs/demo.wav' }
    expect(mergeVirtualDj(xml, [s], 'win32')).toMatchObject({ added: 0, matched: 1 })
    expect(() =>
      mergeVirtualDj(
        xml.replace(
          '</VirtualDJ_Database>',
          '<Song FilePath="D:/songs/demo.wav"/></VirtualDJ_Database>'
        ),
        [s],
        'win32'
      )
    ).toThrow('vdjConflict')
  })
  it('serializes concurrent merges and backs up the predecessor of each write', async () => {
    const dest = await database()
    const first = await writeVirtualDj(dest, [source], closed, 'create')
    expect(first.backup).toBe('')
    const original = await read(dest)
    const [a, b] = await Promise.all(
      ['b', 'c'].map((n) =>
        writeVirtualDj(dest, [{ ...source, filePath: '/' + n }], closed, 'merge')
      )
    )
    const backups = await Promise.all([read(a.backup), read(b.backup)])
    expect(backups).toContain(original)
    expect(backups.map((xml) => parse(xml).getElementsByTagName('Song').length).sort()).toEqual([
      1, 2
    ])
    expect(parse(await read(dest)).getElementsByTagName('Song').length).toBe(3)
  })
  it('requires a new file for creation and an existing file for a merge', async () => {
    const dest = await database()
    await expect(writeVirtualDj(dest, [source], closed, 'merge')).rejects.toThrow('vdjChanged')
    await fs.writeFile(dest, old)
    await expect(writeVirtualDj(dest, [source], closed, 'create')).rejects.toThrow('vdjExists')
    expect(await read(dest)).toBe(old)
    expect(await fs.readdir(dir)).toEqual(['database.xml'])
  })
  it.each([
    '',
    '<Else/>',
    '<VirtualDJ_Database><Song></VirtualDJ_Database>',
    'bad<VirtualDJ_Database/>',
    '<VirtualDJ_Database/>oops',
    '<!DOCTYPE x><VirtualDJ_Database/>'
  ])('leaves malformed or unrelated XML untouched (%s)', async (xml) => {
    const dest = await database()
    await fs.writeFile(dest, xml)
    await expect(writeVirtualDj(dest, [source], closed, 'merge')).rejects.toThrow()
    expect(await read(dest)).toBe(xml)
    expect(await fs.readdir(dir)).toEqual(['database.xml'])
  })
  it('keeps external edits and refuses to write when the application is running', async () => {
    const dest = await database()
    await fs.writeFile(dest, old)
    await expect(
      writeVirtualDj(
        dest,
        [source],
        async () => {
          throw Error('running')
        },
        'merge'
      )
    ).rejects.toThrow('running')
    expect(await read(dest)).toBe(old)
    let checks = 0
    await expect(
      writeVirtualDj(
        dest,
        [source],
        async () => {
          if (++checks === 2) await fs.writeFile(dest, old + '\n')
        },
        'merge'
      )
    ).rejects.toThrow('vdjChanged')
    expect(await read(dest)).toBe(old + '\n')
  })
})

describe('VirtualDJ Automix fade points', () => {
  const pair = { ...source, automix: { fadeStart: 3, fadeEnd: 42.125 } }
  it('updates only the requested Fade endpoints and keeps every other Automix mode and custom attribute', () => {
    const base =
      '<VirtualDJ_Database><Song FilePath="/Music/A &amp; B.mp3"><Poi Type="automix" Point="fadeStart" User="1"/><Poi Type="automix" Point="tempoStart" Pos="9"/><Poi Type="automix" Point="realEnd" Pos="60"/></Song></VirtualDJ_Database>'
    const result = mergeVirtualDj(base, [pair])
    expect(result).toMatchObject({ writtenFade: 2, skippedFade: 0 })
    expect(result.xml).toContain('Point="fadeStart" User="1" Pos="3.000000"')
    expect(result.xml).toContain('Point="fadeEnd" Pos="42.125000"')
    expect(result.xml).toContain('Point="tempoStart" Pos="9"')
    expect(result.xml).toContain('Point="realEnd" Pos="60"')
    expect(mergeVirtualDj(result.xml, [pair]).xml).toBe(result.xml)
    expect(mergeVirtualDj(result.xml, [source]).xml).toBe(result.xml)
  })
  it('preserves ambiguous destination points and an untouched opposing endpoint', () => {
    const xml = mergeVirtualDj(null, [pair]).xml
    const result = mergeVirtualDj(xml, [{ ...pair, automix: { fadeStart: 55 } }])
    expect(result).toMatchObject({ writtenFade: 0, skippedFade: 1, xml })
    const ambiguous = xml.replace(
      '</Song>',
      '<Poi Type="automix" Point="fadeStart" Pos="4"/></Song>'
    )
    expect(mergeVirtualDj(ambiguous, [pair])).toMatchObject({
      writtenFade: 0,
      skippedFade: 2,
      xml: ambiguous
    })
  })
})
