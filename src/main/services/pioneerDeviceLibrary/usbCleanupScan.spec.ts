import fs from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { scanUsbCleanup } from './usbCleanupScan'
import {
  pdbEntry,
  pdbExportMetadata,
  pdbFixture,
  pdbHistoryEntry,
  pdbNamedRow,
  pdbPlaylist,
  pdbTrack,
  standardPdbFixture
} from './usbPdbFixtures'
import { buildDocument } from './usbAnlzContainer'

const roots: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true })
})

const exported = 'PIONEER/rekordbox/export.pdb'
async function write(root: string, relative: string, data: string | Buffer) {
  const file = path.join(root, relative)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, data)
}
async function fixture(pdb = standardPdbFixture()) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-cleanup-test-'))
  roots.push(root)
  await write(root, exported, pdb)
  return root
}
function analysis(owner: string) {
  const header = Buffer.alloc(12)
  header.write('PMAI')
  header.writeUInt32BE(12, 4)
  const pp = Buffer.from(owner + '\0', 'utf16le').swap16()
  const bytes = Buffer.alloc(16 + pp.length)
  bytes.write('PPTH')
  bytes.writeUInt32BE(16, 4)
  bytes.writeUInt32BE(bytes.length, 8)
  bytes.writeUInt32BE(pp.length, 12)
  pp.copy(bytes, 16)
  return buildDocument({ header, sections: [{ kind: 'PPTH', bytes }] })
}
const scan = (root: string) => scanUsbCleanup(root, new AbortController().signal, () => {})

