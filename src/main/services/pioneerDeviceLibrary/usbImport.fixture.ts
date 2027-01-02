import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import type { UsbImportInput } from '../../../shared/usbImport'
import { computeUsbWaveforms } from 'rust_package'
import { usbOrderKeys } from '../../../shared/usbOrder'
import { readUsbImportMetadata } from './importAssets'
import { composeUsbImportFamily } from './importAssets/container'
import { planUsbImport } from './usbImportPlan'
import { type importAssetIO } from './usbImportMedia'
import { readSqlCatalog, patchSqlCatalog } from './usbCatalog'
import { openUsbOneLibraryDatabase } from './usbOneLibraryConnection'
import { copyPublishedOneLibrary } from './usbOneLibraryFixtureSupport'
import { mutateUsbOneLibraryCopy } from './usbOneLibrary'
import { emptyUsbMutation } from './usbWriteModel'
import { baseName, oneName, pdbName, extName } from './usbCatalogFiles'
import { readDeviceCatalog } from './usbDeviceCatalog'
import { inspectUsbSync } from './usbSyncDisk'
import { configureUsbRecovery, usbRecovery } from './usbLocalRecovery'
import { resolveUsbFile, usbFileHash } from './usbWriteFiles'
import { catalogTree } from './usbSyncTree'

