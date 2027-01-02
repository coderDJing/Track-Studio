// pnpm exec vitest run src/main/services/pioneerDeviceLibrary/usbCleanupArtwork.spec.ts
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ensureExecutableOnMac, resolveBundledFfmpegPath } from '../../ffmpeg'
import {
  groupArtworkIssues,
  isUsbArtworkTarget,
  type UsbCleanupItem
} from '../../../shared/pioneerUsbCleanup'
import { inspectCleanup, selectedCleanupItems } from './usbCleanup'
import { UsbArtworkRepair } from './usbCleanupArtwork'
import { encodeUsbArtwork } from './usbCleanupArtworkImage'
import { configureUsbRecovery, usbRecovery } from './usbLocalRecovery'
import { UsbMediaRepair } from './usbMediaRepair'
import { resolveRepairCovers } from './usbMediaRepairCovers'
import { pdbEntry, pdbFixture, pdbNamedRow, pdbPlaylist, pdbTrack } from './usbPdbFixtures'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
const signal = new AbortController().signal
const guard = async () => {}
const progress = () => {}
const roots: string[] = []
let red: Buffer
let blue: Buffer
beforeAll(async () => {
  await ensureExecutableOnMac(resolveBundledFfmpegPath())
  const image = (color: string) =>
    execFileSync(
      resolveBundledFfmpegPath(),
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=' + color + ':size=360x300',
        '-frames:v',
        '1',
        '-c:v',
        'mjpeg',
        '-f',
        'image2pipe',
        'pipe:1'
      ],
      { windowsHide: true }
    )
  red = image('red')
  blue = image('blue')
})
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true })
})
const dir = 'PIONEER/Artwork/00001/'
const base = dir + 'a1.jpg'
const companion = dir + 'a1_m.jpg'
const db = 'PIONEER/rekordbox/export.pdb'

function tagged(cover: Buffer) {
  const data = Buffer.concat([Buffer.from('\0image/jpeg\0\x03\0'), cover])
  const n = data.length + 10
  const header = Buffer.from([
    73,
    68,
    51,
    3,
    0,
    0,
    n >> 21,
    (n >> 14) & 127,
    (n >> 7) & 127,
    n & 127
  ])
  const frame = Buffer.alloc(10)
  frame.write('APIC')
  frame.writeUInt32BE(data.length, 4)
  const audio = Buffer.alloc(417)
  audio.writeUInt32BE(0xfffb9000)
  return Buffer.concat([header, frame, data, audio, audio, audio])
}

async function disk(shared = false, existing = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-cover-test-'))
  roots.push(root)
  const file = (relative: string) => path.join(root, relative)
  const write = async (relative: string, data: Buffer) => {
    await fs.mkdir(path.dirname(file(relative)), { recursive: true })
    await fs.writeFile(file(relative), data)
  }
  const database = pdbFixture([
    { type: 0, rows: [pdbTrack(1, undefined, 1), pdbTrack(2, undefined, shared ? 1 : 2)] },
    { type: 7, rows: [pdbPlaylist(1, 'Set')] },
    { type: 8, rows: [pdbEntry(1, 1, 1), pdbEntry(1, 2, 2)] },
    { type: 13, rows: [1, 2, 3].map((id) => pdbNamedRow(id, '/' + dir + 'a' + id + '.jpg')) }
  ])
  await write(db, database)
  await write('Contents/1.mp3', tagged(red))
  await write('Contents/2.mp3', shared ? tagged(blue) : Buffer.from('no tags'))
  if (existing) await write(companion, blue)
  const scan = () => inspectCleanup(root, 'test-drive', signal, progress)
  const state = await scan()
  expect(state.report.complete).toBe(true)
  const groups = groupArtworkIssues(state.report.items)
  const id = groups.find((g) => g.items[0].path === base)!.id
  const repair = new UsbArtworkRepair(state)
  const preview = async (source?: string) => {
    const plan = await repair.preview(id, signal, source)
    if (plan.status !== 'ready') throw new Error(plan.status)
    return plan
  }
  const apply = (token: string, update = progress) =>
    repair.apply([{ id, token }], signal, guard, update)
  return { file, write, scan, state, groups, repair, database, preview, apply, id }
}

