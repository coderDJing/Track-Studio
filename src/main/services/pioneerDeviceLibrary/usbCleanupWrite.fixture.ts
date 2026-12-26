import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { createSqlCatalog, readSqlCatalog } from './usbCatalog'
import { baseName, oneName, pdbName, extName } from './usbCatalogFiles'
import { generateDevice } from './usbDeviceGeneration'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { testUsbCatalog, testUsbGridFiles } from './usbSyncFixtures'
import { parseUsbAnlz, buildDocument } from './usbAnlzContainer'
import { inspectCleanup, cleanupPreview, applyCleanup } from './usbCleanup'
import { addCleanupTracks, organizeCleanupPlaylist } from './usbCleanupPlaylist'

const uuid = randomUUID()
const signal = new AbortController().signal
const guard = async () => {}
async function run(mode: 'delete' | 'organize' | 'recover' | 'split') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-cleanup-apply-'))
  const db = (name: string) => path.join(root, 'PIONEER', 'rekordbox', name)
  const file = (name: string) => path.join(root, 'Contents', name)
  const scan = () => inspectCleanup(root, uuid, signal, () => {})
  try {
    await fs.mkdir(path.dirname(db(oneName)), { recursive: true })
    await fs.writeFile(path.join(root, '.frkb-usb-id.json'), JSON.stringify({ uuid, version: 1 }))
    await fs.mkdir(file('empty'), { recursive: true })
    await fs.writeFile(file('1.mp3'), 'retained')
    await fs.writeFile(file('2.mp3'), 'no playlist')
    await fs.writeFile(file('3.mp3'), 'orphan')
    const catalog = testUsbCatalog([1])
    const existing = structuredClone(catalog)
    const choice = { playlistId: 1, playlistName: 'Set' }
    assert.throws(() =>
      organizeCleanupPlaylist(existing, { ...choice, playlistName: 'renamed' }, [2])
    )
    assert.throws(() => organizeCleanupPlaylist(existing, choice, [1]))
    organizeCleanupPlaylist(existing, choice, [2])
    assert.deepEqual(
      existing.playlist_content.map((row) => row.content_id),
      [1, 2]
    )
    catalog.history.push({
      history_id: 12,
      name: 'Club',
      sequenceNo: 1,
      attribute: 0,
      history_id_parent: 0
    })
    catalog.history_content.push({ history_id: 12, content_id: 2, sequenceNo: 1 })
    if (mode === 'recover') {
      catalog.content[0].path = '/Contents/test.wav'
      catalog.content[0].fileName = 'test.wav'
      catalog.content[0].fileType = 11
      await fs.rename(file('1.mp3'), file('test.wav'))
      const data = Buffer.alloc(44 + 44100 * 2 * 5)
      data.write('RIFF')
      data.writeUInt32LE(data.length - 8, 4)
      data.write('WAVEfmt ', 8)
      data.writeUInt32LE(16, 16)
      data.writeUInt16LE(1, 20)
      data.writeUInt16LE(1, 22)
      data.writeUInt32LE(44100, 24)
      data.writeUInt32LE(88200, 28)
      data.writeUInt16LE(2, 32)
      data.writeUInt16LE(16, 34)
      data.write('data', 36)
      data.writeUInt32LE(data.length - 44, 40)
      await fs.writeFile(file('4.wav'), data)
      const dir = path.join(root, 'PIONEER', 'USBANLZ', '4')
      await fs.mkdir(dir, { recursive: true })
      const [primary, ext] = testUsbGridFiles()
      const doc = parseUsbAnlz(primary)
      const raw = Buffer.from('/Contents/4.wav\0', 'utf16le').swap16()
      const bytes = Buffer.alloc(16 + raw.length)
      bytes.write('PPTH')
      bytes.writeUInt32BE(16, 4)
      bytes.writeUInt32BE(bytes.length, 8)
      bytes.writeUInt32BE(raw.length, 12)
      raw.copy(bytes, 16)
      doc.sections.push({ kind: 'PPTH', bytes })
      await fs.writeFile(path.join(dir, 'ANLZ0000.DAT'), buildDocument(doc))
      await fs.writeFile(path.join(dir, 'ANLZ0000.EXT'), ext)
    }
    createSqlCatalog(db(oneName), catalog)
    if (mode === 'split') {
      catalog.content[1].path = '/Contents/3.mp3'
      catalog.content[1].analysisDataFilePath = '/PIONEER/USBANLZ/3/ANLZ0000.DAT'
    } else await fs.copyFile(db(oneName), db(baseName))
    const pair = generateDevice(catalog)
    await fs.writeFile(db(pdbName), pair.device)
    await fs.writeFile(db(extName), pair.extended)
    const state = await scan()
    const { items, complete } = state.report
    assert(complete, JSON.stringify(items))
    const unassigned = items.filter((row) => row.kind === 'unassigned')
    assert.equal(unassigned.length, mode === 'split' ? 2 : 1, JSON.stringify(items))
    const issue = items.find((row) => row.kind === 'issue')!
    assert.throws(() => cleanupPreview(state, [issue.id]))
    assert.throws(() => cleanupPreview(state, [unassigned[0].id, unassigned[0].id]))
    if (mode === 'delete' || mode === 'split') {
      const ids = items.filter((row) => row.kind !== 'issue').map((row) => row.id)
      const plan = cleanupPreview(state, ids)
      assert.equal(plan.bytes, 17)
      assert.equal(plan.historyEntries, mode === 'split' ? 2 : 1)
      await assert.rejects(
        applyCleanup(
          state,
          ids,
          signal,
          async () => {
            throw new Error('volume changed')
          },
          () => {}
        ),
        /volume changed/
      )
      assert.equal(await fs.readFile(file('2.mp3'), 'utf8'), 'no playlist')
      await fs.writeFile(file('3.mp3'), 'edited')
      await assert.rejects(
        applyCleanup(state, ids, signal, guard, () => {}),
        /已变化/
      )
      assert.deepEqual(await fs.readFile(db(pdbName)), pair.device)
      await applyCleanup(await scan(), ids, signal, guard, () => {})
      assert.deepEqual(await fs.readdir(path.dirname(file('empty'))), ['1.mp3'])
      assert.equal(await fs.readFile(file('1.mp3'), 'utf8'), 'retained')
      for (const current of [
        readSqlCatalog(db(oneName)),
        readDeviceCatalog(await fs.readFile(db(pdbName)))
      ]) {
        assert.deepEqual(
          current.content.map((row) => row.content_id),
          [1]
        )
        assert.equal(current.history_content.length, 0)
      }
    } else {
      const track =
        mode === 'recover' ? items.find((row) => row.path === 'Contents/4.wav')! : unassigned[0]
      const req = {
        rootPath: root,
        usbUuid: uuid,
        runId: '1',
        ids: [track.id],
        playlistName: 'Found',
        libraryType: track.libraryType ?? ('deviceLibrary' as const)
      }
      await addCleanupTracks(state, [track], req, guard)
      for (const current of [
        readSqlCatalog(db(oneName)),
        readDeviceCatalog(await fs.readFile(db(pdbName)))
      ]) {
        assert.equal(current.playlist.length, 2)
        assert.equal(current.playlist_content.length, 2)
        assert.equal(current.content.length, mode === 'recover' ? 3 : 2)
      }
      assert.equal(await fs.readFile(file('2.mp3'), 'utf8'), 'no playlist')
    }
    const after = await scan()
    assert(after.report.complete, JSON.stringify(after.report.items))
    if (mode === 'recover') assert(!after.report.items.some((i) => i.path === 'Contents/4.wav'))
    else assert(!after.report.items.some((i) => i.kind === 'unassigned'))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}
async function tests() {
  await run('delete')
  await run('split')
  await run('organize')
  await run('recover')
}
tests().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
