import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { testUsbCatalog, testUsbGridFiles } from './usbSyncFixtures'
import { readSqlCatalog, createSqlCatalog } from './usbCatalog'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { generateDevice } from './usbDeviceGeneration'
import { baseName, oneName, pdbName, extName } from './usbCatalogFiles'
import { withUsbProgress } from './usbProgress'
import { inspectUsbSync } from './usbSyncDisk'
import { openUsbOneLibraryDatabase } from './usbOneLibraryConnection'
import { copyPublishedOneLibrary } from './usbOneLibraryFixtureSupport'
import { prepareUsbWriteFiles } from './usbWrite'
import { configureUsbRecovery, usbRecovery } from './usbLocalRecovery'
import { usbFileHash, resolveUsbFile } from './usbWriteFiles'
import { decodeUsbGrid, bindGridRevision } from './usbGridWrite'
import type { PioneerUsbWriteOperation } from '../../../shared/pioneerUsbWrite'
import type { UsbInspectionProgress, UsbSyncAction } from '../../../shared/pioneerUsbSync'

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-sync-e2e-'))
  const root = path.join(dir, 'volume'),
    usbUuid = randomUUID()
  const database = path.join(root, 'PIONEER', 'rekordbox')
  const file = (name: string) => path.join(database, name)
  const readPublished = (name: string) => readSqlCatalog(copyPublishedOneLibrary(file(name), dir))
  const catalog = testUsbCatalog(),
    grid = testUsbGridFiles()
  catalog.property[0].deviceName = 'Coder'
  catalog.category.push({ category_id: 23, menuItem_id: 18, sequenceNo: 11, isVisible: 1 })
  catalog.sort.push({
    sort_id: 2,
    menuItem_id: 2,
    sequenceNo: 3,
    isVisible: 1,
    isSelectedAsSubColumn: 0
  })
  const generated = generateDevice(catalog)
  configureUsbRecovery(path.join(dir, 'local'))
  const store = usbRecovery()!
  const inspect = async () => inspectUsbSync(root, await store.checkpoint(root))
  const stages: string[] = []
  async function prepare(operation: PioneerUsbWriteOperation, sharedAnalysisRevision?: string) {
    const write = await prepareUsbWriteFiles(root, {
      rootPath: root,
      libraryType: 'oneLibrary',
      operation,
      usbUuid,
      sharedAnalysisRevision
    })
    stages.push(write.stage)
    return write
  }
  async function manage(action: Extract<UsbSyncAction, 'merge' | 'complete' | 'repair' | 'sync'>) {
    const report = await inspect()
    assert.ok(report.actions.includes(action), JSON.stringify(report))
    const write = await prepare({
      kind: 'manage-library',
      revision: report.revision,
      action,
      choices: {}
    })
    await store.commit(write)
    assert.equal((await inspect()).state, 'unified')
  }
  async function undo() {
    const offer = await store.status(root)
    assert.ok(offer && offer.actions.includes('undo'))
    await store.resolve(root, 'undo', offer.revision)
  }
  async function prepareShared(request: PioneerUsbWriteOperation) {
    let proof = ''
    await assert.rejects(prepare(request), (error: unknown) => {
      if (error instanceof Error && 'revision' in error && typeof error.revision === 'string')
        proof = error.revision
      return !!proof
    })
    return prepare(request, proof)
  }
  async function checkReusedWal() {
    const source = path.join(dir, 'reused.db')
    const wal = file(oneName + '-wal')
    const one = structuredClone(catalog)
    one.property[0].deviceName = '演出盘'
    one.property[0].backGroundColorType = 2
    one.property[0].appVersion = '70301'
    one.sort[0].sequenceNo = 5
    one.content[0].titleForSearch = 'search'
    one.content[0].djPlayCount = 19
    const cover = '/PIONEER/Artwork/cover.jpg'
    one.image.push({ image_id: 1, path: cover })
    one.playlist[0].image_id = 1
    await fs.mkdir(path.dirname(resolveUsbFile(root, cover)), { recursive: true })
    await fs.writeFile(resolveUsbFile(root, cover), 'cover')
    createSqlCatalog(source, one)
    const db = openUsbOneLibraryDatabase(source, false)
    try {
      db.pragma('journal_mode = WAL')
      db.pragma('wal_autocheckpoint = 0')
      for (let i = 0; i < 4; i++)
        db.prepare('UPDATE playlist SET name = ? WHERE playlist_id = 1').run('Old ' + i)
      assert.equal(db.prepare('PRAGMA wal_checkpoint(RESTART)').get()?.busy, 0)
      db.exec("UPDATE playlist SET name = 'Set' WHERE playlist_id = 1")
      await fs.copyFile(source, file(oneName))
      await fs.copyFile(source + '-wal', wal)
    } finally {
      db.close()
    }
    const bytes = await fs.readFile(wal)
    const stride = bytes.readUInt32BE(8) + 24
    assert.ok(bytes.length >= 32 + 4 * stride)
    assert.notEqual(bytes.readUInt32BE(16), bytes.readUInt32BE(32 + stride + 8))
    const preview = await inspect()
    assert.deepEqual(preview.actions, ['merge'], preview.detail)
    await fs.writeFile(resolveUsbFile(root, cover), 'other')
    await assert.rejects(
      prepare({ kind: 'manage-library', action: 'merge', choices: {}, revision: preview.revision }),
      /变化/
    )
    await fs.writeFile(resolveUsbFile(root, cover), 'cover')
    const current = bytes.subarray(32, 32 + stride)
    const damaged = Buffer.from(bytes)
    damaged[32 + stride - 1] ^= 1
    for (const bad of [bytes.subarray(0, -1), Buffer.concat([bytes, current]), damaged]) {
      await fs.writeFile(wal, bad)
      assert.equal((await inspect()).state, 'protected')
    }
    await fs.writeFile(wal, bytes)
    await manage('merge')
    assert.equal(
      readDeviceCatalog(await fs.readFile(file(pdbName))).property[0].deviceName,
      'Coder'
    )
    for (const name of [oneName, baseName]) {
      const saved = readPublished(name)
      assert.equal(saved.property[0].deviceName, '演出盘')
      assert.equal(saved.property[0].backGroundColorType, 2)
      assert.equal(saved.property[0].appVersion, '70301')
      assert.equal(saved.sort[0].sequenceNo, 5)
      assert.equal(saved.content[0].titleForSearch, 'search')
      assert.equal(saved.content[0].djPlayCount, 19)
      assert.deepEqual(
        saved.playlist.map((row) => [row.name, row.image_id]),
        [['Set', 1]]
      )
      assert.equal(saved.image[0].path, cover)
    }
    const legacy = readDeviceCatalog(await fs.readFile(file(pdbName)))
    assert.equal(legacy.sort[0].sequenceNo, 3)
    assert.equal(legacy.content[0].djPlayCount, 0)
    await undo()
    assert.deepEqual(await fs.readFile(wal), bytes)
    await fs.unlink(wal)
    await fs.unlink(file(oneName))
  }
  async function checkOneLibraryWal() {
    const source = path.join(dir, 'wal-source.db')
    const wal = file(oneName + '-wal')
    const shm = file(oneName + '-shm')
    createSqlCatalog(source, catalog)
    const db = openUsbOneLibraryDatabase(source, false)
    let frameSize: number
    try {
      db.pragma('journal_mode = WAL')
      db.pragma('wal_autocheckpoint = 0')
      frameSize = Number(db.pragma('page_size', { simple: true })) + 24
      db.exec("UPDATE playlist SET name = 'WAL Set' WHERE playlist_id = 1")
      db.transaction(() => {
        db.exec("INSERT INTO history VALUES (3, 1, 'WAL History', 0, 0)")
        db.exec('INSERT INTO history_content VALUES (3, 1, 1)')
      })()
      // Capture before the last connection closes and checkpoints the committed changes.
      await fs.copyFile(source, file(oneName))
      await fs.copyFile(source + '-wal', wal)
      await fs.copyFile(source + '-shm', shm)
    } finally {
      db.close()
    }
    const original = await fs.readFile(wal)
    const hashes = () => Promise.all([file(oneName), wal, shm].map(usbFileHash))
    const before = await hashes()
    const preview = await inspect()
    assert.equal(preview.state, 'separate', preview.detail)
    assert.deepEqual(preview.actions, ['merge'])
    const operation = {
      kind: 'manage-library',
      action: 'merge',
      revision: preview.revision,
      choices: {}
    } as const
    const history = await prepare({
      kind: 'delete-history',
      historyId: 3,
      expectedName: 'WAL History'
    })
    assert.equal(history.summary.deletedHistory?.trackCount, 1)
    const shifted = await prepareShared({ kind: 'shift-grid', offsetMs: 25, trackId: 1 })
    assert.ok(!shifted.replacements.some((item) => item.target === file(oneName)))
    assert.deepEqual(shifted.deletions, [])
    const write = await prepare(operation)
    assert.deepEqual(await hashes(), before)
    assert.deepEqual(write.deletions.sort(), [wal, shm].sort())
    await fs.writeFile(wal, original.subarray(0, -frameSize))
    await assert.rejects(store.commit(write), /变化/)
    const blocked = await inspect()
    assert.equal(blocked.state, 'protected')
    assert.deepEqual(blocked.actions, [])
    assert.match(blocked.detail ?? '', /exportLibrary\.db-wal/)
    await assert.rejects(prepare(operation), /事务/)
    await fs.writeFile(wal, original)
    await store.commit(write)
    assert.equal((await inspect()).state, 'unified')
    for (const name of [oneName, baseName]) {
      const saved = readPublished(name)
      assert.ok(saved.playlist.some((row) => row.name === 'WAL Set'))
      assert.ok(saved.history.some((row) => row.name === 'WAL History'))
    }
    await undo()
    assert.deepEqual(await hashes(), before)
    await fs.unlink(file(oneName))
    assert.equal((await inspect()).state, 'protected')
    await fs.unlink(wal)
    await fs.unlink(shm)
  }
  try {
    await fs.mkdir(database, { recursive: true })
    await fs.writeFile(path.join(root, '.frkb-usb-id.json'), JSON.stringify({ uuid: usbUuid }))
    await fs.writeFile(file(pdbName), generated.device)
    await fs.writeFile(file(extName), generated.extended)
    for (const track of catalog.content) {
      const audio = resolveUsbFile(root, String(track.path)),
        dat = resolveUsbFile(root, String(track.analysisDataFilePath))
      await fs.mkdir(path.dirname(audio), { recursive: true })
      await fs.mkdir(path.dirname(dat), { recursive: true })
      await fs.writeFile(audio, 'test')
      await fs.writeFile(dat, grid[0])
      await fs.writeFile(dat.replace(/DAT$/, 'EXT'), grid[1])
    }
    assert.equal((await inspect()).state, 'single')
    await manage('complete')
    assert.equal(readPublished(oneName).property[0].deviceName, 'Coder')
    await undo()
    await fs.access(file(oneName)).then(
      () => assert.fail('unexpected OneLibrary'),
      () => undefined
    )
    await checkReusedWal()
    await checkOneLibraryWal()
    createSqlCatalog(file(oneName), catalog)
    const updates: UsbInspectionProgress[] = []
    const first = await inspectUsbSync(root, undefined, true, (update) => updates.push(update))
    assert.equal(first.state, 'separate')
    assert.deepEqual(
      [...new Set(updates.map((update) => update.stage))],
      ['catalog', 'compare', 'files', 'verify']
    )
    const counts = updates.filter((update) => 'total' in update)
    assert.equal(counts[0].completed, 0)
    assert.ok(counts[0].total > 0)
    assert.equal(counts.at(-1)?.completed, counts[0].total)
    assert.ok(
      counts.every(
        (item, i) =>
          item.total === counts[0].total && (!i || item.completed > counts[i - 1].completed)
      )
    )
    await assert.rejects(
      inspectUsbSync(root, undefined, true, (update) => {
        if (update.stage === 'files' && update.completed) throw new Error('cancelled')
      }),
      /cancelled/
    )
    assert.equal((await inspect()).revision, first.revision)
    const audio = resolveUsbFile(root, String(catalog.content[0].path))
    const merge = { kind: 'manage-library', action: 'merge', choices: {} } as const
    await fs.writeFile(audio, 'replaced')
    await assert.rejects(prepare({ ...merge, revision: first.revision }), /变化/)
    await fs.writeFile(audio, 'test')
    const review = await inspect()
    const analysis = resolveUsbFile(root, String(catalog.content[0].analysisDataFilePath))
    await fs.writeFile(analysis, Buffer.alloc(grid[0].length))
    await assert.rejects(prepare({ ...merge, revision: review.revision }), /变化/)
    await fs.writeFile(analysis, grid[0])
    const before = await usbFileHash(file(pdbName))
    const tree = await prepare({
      kind: 'edit-tree',
      edit: { type: 'rename', id: 1, expectedName: 'Set', name: 'Set A' }
    })
    assert.deepEqual(
      tree.replacements.map((r) => path.basename(r.target)),
      [oneName]
    )
    await fs.writeFile(file(baseName), 'stale')
    await assert.rejects(store.commit(tree), /变化/)
    await fs.unlink(file(baseName))
    assert.equal(await usbFileHash(file(pdbName)), before)
    const deleted = await prepare({ kind: 'delete-tracks', trackIds: [1] })
    assert.deepEqual(deleted.summary.deletedTrackFilePaths, [])
    assert.equal(deleted.summary.preservedSharedFileCount, 3)
    assert.equal(deleted.deletions.length, 0)
    const operation = {
      kind: 'shift-grid',
      offsetMs: 0,
      trackId: 1,
      plan: {
        revision: bindGridRevision(
          decodeUsbGrid(grid).revision,
          await usbFileHash(resolveUsbFile(root, String(catalog.content[0].path))),
          String(catalog.content[0].analysisDataFilePath)
        ),
        commands: [{ type: 'bpm', bpm: 128, positionMs: 0 }]
      }
    } as const
    const request: PioneerUsbWriteOperation = {
      ...operation,
      plan: { ...operation.plan, commands: [...operation.plan.commands] }
    }
    await assert.rejects(prepare(request, 'stale'), /确认期间/)
    const shared = await prepareShared(request)
    assert.equal(shared.summary.libraries.length, 2)
    const split = structuredClone(catalog)
    const independentPath = '/PIONEER/USBANLZ/3/ANLZ0000.DAT'
    split.content[0].analysisDataFilePath = independentPath
    const independentFile = resolveUsbFile(root, independentPath)
    await fs.mkdir(path.dirname(independentFile), { recursive: true })
    await fs.writeFile(independentFile, grid[0])
    await fs.writeFile(independentFile.replace(/DAT$/, 'EXT'), grid[1])
    await fs.rename(file(oneName), path.join(dir, 'original.db'))
    createSqlCatalog(file(oneName), split)
    const previewSplit = await inspect()
    const side = previewSplit.conflicts.find((conflict) => conflict.field === 'analysis')
    assert.ok(side?.versions)
    assert.equal(side.one, independentPath)
    assert.equal(side.versions.device.path, side.versions.one.path)
    assert.equal((await inspectUsbSync(root, undefined, false)).conflicts[0].versions, undefined)
    await assert.rejects(prepare(request))
    const independent = await prepare({
      ...request,
      plan: {
        ...request.plan!,
        revision: bindGridRevision(
          decodeUsbGrid(grid).revision,
          await usbFileHash(resolveUsbFile(root, String(split.content[0].path))),
          independentPath
        )
      }
    })
    assert.deepEqual(independent.summary.libraries, ['oneLibrary'])
    assert.ok(
      independent.replacements.every(
        (r) =>
          r.target === file(oneName) || path.dirname(r.target) === path.dirname(independentFile)
      )
    )
    await fs.unlink(file(oneName))
    await fs.rename(path.join(dir, 'original.db'), file(oneName))
    const unknown = structuredClone(catalog)
    unknown.property[0].appVersion = '99999'
    createSqlCatalog(file(baseName), unknown)
    assert.equal((await inspect()).state, 'protected')
    await fs.unlink(file(baseName))
    const preview = await inspect()
    const stale = await prepare({
      kind: 'manage-library',
      action: 'merge',
      revision: preview.revision,
      choices: {}
    })
    const companion = resolveUsbFile(root, String(catalog.content[0].analysisDataFilePath)).replace(
      /DAT$/,
      '2EX'
    )
    await fs.writeFile(companion, 'external')
    await assert.rejects(store.commit(stale), /变化/)
    await fs.unlink(companion)
    const phases: UsbInspectionProgress[] = []
    await withUsbProgress(
      (update) => phases.push(update),
      () => manage('merge')
    )
    for (const stage of ['resources', 'prepare', 'backup', 'precommit', 'publish', 'readback']) {
      assert.ok(
        phases.some(
          (update) =>
            update.stage === stage && 'total' in update && update.completed === update.total
        ),
        stage
      )
    }
    await undo()
    assert.equal((await inspect()).state, 'separate')
    await fs.unlink(file(pdbName))
    await fs.unlink(file(extName))
    await manage('complete')
    assert.equal(
      readDeviceCatalog(await fs.readFile(file(pdbName))).property[0].deviceName,
      'Coder'
    )
    await fs.unlink(file(baseName))
    assert.equal((await inspect()).state, 'repair')
    await assert.rejects(prepare({ kind: 'reorder', playlistId: 1, trackIds: [2, 1, 1] }))
    await manage('repair')
    await fs.writeFile(file(oneName), 'bad')
    await manage('repair')
    const settings = openUsbOneLibraryDatabase(file(oneName), false)
    try {
      settings.exec(
        "UPDATE property SET deviceName = '改名盘'; UPDATE category SET isVisible = 0, sequenceNo = 0; UPDATE sort SET sequenceNo = 5, isSelectedAsSubColumn = 1"
      )
    } finally {
      settings.close()
    }
    assert.equal((await inspect()).state, 'unified')
    const changed = structuredClone(catalog)
    changed.playlist[0].name = 'Device edit'
    const altered = generateDevice(changed)
    await fs.writeFile(file(pdbName), altered.device)
    await fs.writeFile(file(extName), 'broken')
    const brokenExt = await inspect()
    assert.equal(brokenExt.state, 'repair', brokenExt.detail)
    assert.match(brokenExt.detail ?? '', /exportExt/)
    const repair = await prepare({
      kind: 'manage-library',
      action: 'repair',
      revision: brokenExt.revision,
      choices: {}
    })
    assert.ok(!repair.replacements.some((r) => r.target === file(pdbName)))
    await store.commit(repair)
    assert.deepEqual(await fs.readFile(file(pdbName)), altered.device)
    assert.equal(readPublished(oneName).playlist[0].name, 'Device edit')
    assert.equal((await inspect()).state, 'unified')
    const saved = await prepare(request)
    await store.commit(saved)
    assert.equal((await inspect()).state, 'unified')
    for (const name of [oneName, baseName]) {
      const updated = readPublished(name)
      assert.equal(
        updated.content.find((row) => row.content_id === operation.trackId)?.bpmx100,
        12800
      )
      assert.equal(updated.property[0].deviceName, '改名盘')
      assert.equal(updated.category[0].isVisible, 0)
      assert.equal(updated.sort[0].sequenceNo, 5)
      assert.equal(updated.sort[0].isSelectedAsSubColumn, 1)
    }
    assert.equal(
      readDeviceCatalog(await fs.readFile(file(pdbName))).property[0].deviceName,
      'Coder'
    )
    // A native grid update can relocate the track to a different physical page.
    const savedDevice = readDeviceCatalog(await fs.readFile(file(pdbName)))
    assert.equal(
      savedDevice.content.find((row) => row.content_id === operation.trackId)?.bpmx100,
      12800
    )
    for (const name of [oneName + '-wal', oneName + '-journal', baseName + '-wal']) {
      await fs.writeFile(file(name), 'uncommitted')
      assert.equal((await inspect()).state, 'protected')
      await assert.rejects(prepare(request), /事务/)
      await fs.unlink(file(name))
    }
    const changes = openUsbOneLibraryDatabase(file(oneName), false)
    try {
      changes.exec(
        "UPDATE property SET backGroundColorType=1,appVersion='70301'; UPDATE content SET djPlayCount=27,titleForSearch='abc',informationUpdateCount=3; UPDATE playlist_content SET sequenceNo=sequenceNo+5"
      )
    } finally {
      changes.close()
    }
    assert.equal((await inspect()).state, 'unified')
    await fs.unlink(file(pdbName))
    await manage('repair')
    const retained = readPublished(oneName)
    assert.equal(retained.content[0].djPlayCount, 27)
    assert.equal(retained.property[0].backGroundColorType, 1)
    assert.equal(retained.property[0].appVersion, '70301')
    const reordered = await prepare({
      kind: 'remove-from-playlist',
      playlistId: 1,
      memberPositions: [2],
      trackIds: [1],
      expectedTrackIds: [1, 2, 1]
    })
    await store.commit(reordered)
    assert.equal((await inspect()).state, 'unified')
    await assert.rejects(
      prepare({ kind: 'reorder', playlistId: 1, trackIds: [2, 1, 1], expectedTrackIds: [1, 2, 1] }),
      /变化/
    )
  } finally {
    for (const stage of stages) await fs.rm(stage, { force: true, recursive: true })
    await fs.rm(dir, { force: true, recursive: true })
  }
}
void run().catch((error) => {
  process.stderr.write(String(error.stack ?? error))
  process.exitCode = 1
})