async function automatic(shared = false) {
  const drive = await disk(shared)
  const local = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-auto-cover-'))
  roots.push(local)
  configureUsbRecovery(local)
  const uuid = 'ab29c131-68d7-4b1f-a7bf-68d62dd1ad90'
  await drive.write('.frkb-usb-id.json', Buffer.from(JSON.stringify({ version: 1, uuid })))
  const scan = () => inspectCleanup(drive.file(''), uuid, signal, progress)
  const prepare = async () => {
    const state = await scan()
    const repair = new UsbMediaRepair(state)
    const plan = await repair.preview(signal, progress)
    return { state, plan, apply: () => repair.apply(plan.token, signal, guard, progress) }
  }
  return { ...drive, scan, prepare }
}

describe('自动修复按实际曲目引用补图', () => {
  it('自动跳过没有内嵌封面和没有曲目引用的记录，保留两种尺寸的新图', async () => {
    const { file, prepare, database } = await automatic()
    const { plan, apply } = await prepare()
    expect(plan.artwork).toEqual([
      { path: base, source: 'embedded' },
      { path: companion, source: 'embedded' }
    ])
    expect(plan.skipped.map((item) => item.reason)).toEqual(['noArtwork', 'noArtwork'])
    await expect(fs.stat(file(base))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await apply()).toEqual({ created: 2, renamed: 0 })
    const pair = await encodeUsbArtwork(red)
    expect(await fs.readFile(file(base))).toEqual(pair.small)
    expect(await fs.readFile(file(companion))).toEqual(pair.medium)
    expect(await fs.readFile(file('Contents/1.mp3'))).toEqual(tagged(red))
    expect(await fs.readFile(file(db))).toEqual(database)
    expect((await prepare()).plan.token).toBe('')
  })

  it.each(['small', 'medium'] as const)('已有 %s 时只写缺少的另一张，保留原文件', async (kept) => {
    const { write, file, prepare } = await automatic()
    const pair = await encodeUsbArtwork(red)
    const existing = kept === 'small' ? base : companion
    const missing = kept === 'small' ? companion : base
    await write(existing, pair[kept])
    const before = await fs.stat(file(existing), { bigint: true })
    const { state, plan, apply } = await prepare()
    expect(plan.artwork).toEqual([{ path: missing, source: 'embedded' }])
    if (kept === 'small') {
      const group = groupArtworkIssues(state.report.items).find((g) => g.items[0].path === missing)!
      expect(group.supported).toBe(true)
      expect(await new UsbArtworkRepair(state).preview(group.id, signal)).toMatchObject({
        paths: [companion]
      })
    }
    expect(await apply()).toEqual({ renamed: 0, created: 1 })
    expect((await fs.stat(file(existing), { bigint: true })).mtimeNs).toBe(before.mtimeNs)
    expect(await fs.readFile(file(base))).toEqual(pair.small)
    expect(await fs.readFile(file(companion))).toEqual(pair.medium)
    expect((await prepare()).plan.token).toBe('')
  })

  it('同一首歌只有一套图时原样复制，交叉残缺且图源冲突时拒绝合并', async () => {
    const a = await encodeUsbArtwork(red)
    const b = await encodeUsbArtwork(blue)
    const other = dir + 'b99.jpg',
      larger = dir + 'b99_m.jpg'
    const group = {
      owners: ['Contents/music.mp3'],
      existing: [base, companion],
      missing: [other, larger]
    }
    const read = async (file: string) =>
      file === base ? a.small : file === companion ? a.medium : b.medium
    const none = async () => null
    expect(await resolveRepairCovers(group, read, none)).toEqual([
      { path: other, source: 'library', bytes: a.small },
      { path: larger, source: 'library', bytes: a.medium }
    ])
    const split = { ...group, existing: [base, larger], missing: [companion, other] }
    expect(await resolveRepairCovers(split, read, async () => red)).toBe('conflict')
    const partial = { ...group, existing: [base], missing: [companion] }
    expect(await resolveRepairCovers(partial, read, async () => blue)).toMatchObject([
      { path: companion, source: 'companion' }
    ])
  })

  it.each([true, false])(
    '发布中出现第三方文件，只撤回自己写的图片（字节相同 %s）',
    async (equal) => {
      const { write, file, prepare } = await automatic()
      const { apply } = await prepare()
      const other = equal ? (await encodeUsbArtwork(red)).medium : blue
      const copy = fs.copyFile.bind(fs)
      let triggered = false
      const spy = vi.spyOn(fs, 'copyFile').mockImplementation(async (src, dest, flags) => {
        if (dest === file(companion) && !triggered) {
          triggered = true
          await write(companion, other)
        }
        await copy(src, dest, flags)
      })
      try {
        await expect(apply()).rejects.toThrow()
        expect(triggered).toBe(true)
        expect(await fs.readFile(file(companion))).toEqual(other)
        await expect(fs.stat(file(base))).rejects.toMatchObject({ code: 'ENOENT' })
        expect(await usbRecovery()?.hasPending(file(''))).toBe(false)
      } finally {
        spy.mockRestore()
      }
    }
  )

  it('同图多首歌冲突时不写，预览后出现文件时拒绝覆盖', async () => {
    const shared = await automatic(true)
    const conflict = await shared.prepare()
    expect(conflict.plan.token).toBe('')
    expect(conflict.plan.skipped.map((item) => item.reason)).toEqual(['conflict', 'conflict'])
    const { write, prepare, file } = await automatic()
    const { apply } = await prepare()
    await write(companion, blue)
    await expect(apply()).rejects.toThrow()
    expect(await fs.readFile(file(companion))).toEqual(blue)
    await expect(fs.stat(file(base))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('补齐设备封面', () => {
  it('只根据相同的音频路径集合合并双库，不按标题或图片编号猜测', () => {
    function issue(id: string, owners: string[]): UsbCleanupItem {
      return {
        id,
        kind: 'issue',
        issue: 'missingArtwork',
        path: dir + id + '.jpg',
        bytes: 0,
        issueTracks: owners.map((audioPath) => ({ audioPath, title: 'Same' }))
      }
    }
    const grouped = groupArtworkIssues([
      issue('a1', ['Contents/A.mp3', 'Contents/b.mp3']),
      issue('b2', ['contents/B.mp3', 'Contents/a.mp3']),
      issue('b1', ['Contents/c.mp3']),
      issue('b3', [])
    ])
    expect(grouped.map((g) => g.items.map((i) => i.id))).toEqual([['a1', 'b2'], ['b1']])
    for (const file of [
      'Contents/a1.jpg',
      dir + '../a1.jpg',
      dir + 'a1_m.jpg',
      dir + 'custom.png'
    ]) {
      expect(isUsbArtworkTarget(file)).toBe(false)
    }
  })

  it('预览不写盘，只创建勾选项的两种尺寸，复扫通过且音频和库文件不变', async () => {
    const { file, scan, state, groups, repair, database, preview, apply, id } = await disk()
    expect(groups.length).toBe(2)
    const unlinked = state.report.items.find((i) => i.path === dir + 'a3.jpg')!
    expect(repair.canPreview(unlinked.id)).toBe(false)
    expect(() => selectedCleanupItems(state, [id])).toThrow()
    const plan = await preview()
    expect(plan.source).toBe('embedded')
    expect(plan.dataUrl).toMatch(/^data:image\/jpeg;base64,/)
    expect(plan.paths).toEqual([companion, base])
    await expect(fs.stat(file(dir))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(apply('forged')).rejects.toThrow()
    await expect(repair.apply([], signal, guard, progress)).rejects.toThrow()
    const entry = { id, token: plan.token }
    await expect(repair.apply([entry, entry], signal, guard, progress)).rejects.toThrow()
    expect(await apply(plan.token)).toEqual({ groups: 1, files: 2 })
    await expect(apply(plan.token)).rejects.toThrow()
    for (const [name, size] of [
      [base, 80],
      [companion, 240]
    ] as const) {
      const img = await fs.readFile(file(name))
      const start = img.indexOf(Buffer.from([255, 192]))
      expect(start).toBeGreaterThan(0)
      expect(img.readUInt16BE(start + 5)).toBe(size)
      expect(img.readUInt16BE(start + 7)).toBe(size)
    }
    expect(await fs.readFile(file(db))).toEqual(database)
    expect(await fs.readFile(file('Contents/1.mp3'))).toEqual(tagged(red))
    const after = await scan()
    expect(after.report.complete).toBe(true)
    expect(
      after.report.items.filter((i) => i.issue === 'missingArtwork').map((i) => i.path)
    ).toEqual([dir + 'a2.jpg', dir + 'a3.jpg'])
    expect(
      after.report.items.some((i) => i.kind === 'artwork' || i.issue === 'invalidArtwork')
    ).toBe(false)
  })

  it('保留已有附图，没有内嵌图时可选本地文件，拒绝提交后被替换的来源', async () => {
    const { file, write, repair, groups, id, preview, apply } = await disk(false, true)
    const other = groups.find((g) => g.id !== id)!
    expect(await repair.preview(other.id, signal)).toEqual({ status: 'missing' })
    const picked = file('picked.jpg')
    await write('picked.jpg', blue)
    const manual = await repair.preview(other.id, signal, picked)
    expect(manual).toMatchObject({ status: 'ready', source: 'file' })
    if (manual.status !== 'ready') throw new Error(manual.status)
    await write('picked.jpg', red)
    await expect(
      repair.apply([{ id: other.id, token: manual.token }], signal, guard, progress)
    ).rejects.toThrow()
    const plan = await preview()
    expect(plan.paths).toEqual([base])
    expect(await apply(plan.token)).toEqual({ groups: 1, files: 1 })
    expect(await fs.readFile(file(companion))).toEqual(blue)
  })

  it('共享封面有冲突时不自动选图，用户指定图片后可写入', async () => {
    const { file, write, repair, id, preview, apply } = await disk(true)
    expect(await repair.preview(id, signal)).toEqual({ status: 'conflict' })
    await write('picked.jpg', red)
    const plan = await preview(file('picked.jpg'))
    expect(plan.source).toBe('file')
    expect(await apply(plan.token)).toEqual({ groups: 1, files: 2 })
  })

  it('预览后有人补了封面，保留其图片并停止整次操作', async () => {
    const { file, write, preview, apply } = await disk()
    const plan = await preview()
    await write(base, blue)
    await expect(apply(plan.token)).rejects.toThrow()
    expect(await fs.readFile(file(base))).toEqual(blue)
    await expect(fs.stat(file(companion))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('第一张写入后出现同名文件，不覆盖外部文件并撤回本次新增的附图', async () => {
    const { file, preview, repair, id, write } = await disk()
    const { token } = await preview()
    let first = false
    const race = async () => {
      if (first) {
        first = false
        await write(base, blue)
      }
    }
    await expect(
      repair.apply([{ id, token }], signal, race, (p) => {
        if (p.phase === 'repair' && p.checked === 1) first = true
      })
    ).rejects.toThrow()
    expect(await fs.readFile(file(base))).toEqual(blue)
    await expect(fs.stat(file(companion))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
