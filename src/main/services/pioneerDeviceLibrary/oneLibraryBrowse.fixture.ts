import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readOneLibraryPlaylistTree, readOneLibraryHistory } from './oneLibraryDb'
import { createUsbOneLibraryFixture } from './usbOneLibraryFixtureSupport'
import { enableUsbOneLibraryWal, openUsbOneLibraryDatabase } from './usbOneLibraryConnection'

async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'frkb-browse-test-'))
  const file = path.join(root, 'exportLibrary.db')
  try {
    createUsbOneLibraryFixture(file)
    const writer = openUsbOneLibraryDatabase(file, false)
    try {
      enableUsbOneLibraryWal(writer)
      writer.exec("UPDATE playlist SET name = 'Updated' WHERE playlist_id = 11")
      const wal = fs.readFileSync(file + '-wal')
      assert(wal.length > 0)
      const tree = await readOneLibraryPlaylistTree(file)
      assert.equal(tree.databasePath, file)
      assert.equal(tree.nodes.find((node) => node.id === 11)?.name, 'Updated')
      assert.deepEqual(fs.readFileSync(file + '-wal'), wal)
    } finally {
      writer.close()
    }
    const original = fs.readFileSync(file)
    assert.deepEqual(fs.readdirSync(root), ['exportLibrary.db'])
    await readOneLibraryHistory(file)
    await readOneLibraryPlaylistTree(file)
    assert.deepEqual(fs.readdirSync(root), ['exportLibrary.db'])
    assert.deepEqual(fs.readFileSync(file), original)
    fs.writeFileSync(file + '-journal', 'pending')
    await assert.rejects(readOneLibraryPlaylistTree(file), /未完成的事务/)
    assert.equal(fs.readFileSync(file + '-journal', 'utf8'), 'pending')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

run().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
