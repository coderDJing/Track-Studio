import { afterEach, beforeEach, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { associateImport, bindImportSources, exportCounter } from './usbImportOrigins'
import { audioIdentity, matchImportAudio, type MatchedAudio } from './usbImportIdentity'
import { testUsbCatalog } from './usbSyncFixtures'
import { planDisk } from './usbSyncDisk'

let dir: string
let root: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'usb-origin-'))
  root = path.join(dir, 'device')
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})
const make = async (relative: string, tag: number, data = 8) => {
  const file = path.join(dir, relative)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, Buffer.from([73, 68, 51, 4, 0, 0, 0, 0, 0, 1, tag, 255, 251, 0, data]))
  return file
}
const source = async (file: string): Promise<MatchedAudio> => ({
  ...(await audioIdentity(file)),
  matches: {}
})
const entry = (file: string, id = 9) => ({
  file,
  size: 15,
  masterDbId: 3000000000,
  masterContentId: id,
  information: 3,
  cue: 0,
  analysis: 4
})
it('prefers an exact collection path over other records with the same audio', async () => {
  const a = entry(await make('a/file.mp3', 1))
  const b = entry(await make('b/file.mp3', 1), 10)
  const src = await source(a.file)
  await bindImportSources([src], root, async () => [b, a])
  expect(src.collection).toEqual(a)
  const alias = { ...(await source(a.file)), aliases: [b.file] }
  await expect(bindImportSources([alias], root, async () => [a, b])).rejects.toThrow(/多条/)
})
it('accepts separate collection dates and rejects malformed calendar values', async () => {
  const sourceRow = entry(await make('a/file.mp3', 1))
  const src = await source(sourceRow.file)
  const dated = { ...sourceRow, dateCreated: '2024-02-29', dateAdded: '2026-01-01' }
  await bindImportSources([src], root, async () => [dated])
  expect(src.collection).toEqual(dated)
  for (const invalid of [{ dateCreated: '2025-02-29' }, { dateAdded: '2024-12-07 12:00' }])
    await expect(
      bindImportSources([src], root, async () => [{ ...dated, ...invalid }])
    ).rejects.toThrow(/来源记录无效/)
})
it('matches relocated and retagged audio but rejects ambiguous copies and the device itself', async () => {
  const a = entry(await make('a/file.mp3', 1))
  const b = entry(await make('b/file.mp3', 2), 10)
  const different = entry(await make('c/file.mp3', 3, 9), 11)
  const usb = entry(await make('device/file.mp3', 4), 12)
  const src = await source(await make('source/file.mp3', 5))
  await bindImportSources([src], root, async () => [different, usb])
  expect(src.collection).toBeUndefined()
  await expect(bindImportSources([src], root, async () => [a, b])).rejects.toThrow(/多条/)
  await bindImportSources([src], root, async () => [a, different, usb])
  expect(src.collection).toEqual(a)
})
it('stops when the desktop owner points to different audio on the drive', async () => {
  const a = entry(await make('a/file.mp3', 1))
  await make('device/Contents/renamed.mp3', 1, 19)
  const catalog = testUsbCatalog()
  Object.assign(catalog.content[0], {
    masterDbId: a.masterDbId,
    masterContentId: a.masterContentId,
    path: '/Contents/renamed.mp3'
  })
  await expect(
    matchImportAudio([a.file], root, { deviceLibrary: catalog }, new Map(), async (list) => {
      list[0].collection = a
    })
  ).rejects.toThrow(/来源编号与设备音频不符/)
})
it('relinks old rows without a tag change and leaves an unchanged reimport alone', () => {
  const row = testUsbCatalog().content[0]
  const a = entry('a.mp3')
  const claimed = new Set<string>()
  expect(associateImport(row, a, claimed, false)).toBe(true)
  expect(row).toMatchObject({ masterContentId: 9, masterDbId: a.masterDbId })
  const first = structuredClone(row)
  expect(associateImport(row, a, claimed, false)).toBe(false)
  expect(row).toEqual(first)
  expect(() => associateImport(testUsbCatalog().content[1], a, claimed, false)).toThrow(/已关联/)
  row.informationUpdateCount = 2
  associateImport(row, a, claimed, true)
  expect(row.informationUpdateCount).not.toBe(3)
  expect(exportCounter(0, 0)).not.toBe(0)
  expect(exportCounter(3, 4)).toBe(3)
})
function refreshed() {
  const base = testUsbCatalog()
  base.content.forEach((row, i) =>
    Object.assign(row, {
      masterDbId: 123,
      masterContentId: 90 + i,
      analysedBits: 41,
      contentLink: 0x0c0700,
      informationUpdateCount: 1,
      path: '/Contents/' + i + '.mp3',
      analysisDataFilePath: '/PIONEER/USBANLZ/P000/0000000' + i + '/ANLZ0000.DAT'
    })
  )
  const one = structuredClone(base)
  Object.assign(one.content[0], {
    title: 'Native',
    analysedBits: 105,
    contentLink: 0x0d0700,
    informationUpdateCount: 3
  })
  const device = structuredClone(one)
  device.content[0].analysedBits = 41
  return {
    root: '',
    stage: '',
    directory: '',
    revision: 'test',
    errors: [],
    legacyOne: true,
    hashes: new Map([['exportSyncCore.db', 'real']]),
    base,
    one,
    device,
    ext: Buffer.from('fixture')
  }
}
it('accepts a matched native rewrite only for a verified live pair and physical snapshot', () => {
  const disk = refreshed()
  expect(planDisk(disk).report.state).toBe('pending')
  expect(planDisk({ ...disk, legacyOne: false }).report.state).toBe('pending')
  expect(planDisk(disk).catalog?.content[0].title).toBe('Native')
  expect(planDisk({ ...disk, recoveredBase: true }).report.state).toBe('protected')
  for (const patch of [
    { path: '/changed.mp3' },
    { masterContentId: 88 },
    { informationUpdateCount: 1 },
    { fileSize: 121 },
    { rating: 8 }
  ]) {
    const pair = refreshed()
    for (const c of [pair.device, pair.one]) Object.assign(c.content[0], patch)
    expect(planDisk(pair).report.state).toBe('protected')
  }
  disk.device.content[0].informationUpdateCount = 99
  expect(planDisk(disk).report.state).toBe('protected')
})
it('keeps repeated members intact when the native export inserts another list at the front', () => {
  const disk = refreshed()
  for (const c of [disk.one, disk.device]) {
    c.playlist[0].sequenceNo = 1
    c.playlist.push({ ...c.playlist[0], name: 'New', playlist_id: 2, sequenceNo: 0 })
    c.playlist_content.push({ playlist_id: 2, sequenceNo: 1, content_id: 1 })
  }
  expect(planDisk(disk).report.state).toBe('pending')
  for (const c of [disk.one, disk.device]) c.playlist_content.splice(2, 1)
  expect(planDisk(disk).report.state).toBe('protected')
})