const samples = new Int16Array(44100 * 2 * 4)
function audio(seed: number) {
  const data = Buffer.alloc(44 + samples.byteLength)
  data.write('RIFF')
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(2, 22)
  data.writeUInt32LE(44100, 24)
  data.writeUInt32LE(176400, 28)
  data.writeUInt16LE(4, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(samples.byteLength, 40)
  data.writeInt16LE(seed, 46)
  return data
}

const io: typeof importAssetIO = {
  readUsbImportMetadata: async (source) => ({
    ...(await readUsbImportMetadata(source)),
    artist: '测试艺人',
    album: 'Album',
    genre: 'House',
    label: 'Label',
    key: '1A',
    hasArtwork: true
  }),
  readUsbImportCues: async (source) => ({
    hotCues: source.endsWith('sound-2.wav')
      ? [{ slot: 7, sec: 1.111, isLoop: true, loopEndSec: 3.333 }]
      : [{ slot: 2, sec: 1.2 }],
    memoryCues: []
  }),
  async stageUsbImportAssets(source, audioPath, stage) {
    const metadata = await io.readUsbImportMetadata(source)
    const cues = await io.readUsbImportCues(source)
    const family = composeUsbImportFamily({
      audioPath,
      waves: computeUsbWaveforms(samples, 44100),
      beats: [
        { timeMicros: 0, position: 1, bpm: 120 },
        { timeMicros: 500000, position: 2, bpm: 120 }
      ],
      ...cues
    })
    const files = {
      dat: path.join(stage, 'test.DAT'),
      ext: path.join(stage, 'test.EXT'),
      twoEx: path.join(stage, 'test.2EX')
    }
    for (const k of ['dat', 'ext', 'twoEx'] as const) await fs.writeFile(files[k], family[k])
    const artwork = { small: path.join(stage, 'small.jpg'), medium: path.join(stage, 'large.jpg') }
    await fs.writeFile(artwork.small, 'small')
    await fs.writeFile(artwork.medium, 'large')
    return {
      ...files,
      metadata: { ...metadata, bpm: 12000 },
      ...cues,
      artwork,
      hasPhrase: false,
      key: '1A',
      bpm: 12000,
      beats: 2
    }
  }
}

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'usb-import-test-'))
  const root = path.join(dir, 'drive')
  const file = (name: string) => path.join(root, 'PIONEER', 'rekordbox', name)
  const device = async () =>
    readDeviceCatalog(await fs.readFile(file(pdbName)), await fs.readFile(file(extName)))
  const published = (name: string, options?: Parameters<typeof readSqlCatalog>[1]) =>
    readSqlCatalog(copyPublishedOneLibrary(file(name), dir), options)
  const one = () => published(oneName)
  const plan = async (input: UsbImportInput, revision?: string) =>
    planUsbImport(input, await fs.mkdtemp(path.join(dir, 'stage-')), 'FAT32', revision, io)
  const publish = async (input: UsbImportInput) => {
    const before = await plan(input)
    const result = await plan(input, before.revision)
    if (result.replacements.length) await usbRecovery()!.commit({ root, ...result })
    return result
  }
  try {
    await fs.mkdir(root)
    const songs = await Promise.all(
      [1, 2, 3, 4, 5].map(async (i) => {
        const song = path.join(dir, 'sound-' + i + '.wav')
        await fs.writeFile(song, audio(i))
        return song
      })
    )
    const input = {
      rootPath: root,
      filePaths: [songs[0], songs[1], songs[0]],
      playlistPath: ['演出', '周五']
    }
    const bank = {
      name: '模版 🎧',
      slots: [
        { slot: 7, filePath: songs[1], hotCueSlot: 7 },
        { slot: 0, filePath: songs[0], hotCueSlot: 2 }
      ]
    }
    const first = { ...input, hotCueAutoLoad: false, hotCueBank: bank }
    const start = await plan(first)
    assert.equal(start.preview.state, 'empty')
    assert.equal(start.preview.newAudio, 2)
    assert.deepEqual(start.preview.warnings, ['duplicates'])
    assert.deepEqual(
      start.preview.targets.map((t) => t.after),
      [2, 2]
    )
    const noPlaylist = await plan({ ...input, playlistPath: [], preservePlaylistOrder: true })
    assert.deepEqual(noPlaylist.preview.warnings, ['duplicates'])
    assert.deepEqual(
      noPlaylist.preview.targets.map((t) => t.after),
      [2, 2]
    )
    assert.deepEqual(
      start.preview.audio.map((r) => r.filePath),
      songs.slice(0, 2)
    )
    assert.deepEqual(
      start.preview.audio.map((r) => r.hotCueSlots),
      [[2], [7]]
    )
    await assert.rejects(plan({ ...first, hotCueAutoLoad: true }, start.revision), /预览/)
    await assert.rejects(plan({ ...first, hotCueBank: undefined }, start.revision), /预览/)
    const bound = async (id: number, revision?: string) =>
      planUsbImport(
        first,
        await fs.mkdtemp(path.join(dir, 'stage-')),
        'FAT32',
        revision,
        io,
        async () => [
          {
            file: songs[0],
            masterDbId: 19,
            masterContentId: id,
            size: audio(1).length,
            information: 1,
            analysis: 1,
            cue: 1
          }
        ]
      )
    const linked = await bound(42)
    assert.notEqual(linked.revision, start.revision)
    await assert.rejects(bound(43, linked.revision), /预览/)
    assert.deepEqual(await fs.readdir(root), [])
    await fs.mkdir(path.dirname(file(pdbName)), { recursive: true })
    await fs.writeFile(
      path.join(root, '.frkb-usb-id.json'),
      JSON.stringify({ uuid: randomUUID(), version: 1 })
    )
    configureUsbRecovery(path.join(dir, 'local'))
    await publish(first)
    assert.equal((await inspectUsbSync(root)).state, 'unified')
    assert.throws(() => published(oneName, { snapshot: true }), /快照/)
    assert.equal(published(baseName, { snapshot: true }).property[0].deviceName, '')
    // Native-style libraries keep cues in ANLZ, but ratings and track colors
    // must still go through the content table on both property layouts.
    for (const name of [oneName, baseName]) {
      const copy = path.join(dir, 'attributes-' + name)
      await fs.copyFile(file(name), copy)
      const old = openUsbOneLibraryDatabase(copy, false)
      try {
        assert.equal(old.pragma('journal_mode = DELETE', { simple: true }), 'delete')
      } finally {
        old.close()
      }
      const oldBytes = await fs.readFile(copy)
      const change = {
        ...emptyUsbMutation(),
        attributeUpdates: [
          { trackId: 1, rating: 4, colorId: 7 },
          { trackId: 2, rating: 5, colorId: 2 }
        ]
      }
      const before = readSqlCatalog(copy)
      patchSqlCatalog(copy, before, structuredClone(before))
      assert.deepEqual(await fs.readFile(copy), oldBytes)
      mutateUsbOneLibraryCopy(copy, change, root)
      const saved = readSqlCatalog(copyPublishedOneLibrary(copy, dir))
      assert.deepEqual(saved.cue, before.cue)
      for (const update of change.attributeUpdates) {
        const row = saved.content.find((r) => r.content_id === update.trackId)!
        const original = before.content.find((r) => r.content_id === update.trackId)!
        assert.equal(row.rating, update.rating)
        assert.equal(row.color_id, update.colorId)
        assert.equal(row.informationUpdateCount, Number(original.informationUpdateCount) + 1)
      }
      mutateUsbOneLibraryCopy(copy, change, root)
      assert.deepEqual(readSqlCatalog(copy), saved)
    }
    const d = await device()
    for (const c of [d, one(), published(baseName)]) {
      assert.deepEqual(
        c.content.map((r) => r.isHotCueAutoLoadOn),
        [0, 0]
      )
      assert.deepEqual(
        c.hotCueBankList.map((r) => r.name),
        [bank.name]
      )
      assert.deepEqual(c.hotCueBankList_cue, [
        { hotCueBankList_id: 1, cue_id: 1, sequenceNo: 1 },
        { hotCueBankList_id: 1, cue_id: 2, sequenceNo: 8 }
      ])
      assert.deepEqual(
        c.cue.map((r) => [
          r.kind,
          r.content_id,
          r.inUsec,
          r.outUsec,
          r.in150FramePerSec,
          r.out150FramePerSec
        ]),
        [
          [101, 1, 1200000, -1, 180, 0],
          [101, 2, 1111000, 3333000, 166, 499]
        ]
      )
    }
    assert.deepEqual(
      one().cue.map((row) => row.isActiveLoop),
      [null, null]
    )
    assert.equal(d.content.length, 2)
    assert.deepEqual(catalogTree(d), catalogTree(one()))
    assert.equal(d.image.length, 2)
    assert.notEqual(d.image[0].path, one().image[0].path)
    const dat = resolveUsbFile(root, String(d.content[0].analysisDataFilePath))
    const old = await usbFileHash(dat)
    const again = await publish({ ...first, hotCueAutoLoad: true })
    assert.equal(again.replacements.length, 0)
    assert.deepEqual(again.preview.audio[0].hotCueSlots, [2])
    await assert.rejects(
      plan({ ...input, hotCueBank: { ...bank, slots: bank.slots.slice(0, 1) } }),
      /同名/
    )
    await assert.rejects(
      plan({ ...input, hotCueBank: { ...bank, slots: [{ ...bank.slots[0], hotCueSlot: 3 }] } }),
      /对应的 Hot Cue/
    )
    const extra = { ...input, hotCueBank: { ...bank, name: 'second' } }
    await publish(extra)
    assert.equal((await publish(extra)).replacements.length, 0)
    for (const c of [await device(), one()]) {
      assert.deepEqual(
        c.hotCueBankList.map((r) => r.name),
        [bank.name, 'second']
      )
      assert.deepEqual(c.hotCueBankList_cue.slice(0, 2), d.hotCueBankList_cue)
      assert.deepEqual(
        c.content.map((r) => r.isHotCueAutoLoadOn),
        [0, 0]
      )
      assert.equal(c.cue.length, 4)
    }
    const changed = path.join(dir, 'retagged.wav')
    await fs.copyFile(songs[0], changed)
    const edited = { ...input, filePaths: [changed, songs[2]] }
    const stale = await plan(edited)
    await fs.writeFile(songs[2], audio(7))
    await assert.rejects(plan(edited, stale.revision), /预览/)
    const result = await publish(edited)
    assert.equal(result.preview.newAudio, 1)
    assert.equal(result.preview.targets[0].updated, 1)
    for (const c of [await device(), one()])
      assert.equal(c.content.find((r) => r.content_id === 3)?.isHotCueAutoLoadOn, 1)
    assert.equal((await device()).content.find((row) => row.content_id === 1)?.title, 'retagged')
    assert.equal(one().content.find((row) => row.content_id === 1)?.title, 'retagged')
    assert.equal(await usbFileHash(dat), old)
    assert.equal((await inspectUsbSync(root)).state, 'unified')
    const current = one()
    const adjusted = structuredClone(current)
    adjusted.content[0].rating = 4
    patchSqlCatalog(file(oneName), current, adjusted)
    assert.equal((await inspectUsbSync(root)).state, 'pending')
    await publish({ ...input, filePaths: [songs[1]] })
    assert.equal((await device()).content.find((row) => row.content_id === 1)?.rating, 4)
    assert.equal((await inspectUsbSync(root)).state, 'unified')
    // Switch to an independent pair with an unrelated ID and deliberate repeats and reordering.
    configureUsbRecovery(path.join(dir, 'other'))
    await fs.unlink(file(baseName))
    const prior = one(),
      independent = structuredClone(prior)
    independent.playlist.find((r) => r.name === '周五')!.playlist_id = 42
    independent.playlist_content = [3, 2, 1, 2].map((content_id, i) => ({
      playlist_id: 42,
      sequenceNo: i + 1,
      content_id
    }))
    patchSqlCatalog(file(oneName), prior, independent)
    const order = usbOrderKeys(
      root,
      [3, 2, 1, 2].map((trackId) => ({
        trackId,
        filePath: resolveUsbFile(
          root,
          String(prior.content.find((row) => row.content_id === trackId)!.path)
        )
      }))
    )
    const pref = path.join(root, '.frkb', 'order', 'oneLibrary-42.json')
    await fs.mkdir(path.dirname(pref), { recursive: true })
    await fs.writeFile(
      pref,
      JSON.stringify({
        version: 1,
        kind: 'oneLibrary',
        playlistId: 42,
        order,
        prefs: {
          mode: 'steady',
          priority: 'balanced',
          harmonyMode: 'auto',
          openerKey: order[0],
          closerKey: order[3],
          blocks: [{ id: 'pair', itemIds: order.slice(1, 3) }]
        }
      })
    )
    const fresh = { ...input, filePaths: [songs[3]] }
    const separate = await publish(fresh)
    assert.equal(separate.preview.state, 'separate')
    const afterOrder = JSON.parse(await fs.readFile(pref, 'utf8'))
    assert.equal(afterOrder.order.length, 5)
    assert.deepEqual(afterOrder.order.slice(0, 4), order)
    assert.deepEqual(afterOrder.prefs.blocks, [{ id: 'pair', itemIds: order.slice(1, 3) }])
    assert.equal(afterOrder.prefs.openerKey, order[0])
    assert.equal(afterOrder.prefs.closerKey, order[3])
    assert.deepEqual(catalogTree(await device()).find((r) => !r.folder)?.members, [1, 2, 3, 4])
    assert.deepEqual(catalogTree(one()).find((r) => !r.folder)?.members, [3, 2, 1, 2, 4])
    await assert.rejects(fs.access(file(baseName)))
    const extend = {
      ...input,
      preservePlaylistOrder: true,
      filePaths: [songs[0], songs[1], songs[1], songs[2], songs[0], songs[1]]
    }
    await publish(extend)
    assert.deepEqual(
      catalogTree(await device()).find((r) => !r.folder)?.members,
      [1, 2, 3, 4, 2, 1, 2]
    )
    assert.deepEqual(catalogTree(one()).find((r) => !r.folder)?.members, [3, 2, 1, 2, 4, 1, 2])
    const extendedOrder = JSON.parse(await fs.readFile(pref, 'utf8'))
    const extendedTracks = one().content
    const extendedKeys = usbOrderKeys(
      root,
      [3, 2, 1, 2, 4, 1, 2].map((trackId) => ({
        trackId,
        filePath: resolveUsbFile(
          root,
          String(extendedTracks.find((row) => row.content_id === trackId)!.path)
        )
      }))
    )
    assert.deepEqual(extendedOrder.order, extendedKeys)
    assert.deepEqual(extendedOrder.prefs, {
      ...afterOrder.prefs,
      openerKey: extendedKeys[0],
      closerKey: extendedKeys[3],
      blocks: [{ id: 'pair', itemIds: extendedKeys.slice(1, 3) }]
    })
    assert.equal((await publish(extend)).replacements.length, 0)
    const oneHash = await usbFileHash(file(oneName))
    const singleBank = {
      name: 'Cross-library',
      slots: [{ slot: 5, filePath: songs[4], hotCueSlot: 2 }]
    }
    const single = { ...input, filePaths: [songs[4]], hotCueBank: singleBank }
    await publish({ ...single, scope: 'deviceLibrary', hotCueAutoLoad: false })
    assert.equal(await usbFileHash(file(oneName)), oneHash)
    assert.equal((await device()).hotCueBankList.length, 3)
    assert.equal(one().hotCueBankList.length, 2)
    const deviceHash = await usbFileHash(file(pdbName))
    const peer = await publish({ ...single, scope: 'oneLibrary', hotCueAutoLoad: true })
    assert.equal(peer.preview.newAudio, 0)
    assert.equal(await usbFileHash(file(pdbName)), deviceHash)
    assert.equal(one().content.length, 5)
    assert.equal(one().content.at(-1)?.isHotCueAutoLoadOn, 0)
    assert.equal(one().hotCueBankList_cue.at(-1)?.sequenceNo, 6)
    assert.equal(one().hotCueBankList.length, 3)
    await fs.unlink(file(oneName))
    assert.equal((await plan(input)).preview.scope, 'deviceLibrary')
    await publish({ ...input, scope: 'both' })
    assert.equal((await inspectUsbSync(root)).state, 'unified')
    assert.equal(one().content.length, 5)
    assert(one().cue.every((r) => r.isActiveLoop === null && r.kind === 101))
    // A native six-column property table can sit next to a full eight-column snapshot.
    const editOne = (sql: string) => {
      const db = openUsbOneLibraryDatabase(file(oneName), false)
      try {
        db.exec(sql)
      } finally {
        db.close()
      }
    }
    editOne('ALTER TABLE property DROP COLUMN appVersion; ALTER TABLE property DROP COLUMN appName')
    assert.equal((await inspectUsbSync(root)).state, 'unified')
    const mixed = { ...input, playlistPath: ['Mixed schema'], hotCueBank: { ...bank, name: 'D' } }
    await publish(mixed)
    assert.equal((await inspectUsbSync(root)).state, 'unified')
    assert.throws(() => published(oneName, { snapshot: true }), /快照/)
    const snapshot = published(baseName, { snapshot: true })
    assert.equal(snapshot.hotCueBankList.length, 4)
    assert.deepEqual(snapshot.hotCueBankList_cue, (await device()).hotCueBankList_cue)
    assert.deepEqual(snapshot.hotCueBankList_cue, one().hotCueBankList_cue)
    assert.deepEqual(catalogTree(snapshot), catalogTree(one()))
    assert.deepEqual(catalogTree(snapshot), catalogTree(await device()))
    assert.equal((await publish(mixed)).replacements.length, 0)
    // Same encoded audio via a second path. The order changes even if both media stay identical.
    const a = path.join(dir, 'A.wav')
    const b = path.join(dir, 'B.wav')
    const alias = path.join(dir, 'A copy.wav')
    await fs.writeFile(a, audio(11))
    await fs.writeFile(b, audio(12))
    await fs.copyFile(a, alias)
    const ordered = {
      rootPath: root,
      playlistPath: ['演出', 'Repeat'],
      preservePlaylistOrder: true,
      filePaths: [a, b, alias],
      hotCueBank: { name: 'Repeat bank', slots: [{ slot: 1, filePath: b, hotCueSlot: 2 }] }
    }
    const beforeRepeat = await plan(ordered)
    assert.deepEqual(beforeRepeat.preview.warnings, ['repeatedMembers'])
    assert.equal(beforeRepeat.preview.newAudio, 2)
    assert.deepEqual(
      beforeRepeat.preview.targets.map((t) => t.after),
      [3, 3]
    )
    await assert.rejects(
      plan({ ...ordered, filePaths: [a, alias, b] }, beforeRepeat.revision),
      /预览/
    )
    await assert.rejects(plan({ ...ordered, filePaths: [a, b, a] }, beforeRepeat.revision), /预览/)
    await fs.copyFile(b, alias)
    await assert.rejects(plan(ordered, beforeRepeat.revision), /预览/)
    await fs.copyFile(a, alias)
    const repeated = await publish(ordered)
    assert.equal(repeated.replacements.filter((item) => item.target.endsWith('.wav')).length, 2)
    for (const c of [await device(), one(), published(baseName, { snapshot: true })]) {
      assert.equal(c.content.length, 7)
      assert.deepEqual(catalogTree(c).find((r) => r.name === 'Repeat')?.members, [6, 7, 6])
      assert.equal(c.cue.at(-1)?.content_id, 7)
    }
    assert.equal((await publish(ordered)).replacements.length, 0)
    assert.equal((await inspectUsbSync(root)).state, 'unified')
    editOne('UPDATE property SET backGroundColorType = 7')
    assert.equal((await inspectUsbSync(root)).state, 'protected')
    await assert.rejects(plan(input), /版本/)
    editOne('UPDATE property SET backGroundColorType = 0; CREATE INDEX extra ON content(title)')
    assert.throws(() => one(), /结构/)
    assert.equal((await inspectUsbSync(root)).state, 'protected')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}
void run().catch((error) => {
  process.stderr.write(String(error.stack ?? error))
  process.exitCode = 1
})
