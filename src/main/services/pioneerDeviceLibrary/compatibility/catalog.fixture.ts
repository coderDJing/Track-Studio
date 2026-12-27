import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { createSqlCatalog } from '../usbCatalog'
import { generateDevice } from '../usbDeviceGeneration'
import { testUsbCatalog } from '../usbSyncFixtures'
import { oneName, pdbName } from '../usbCatalogFiles'
import { inspectCatalog, resolveCatalogTracks } from './index'
import type { CatalogSource } from '../../../../shared/usbCompatibilityCatalog'

async function run() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'compatibility-catalog-'))
  const dir = path.join(root, 'PIONEER/rekordbox')
  const db = path.join(dir, oneName)
  const pdb = path.join(dir, pdbName)
  const source: CatalogSource = { rootPath: root, usbUuid: 'fixture', libraryType: 'oneLibrary' }
  const signal = new AbortController().signal
  try {
    await fs.mkdir(dir, { recursive: true })
    const one = testUsbCatalog([2, 1])
    one.content[0].path = '/Contents/1.MP3'
    one.content[0].bpmx100 = 12455
    one.content[0].title = 'After Hours'
    one.cue.push({
      cue_id: 7,
      content_id: 1,
      kind: 8,
      inUsec: 420000,
      outUsec: -1,
      cueComment: 'Drop'
    })
    createSqlCatalog(db, one)
    const original = await fs.readFile(db)
    const solo = await inspectCatalog(source, signal)
    assert.deepEqual(solo.errors, [])
    assert.deepEqual(solo.libraries, ['oneLibrary'])
    assert.equal(solo.tracks.length, 2)
    assert.equal(solo.tracks[0].title, 'After Hours')
    assert.equal(solo.tracks[0].entries.oneLibrary?.bpm, 124.55)
    assert.deepEqual(solo.tracks[0].entries.oneLibrary?.hotCueSlots, [7])
    const other = testUsbCatalog([1, 2, 1])
    other.content[0].bpmx100 = 12456
    const device = generateDevice(other).device
    await fs.writeFile(pdb, device)
    const both = await inspectCatalog({ ...source, playlistId: 1 }, signal)
    assert.deepEqual(both.errors, [])
    assert.equal(both.tracks.length, 2)
    assert.deepEqual(both.differences[0].missingFromOne, ['contents/1.mp3'])
    assert.deepEqual(both.differences[0].reordered, ['contents/1.mp3', 'contents/2.mp3'])
    await fs.mkdir(path.join(root, 'Contents'))
    await fs.writeFile(path.join(root, 'Contents/1.MP3'), 'abc')
    const [resolved] = await resolveCatalogTracks(source, both, ['contents/1.mp3'], signal)
    assert.equal(resolved.comparison, 'different')
    assert.equal(resolved.deviceLibrary?.bpm, 124.56)
    assert.equal(resolved.oneLibrary?.bpm, 124.55)
    assert.equal(resolved.oneLibrary?.hotCues?.[0].comment, 'Drop')
    assert.equal(resolved.oneLibrary?.hotCues?.[0].sec, 0.42)
    assert.equal(resolved.bytes, 3)
    assert.deepEqual(await fs.readFile(db), original)
    assert.deepEqual(await fs.readFile(pdb), device)
    assert.deepEqual((await fs.readdir(dir)).sort(), [oneName, pdbName].sort())
    // Numeric IDs need not agree, even on the same audio and playlist.
    const independent = testUsbCatalog([2, 1])
    independent.playlist[0].playlist_id = 23
    for (const row of independent.playlist_content) row.playlist_id = 23
    await fs.writeFile(pdb, generateDevice(independent).device)
    const paired = await inspectCatalog({ ...source, playlistId: 1 }, signal)
    assert.deepEqual(
      paired.differences.map(({ status, deviceLibrary, oneLibrary }) => [
        status,
        deviceLibrary,
        oneLibrary
      ]),
      [['same', 23, 1]]
    )
    independent.playlist.push({ ...independent.playlist[0], playlist_id: 24, sequenceNo: 2 })
    await fs.writeFile(pdb, generateDevice(independent).device)
    const ambiguous = await inspectCatalog({ ...source, playlistId: 1 }, signal)
    assert.equal(ambiguous.playlists.length, 1)
    assert.equal(ambiguous.differences[0].status, 'uncertain')
    assert.equal(ambiguous.differences[0].deviceLibrary, undefined)
    await fs.writeFile(pdb, generateDevice(testUsbCatalog([2, 1])).device)
    await assert.rejects(resolveCatalogTracks(source, both, ['contents/1.mp3'], signal), /已变化/)
    await fs.writeFile(db, 'damaged')
    const partial = await inspectCatalog(source, signal)
    assert.deepEqual(partial.libraries, ['deviceLibrary'])
    assert.equal(partial.differences.length, 0)
    assert.match(partial.errors.join(), /OneLibrary/)
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}
void run().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
