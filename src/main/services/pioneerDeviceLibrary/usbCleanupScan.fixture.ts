import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { createSqlCatalog } from './usbCatalog'
import { baseName, oneName, pdbName, extName } from './usbCatalogFiles'
import { generateDevice } from './usbDeviceGeneration'
import { testUsbCatalog } from './usbSyncFixtures'
import { scanUsbCleanup } from './usbCleanupScan'
import { openUsbOneLibraryDatabase } from './usbOneLibraryConnection'

async function run() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-cleanup-both-'))
  const database = (name: string) => path.join(root, 'PIONEER', 'rekordbox', name)
  const scan = () => scanUsbCleanup(root, new AbortController().signal, () => {})
  try {
    await fs.mkdir(path.dirname(database(oneName)), { recursive: true })
    await fs.mkdir(path.join(root, 'Contents'))
    for (const track of [1, 2, 3])
      await fs.writeFile(path.join(root, 'Contents', track + '.mp3'), 'fixture')
    const one = testUsbCatalog([1])
    one.content[1].title = 'Unused'
    one.history.push({
      history_id: 12,
      name: 'Club',
      sequenceNo: 1,
      attribute: 0,
      history_id_parent: 0
    })
    one.history_content.push({ history_id: 12, content_id: 2, sequenceNo: 1 })
    createSqlCatalog(database(oneName), one)
    const before = await fs.readFile(database(oneName))
    const single = await scan()
    assert.equal(single.complete, true, JSON.stringify(single.items))
    assert.deepEqual(
      single.items.filter((item) => item.kind === 'unassigned').map((item) => item.title),
      ['Unused']
    )
    const other = generateDevice(testUsbCatalog([2]))
    await fs.writeFile(database(pdbName), other.device)
    await fs.writeFile(database(extName), other.extended)
    const separate = await scan()
    assert.equal(separate.complete, true, JSON.stringify(separate.items))
    assert.deepEqual(
      separate.items.filter((item) => item.kind !== 'issue').map((item) => item.path),
      ['Contents/3.mp3']
    )
    // Both libraries can share an audio path but reference different images.
    const deviceCovers = testUsbCatalog([2])
    deviceCovers.image.push({ image_id: 1, path: '/PIONEER/Artwork/a1.jpg' })
    deviceCovers.content[0].title = 'Device song'
    deviceCovers.content[0].image_id = 1
    const device = generateDevice(deviceCovers)
    await fs.writeFile(database(pdbName), device.device)
    await fs.writeFile(database(extName), device.extended)
    const oneCovers = testUsbCatalog([1])
    oneCovers.image.push(
      { image_id: 1, path: '/PIONEER/Artwork/b1.jpg' },
      { image_id: 2, path: '/PIONEER/Artwork/b2.jpg' }
    )
    oneCovers.content[0].title = 'First'
    oneCovers.content[1].title = 'Second'
    for (const track of oneCovers.content) track.image_id = 1
    await fs.unlink(database(oneName))
    createSqlCatalog(database(oneName), oneCovers)
    const covers = await scan()
    assert.ok(covers.complete, JSON.stringify(covers.items))
    assert.deepEqual(
      covers.items
        .filter((i) => i.issue === 'missingArtwork')
        .map((i) => [i.path, i.issueTracks?.map((track) => track.title)]),
      [
        ['PIONEER/Artwork/a1.jpg', ['Device song']],
        ['PIONEER/Artwork/b1.jpg', ['First', 'Second']],
        ['PIONEER/Artwork/b2.jpg', []]
      ]
    )
    await fs.writeFile(database(oneName), before)
    // Two independently managed databases may reuse IDs for different files.
    const split = testUsbCatalog([1])
    split.content[1].path = '/Contents/3.mp3'
    split.content[1].analysisDataFilePath = '/PIONEER/USBANLZ/3/ANLZ0000.DAT'
    const splitDevice = generateDevice(split)
    await fs.writeFile(database(pdbName), splitDevice.device)
    await fs.writeFile(database(extName), splitDevice.extended)
    const independent = await scan()
    assert.equal(independent.complete, true, JSON.stringify(independent.items))
    assert.deepEqual(
      independent.items
        .filter((item) => item.kind === 'unassigned')
        .map((item) => [item.path, item.libraryType, item.trackId]),
      [
        ['Contents/3.mp3', 'deviceLibrary', 2],
        ['Contents/2.mp3', 'oneLibrary', 2]
      ]
    )
    assert.equal(
      independent.items.some((item) => item.kind === 'orphan'),
      false
    )
    const synced = generateDevice(one)
    await fs.writeFile(database(pdbName), synced.device)
    await fs.writeFile(database(extName), synced.extended)
    await fs.copyFile(database(oneName), database(baseName))
    const both = await scan()
    assert.equal(both.complete, true, JSON.stringify(both.items))
    assert.deepEqual(
      both.items.filter((item) => item.kind === 'unassigned').map((item) => item.history),
      [[{ name: 'Club' }]]
    )
    assert.deepEqual(await fs.readFile(database(oneName)), before)
    assert.deepEqual(await fs.readFile(database(baseName)), before)
    const db = openUsbOneLibraryDatabase(database(oneName), false)
    try {
      db.exec("UPDATE content SET title='Changed' WHERE content_id=2")
    } finally {
      db.close()
    }
    const pending = await scan()
    assert.equal(pending.complete, false)
    assert.equal(pending.items[0].issue, 'invalidDatabase')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