describe('只读清理扫描', () => {
  it('精确取文件和歌单引用，保护可找回波形并报告缺失、错配和损坏', async () => {
    const root = await fixture()
    await write(root, 'Contents/音乐/一首歌.mp3', '1')
    await write(root, 'Contents/3.mp3', 'abc')
    await write(root, 'Contents/新音乐/失联.FLAC', '音频')
    await write(root, 'Contents/._3.mp3', 'sidecar')
    await write(root, 'Contents/不要删/曲单.m3u8', 'manual')
    await write(root, 'PIONEER REC/REC.wav', 'not exported')
    await write(root, 'PIONEER/USBANLZ/1/ANLZ0000.DAT', analysis('/Contents/another.mp3'))
    await write(root, 'PIONEER/USBANLZ/2/ANLZ0000.DAT', 'bad header')
    await write(root, 'PIONEER/USBANLZ/extra/ANLZ0001.DAT', analysis('/Contents/新音乐/失联.FLAC'))
    await write(root, 'PIONEER/USBANLZ/extra/ANLZ0001.EXT', analysis('/Contents/新音乐/失联.FLAC'))
    await write(root, 'PIONEER/USBANLZ/extra/ANLZ0002.DAT', analysis('/Contents/已删除.mp3'))
    await write(root, 'PIONEER/USBANLZ/extra/other.DAT', 'user')
    await write(root, 'PIONEER/Artwork/封面.jpg', 'bad')
    await write(root, 'PIONEER/Artwork/a77.jpg', 'bad orphan')
    await write(
      root,
      'PIONEER/Artwork/a78.gif',
      Buffer.from('47494638396101000100800000000000ffffff2c00000000010001000002024401003b', 'hex')
    )
    await write(root, 'PIONEER/USBANLZ/extra/ANLZ0003.DAT', 'bad orphan')
    await fs.mkdir(path.join(root, 'Contents', 'empty'))
    const batches: string[] = []
    const result = await scanUsbCleanup(root, new AbortController().signal, ({ items }) => {
      if (items) batches.push(...items.map((item) => item.id))
    })
    expect(result.complete, JSON.stringify(result.items)).toBe(true)
    expect(result.items.map((i) => i.id)).toEqual(batches)
    expect(
      result.items
        .filter((i) => i.kind !== 'issue')
        .map((i) => i.path)
        .sort()
    ).toEqual([
      'Contents/3.mp3',
      'Contents/empty',
      'Contents/新音乐/失联.FLAC',
      'PIONEER/Artwork/a78.gif',
      'PIONEER/USBANLZ/extra/ANLZ0002.DAT'
    ])
    expect(result.items.find((i) => i.kind === 'unassigned')).toMatchObject({
      path: 'Contents/3.mp3',
      bytes: 3,
      libraryType: 'deviceLibrary',
      trackId: 3
    })
    expect(result.items.find((i) => i.kind === 'orphan')).toMatchObject({
      path: 'Contents/新音乐/失联.FLAC',
      analyzePath: 'PIONEER/USBANLZ/extra/ANLZ0001.DAT'
    })
    expect(result.items.find((i) => i.path === 'PIONEER/Artwork/封面.jpg')).toMatchObject({
      issue: 'invalidArtwork',
      issueTracks: [{ title: '一首歌.mp3' }]
    })
    expect(result.items.find((i) => i.issue === 'missingAudio')?.issueTracks).toMatchObject([
      { title: '2.mp3' }
    ])
    expect(result.items.find((i) => i.issue === 'mismatchedAnalysis')?.issueTracks).toMatchObject([
      { title: '一首歌.mp3' }
    ])
    expect(result.items.map((i) => i.issue)).toEqual(
      expect.arrayContaining([
        'mismatchedAnalysis',
        'invalidAnalysis',
        'missingAudio',
        'missingAnalysis',
        'invalidArtwork'
      ])
    )
    expect(result.audioSizes).toEqual(new Set([1, 3, 6]))
    for (const item of result.items.filter((i) => i.kind === 'issue')) {
      expect(result.items.some((i) => i.kind !== 'issue' && i.path === item.path)).toBe(false)
    }
    expect(result.referenced.has('contents/3.mp3')).toBe(true)
    expect(result.hashes.get(exported)).toMatch(/^[0-9a-f]{64}$/)
    const again = await scan(root)
    expect(again.revision).toBe(result.revision)
    expect(again.items.map((i) => i.id).sort()).toEqual([...batches].sort())
    await fs.utimes(path.join(root, 'Contents', '3.mp3'), 100, 100)
    expect((await scan(root)).revision).not.toBe(result.revision)
    expect(await fs.readFile(path.join(root, exported))).toEqual(standardPdbFixture())
  })

  it('按目录和编号保护两套封面及缩略图，仍报告缺少的原图', async () => {
    const root = await fixture(
      pdbFixture([
        { type: 0, rows: [pdbTrack(1, '/Contents/.Artist/track.mp3', 1)] },
        { type: 7, rows: [pdbPlaylist(1, 'Live')] },
        { type: 8, rows: [pdbEntry(1, 1, 1)] },
        { type: 13, rows: [pdbNamedRow(1, '/PIONEER/Artwork/00001/b1.jpg')] }
      ])
    )
    await write(root, 'Contents/.Artist/track.mp3', 'audio')
    const image = Buffer.concat([
      Buffer.from('ffd8ff', 'hex'),
      Buffer.alloc(30),
      Buffer.from('ffd9', 'hex')
    ])
    for (const name of ['00001/a1.jpg', '00001/b1_m.jpg', '00001/a1_m.jpg', '00002/a1.jpg']) {
      await write(root, 'PIONEER/Artwork/' + name, image)
    }
    const result = await scan(root)
    expect(result.complete).toBe(true)
    expect(result.items.filter((i) => i.issue === 'protected')).toEqual([])
    expect(result.items.filter((i) => i.issue === 'missingArtwork')).toMatchObject([
      { path: 'PIONEER/Artwork/00001/b1.jpg', issueTracks: [{ title: 'track.mp3' }] }
    ])
    expect(result.items.filter((i) => !i.issue)).toMatchObject([
      { kind: 'artwork', path: 'PIONEER/Artwork/00002/a1.jpg' }
    ])
  })
  it('保留历史场次和可核实日期，拒绝 Hot Cue Bank 引用、同库歧义和跨库共享', async () => {
    const root = await fixture(
      pdbFixture([
        {
          type: 0,
          rows: [pdbTrack(1), pdbTrack(2), pdbTrack(3), pdbTrack(4), pdbTrack(5, '/contents/4.MP3')]
        },
        { type: 7, rows: [pdbPlaylist(1, 'Empty')] },
        { type: 8, rows: [] },
        { type: 9, rows: [pdbPlaylist(1, 'Cue Bank')] },
        { type: 10, rows: [Buffer.from('01000000010000000100000001000000', 'hex')] },
        {
          type: 15,
          rows: [
            Buffer.from(
              '000000000000000000000000ffffffff0000000000000000ce050000b3260000010000000100000065000000',
              'hex'
            )
          ]
        },
        { type: 11, rows: [pdbNamedRow(1, '2025-04-17'), pdbNamedRow(2, 'Club')] },
        { type: 12, rows: [pdbHistoryEntry(1, 2, 1), pdbHistoryEntry(2, 2, 1)] }
      ])
    )
    for (const id of [1, 2, 3, 4, 6]) await write(root, 'Contents/' + id + '.mp3', 'song')
    const directory = path.join(root, 'Engine Library', 'Database2')
    await fs.mkdir(directory, { recursive: true })
    const db = new DatabaseSync(path.join(directory, 'm.db'))
    db.exec(
      "CREATE TABLE Track(path TEXT); INSERT INTO Track VALUES ('../Contents/3.mp3'),('../Contents/6.mp3')"
    )
    db.close()
    const result = await scan(root)
    expect(result.complete, JSON.stringify(result.items)).toBe(true)
    expect(result.items.filter((i) => i.kind !== 'issue')).toMatchObject([
      {
        path: 'Contents/2.mp3',
        kind: 'unassigned',
        history: [{ name: '2025-04-17', date: '2025-04-17' }, { name: 'Club' }]
      }
    ])
    expect(
      result.items
        .filter((i) => i.issue === 'protected')
        .map((i) => i.path)
        .sort()
    ).toEqual(['Contents/1.mp3', 'Contents/3.mp3', 'Contents/4.mp3'])
    expect(result.referenced.has('contents/6.mp3')).toBe(true)
  })

  it('扫描损坏数据库、越界路径或第二套不可读曲库时不推断孤立音频', async () => {
    for (const bytes of [
      Buffer.from('bad'),
      pdbFixture([
        { type: 0, rows: [pdbTrack(1, '/../outside.mp3')] },
        { type: 7, rows: [pdbPlaylist(1, 'P')] },
        { type: 8, rows: [pdbEntry(1, 1, 1)] }
      ]),
      pdbFixture([
        { type: 0, rows: [pdbTrack(1)] },
        { type: 7, rows: [] },
        { type: 8, rows: [] },
        { type: 19, rows: [pdbExportMetadata(23)] }
      ]),
      standardPdbFixture()
    ]) {
      const root = await fixture(bytes)
      await write(root, 'Contents/extra.wav', 'sound')
      if (bytes.equals(standardPdbFixture()))
        await write(root, 'PIONEER/rekordbox/exportLibrary.db', 'bad')
      const result = await scan(root)
      expect(result.complete).toBe(false)
      expect(result.items).toMatchObject([{ kind: 'issue', issue: 'invalidDatabase' }])
    }
  })
  it('多组同名分析、越界的内部音频路径和无归属文件不会被自动认领', async () => {
    const root = await fixture()
    await write(root, 'Contents/orphan.mp3', 'audio')
    const dir = 'PIONEER/USBANLZ/multiple/'
    await write(root, dir + 'ANLZ0000.DAT', analysis('/Contents/orphan.mp3'))
    await write(root, dir + 'ANLZ0001.DAT', analysis('/Contents/orphan.mp3'))
    await write(root, dir + 'ANLZ0002.DAT', analysis('/Contents/../outside.mp3'))
    await write(root, dir + 'ANLZ0003.DAT', analysis('/Other/folder.mp3'))
    await write(root, dir + 'ANLZ0004.3EX', 'unknown')
    await write(root, dir + 'ANLZ0005.DAT', analysis('/Contents/orphan.mp3'))
    await write(root, dir + 'ANLZ0005.EXT', analysis('/Contents/different.mp3'))
    const result = await scan(root)
    expect(result.complete).toBe(true)
    expect(result.items.find((item) => item.kind === 'orphan')?.analyzePath).toBeUndefined()
    expect(result.items.filter((item) => item.kind === 'analysis')).toEqual([])
    expect(result.items.find((i) => i.path === dir + 'ANLZ0002.DAT')?.issue).toBe('invalidAnalysis')
    expect(result.items.find((i) => i.path === dir + 'ANLZ0005.DAT')?.issue).toBe(
      'mismatchedAnalysis'
    )
  })
  it('目录不可读或指向其它位置时拒绝清理，不把读取失败当作缺失', async () => {
    const root = await fixture()
    await write(root, 'Contents/音乐/一首歌.mp3', 'sound')
    await write(root, 'unrelated/outside.mp3', 'other')
    await fs.symlink(path.join(root, 'unrelated'), path.join(root, 'Contents', 'alias'), 'junction')
    const read = fs.readdir
    vi.spyOn(fs, 'readdir').mockImplementation(async (dir, ...args) => {
      if (dir === path.join(root, 'Contents', '音乐')) throw new Error('I/O')
      return read(dir, ...args)
    })
    const result = await scan(root)
    expect(result.complete).toBe(false)
    expect(
      result.items
        .filter((i) => i.issue === 'unreadable')
        .map((i) => i.path)
        .sort()
    ).toEqual(['Contents/alias', 'Contents/音乐'])
    expect(
      result.items.some((i) => i.path.includes('outside.mp3') || i.path.endsWith('一首歌.mp3'))
    ).toBe(false)
  })
  it('排除隐藏目录、误入曲库的文档、未知附件和自存图片，先推送可试听的音频', async () => {
    const root = await fixture(
      pdbFixture([
        { type: 0, rows: [pdbTrack(1, '/Contents/note.txt')] },
        { type: 7, rows: [] },
        { type: 8, rows: [] }
      ])
    )
    await write(root, 'Contents/note.txt', 'private')
    await write(root, 'Contents/.hidden/song.wav', 'private')
    await fs.mkdir(path.join(root, 'Contents/.hidden/empty'))
    await write(root, 'Contents/ok.mp3', 'audio')
    const dir = 'PIONEER/USBANLZ/extra/ANLZ000'
    for (const [id, ext] of ['CUE', '3EX'].entries()) {
      await write(root, dir + id + '.DAT', analysis('/Contents/gone.mp3'))
      await write(root, dir + id + '.' + ext, 'unknown')
    }
    await write(
      root,
      'PIONEER/Artwork/my.gif',
      Buffer.from('47494638396101000100800000000000ffffff2c00000000010001000002024401003b', 'hex')
    )
    const batches: string[][] = []
    const result = await scanUsbCleanup(root, new AbortController().signal, ({ items }) => {
      if (items) batches.push(items.map((row) => row.path))
    })
    expect(result.complete).toBe(true)
    expect(result.items.filter((row) => !row.issue).map((row) => row.path)).toEqual([
      'Contents/ok.mp3'
    ])
    const audio = batches.findIndex((batch) => batch.includes('Contents/ok.mp3'))
    expect(audio).toBeGreaterThanOrEqual(0)
    expect(batches.findIndex((batch) => batch.includes('PIONEER/Artwork/my.gif'))).toBeGreaterThan(
      audio
    )
  })
  it('响应中途取消，不返回可清理的半份结果', async () => {
    const root = await fixture()
    const controller = new AbortController()
    await expect(
      scanUsbCleanup(root, controller.signal, ({ phase }) => {
        if (phase === 'files') controller.abort(new Error('cancelled'))
      })
    ).rejects.toThrow('cancelled')
  })
  it('扫描中库文件被替换时不再给出孤立文件候选', async () => {
    const root = await fixture()
    await write(root, 'Contents/orphan.mp3', 'audio')
    const read = fs.readdir
    vi.spyOn(fs, 'readdir').mockImplementation(async (dir, ...args) => {
      if (dir === path.join(root, 'Contents')) await write(root, exported, 'changed')
      return read(dir, ...args)
    })
    const result = await scan(root)
    expect(result.complete).toBe(false)
    expect(result.items.some((item) => item.kind === 'orphan')).toBe(false)
    expect(result.items.some((item) => item.issue === 'unreadable')).toBe(true)
  })
  it('支持加密 OneLibrary 和独立、同步双库，不改写盘上数据库', () => {
    const result = spawnSync(
      require('electron') as string,
      ['--require', 'tsx/cjs', path.join(import.meta.dirname, 'usbCleanupScan.fixture.ts')],
      {
        cwd: process.cwd(),
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        windowsHide: true,
        encoding: 'utf8',
        timeout: 60000
      }
    )
    expect(result.status, result.error?.message ?? result.stdout + result.stderr).toBe(0)
  }, 65000)
})