function restoredPlaylist() {
  const disk = refreshed()
  for (const [index, row] of disk.base.content.entries()) {
    Object.assign(row, {
      informationUpdateCount: index ? null : 5,
      cueUpdateCount: null,
      analysisDataUpdateCount: null
    })
    for (const c of [disk.one, disk.device])
      Object.assign(c.content[index], {
        analysedBits: c === disk.one ? 105 : 41,
        contentLink: c === disk.one ? 0x0d0700 : 0x0c0700,
        informationUpdateCount: 3,
        analysisDataUpdateCount: 4,
        cueUpdateCount: c === disk.one ? '' : 0
      })
  }
  return disk
}

it('recognizes a full same-analysis playlist replacement on both verified snapshot layouts', () => {
  const disk = restoredPlaylist()
  for (const legacyOne of [true, false]) {
    const result = planDisk({ ...disk, legacyOne })
    expect(result.report.state).toBe('pending')
    expect(result.catalog?.content[0]).toMatchObject({
      title: 'Native',
      analysedBits: 105,
      contentLink: 0x0d0700
    })
    expect(disk.device.content[0]).toMatchObject({ analysedBits: 41, contentLink: 0x0c0700 })
  }
  expect(planDisk({ ...disk, recoveredBase: true }).report.state).toBe('protected')
  expect(planDisk({ ...disk, ext: undefined }).report.state).toBe('protected')
})

it('accepts a restored order but rejects a changed duplicate count or another playlist edit', () => {
  const disk = restoredPlaylist()
  for (const c of [disk.one, disk.device]) {
    c.playlist_content[0].content_id = 2
    c.playlist_content[1].content_id = 1
  }
  expect(planDisk(disk).report.state).toBe('pending')
  for (const c of [disk.one, disk.device]) c.playlist_content[2].content_id = 2
  expect(planDisk(disk).report.state).toBe('protected')
  for (const c of [disk.one, disk.device]) {
    c.playlist_content[2].content_id = 1
    c.playlist[0].name = 'Renamed'
  }
  expect(planDisk(disk).report.state).toBe('protected')
})

it('requires a complete same-owner set, coherent counters and unchanged analysis for this signature', () => {
  for (const patch of [
    { path: '/new.mp3' },
    { masterDbId: 7 },
    { masterContentId: 42 },
    { bpmx100: 12345 },
    { key_id: 9 },
    { rating: 2 },
    { analysisDataUpdateCount: null },
    { cueUpdateCount: null }
  ]) {
    const disk = restoredPlaylist()
    for (const c of [disk.one, disk.device]) Object.assign(c.content[0], patch)
    expect(planDisk(disk).report.state).toBe('protected')
  }
  const partial = restoredPlaylist()
  for (const c of [partial.one, partial.device]) c.content[1] = { ...partial.base.content[1] }
  expect(planDisk(partial).report.state).toBe('protected')
  const disagreement = restoredPlaylist()
  disagreement.device.content[0].analysisDataUpdateCount = 5
  expect(planDisk(disagreement).report.state).toBe('protected')
  const prior = restoredPlaylist()
  prior.base.content[0].cueUpdateCount = 2
  expect(planDisk(prior).report.state).toBe('protected')
})
