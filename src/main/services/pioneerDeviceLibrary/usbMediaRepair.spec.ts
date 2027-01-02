// pnpm exec vitest run src/main/services/pioneerDeviceLibrary/usbMediaRepair.spec.ts
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UsbWaveforms } from 'rust_package'
import { inspectCleanup, selectedCleanupItems } from './usbCleanup'
import { configureUsbRecovery, usbRecovery } from './usbLocalRecovery'
import { UsbMediaRepair } from './usbMediaRepair'
import { measuredFingerprint, recordedFingerprint, repairWaveInput } from './usbMediaRepairWave'
import { composeUsbImportFamily } from './importAssets/container'
import { pdbEntry, pdbFixture, pdbPlaylist, pdbString, pdbTrack } from './usbPdbFixtures'
import { journalFolder } from './usbWriteFiles'

const { measure } = vi.hoisted(() => ({ measure: vi.fn<(p: string) => Promise<string | null>>() }))
vi.mock('./importAssets', () => ({ measureUsbRepairAudio: measure }))
vi.mock('electron', () => ({ app: { isPackaged: false } }))

const uuid = '6da4a1df-4cb3-4747-8c35-fb20aa966541'
const directory = 'Contents/Artist/Album/'
const target = directory + ' 现场 Music.mp3'
const source = directory + '现场 Music.mp3'
const audio = Buffer.from('test audio with identical verified body')
const db = 'PIONEER/rekordbox/export.pdb'
const dat = 'PIONEER/USBANLZ/1/ANLZ0000.'
const signal = new AbortController().signal
const progress = () => {}
const guard = async () => {}
const waves: UsbWaveforms = {
  pwav: Buffer.alloc(400),
  pwv2: Buffer.alloc(100),
  pwv3: Buffer.from([3, 4, 5, 6]),
  pwv4: Buffer.alloc(7200),
  pwv5: Buffer.alloc(8),
  pwv6: Buffer.alloc(3600),
  pwv7: Buffer.alloc(12),
  pwvc: Buffer.alloc(6)
}
function bundle(relative: string) {
  const { dat, ext, twoEx } = composeUsbImportFamily({
    audioPath: '/' + relative,
    waves,
    beats: [
      { timeMicros: 0, position: 1, bpm: 120 },
      { timeMicros: 500000, position: 2, bpm: 120 }
    ],
    memoryCues: [],
    hotCues: []
  })
  return { DAT: dat, EXT: ext, '2EX': twoEx }
}

function track(id: number, relative: string, filename = path.posix.basename(relative)) {
  const row = pdbTrack(id, '/' + relative)
  row.writeUInt32LE(audio.length, 16)
  row.writeUInt16LE(row.length, 94 + 19 * 2)
  const name = pdbString(filename)
  return Buffer.concat([row, name, Buffer.alloc((4 - (name.length % 4)) % 4)])
}
function catalog(...rows: Buffer[]) {
  return pdbFixture([
    { type: 0, rows },
    { type: 7, rows: [pdbPlaylist(1, 'Fixture')] },
    { type: 8, rows: rows.map((_, i) => pdbEntry(1, i + 1, i + 1)) }
  ])
}

let folder: string, root: string
const file = (relative: string) => path.join(root, relative)
async function write(relative: string, bytes: Buffer | string) {
  await fs.mkdir(path.dirname(file(relative)), { recursive: true })
  await fs.writeFile(file(relative), bytes)
}
const scan = () => inspectCleanup(root, uuid, signal, progress)
async function prepare() {
  const state = await scan()
  expect(state.report.complete, JSON.stringify(state.report.items)).toBe(true)
  const repair = new UsbMediaRepair(state)
  const preview = await repair.preview(signal, progress)
  return { state, preview, apply: () => repair.apply(preview.token, signal, guard, progress) }
}
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-repair-case-'))
  root = path.join(folder, 'drive')
  configureUsbRecovery(path.join(folder, 'local'))
  measure.mockReset().mockResolvedValue(measuredFingerprint(waves))
  await write('.frkb-usb-id.json', JSON.stringify({ version: 1, uuid }))
  await write(db, catalog(track(1, target)))
  await write(source, audio)
  for (const [ext, bytes] of Object.entries(bundle(target))) await write(dat + ext, bytes)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(folder, { recursive: true, force: true })
})

describe('音频路径修复', () => {
  it.each([source, directory + 'unrelated-name.mp3'])(
    '仅按八段波形和原始路径恢复 %s，保留音频和库，重复核对无操作',
    async (candidate) => {
      if (source !== candidate) await fs.rename(file(source), file(candidate))
      const before = await fs.readFile(file(db))
      const { state, preview, apply } = await prepare()
      expect(preview.renames).toEqual([{ from: candidate, to: target }])
      const protectedItem = state.report.items.find((i) => i.path === candidate)!
      expect(protectedItem.issue).toBe('protected')
      expect(() => selectedCleanupItems(state, [protectedItem.id])).toThrow()
      expect(await fs.readFile(file(candidate))).toEqual(audio)
      await expect(fs.stat(file(target))).rejects.toMatchObject({ code: 'ENOENT' })
      expect(await apply()).toEqual({ renamed: 1, created: 0 })
      expect(await fs.readFile(file(target))).toEqual(audio)
      expect(await fs.readFile(file(db))).toEqual(before)
      await expect(fs.stat(file(candidate))).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(apply()).rejects.toThrow()
      expect((await prepare()).preview).toEqual({
        token: '',
        renames: [],
        artwork: [],
        skipped: []
      })
      expect(await usbRecovery()?.hasPending(root)).toBe(false)
      await expect(fs.stat(journalFolder(root))).rejects.toMatchObject({ code: 'ENOENT' })
    }
  )
  it('八个波形区段中任一个字节改变都不能匹配，静音也不匹配', () => {
    const family = bundle(target)
    const original = recordedFingerprint(target, family)?.fingerprint
    expect(original).toBeTruthy()
    expect(original).toBe(measuredFingerprint(waves))
    for (const name of Object.keys(waves) as (keyof UsbWaveforms)[]) {
      const altered = Buffer.from(waves[name])
      altered[0] ^= 1
      expect(measuredFingerprint({ ...waves, [name]: altered })).not.toBe(original)
    }
    expect(measuredFingerprint({ ...waves, pwv3: Buffer.alloc(4) })).toBeNull()
    expect(recordedFingerprint(source, family)).toBeNull()
  })
  it('历史 FLAC 只允许声明的一个定长静音块，不能改变原文件或用补零伪造非静音波形', async () => {
    const flac = file('a.flac')
    const header = Buffer.alloc(42)
    header.write('fLaC')
    header[7] = 34
    header.writeUInt16BE(1024, 8)
    header.writeUInt16BE(1024, 10)
    header.writeUIntBE(44100 * 16 + 2, 18, 3)
    header.writeUIntBE(15 * 2 ** 36 + 588, 21, 5)
    await fs.writeFile(flac, header)
    const samples = new Int16Array(588 * 2).fill(14)
    const input = (points: number) =>
      repairWaveInput({ kind: 'check-waves', source: flac, points }, samples, 44100)
    expect((await input(2)).samples).toBe(samples)
    expect((await input(5)).samples).toBe(samples)
    expect((await input(7)).samples).toBe(samples)
    const padded = await input(6)
    expect(padded.songPoints).toBe(2)
    expect(padded.samples.subarray(0, samples.length)).toEqual(samples)
    expect(padded.samples.subarray(samples.length)).toEqual(new Int16Array(2048))
    expect(
      measuredFingerprint({ ...waves, pwv3: Buffer.from([0, 0, 5, 6]) }, padded.songPoints)
    ).toBeNull()
    expect(await fs.readFile(flac)).toEqual(header)
    for (const offset of [0, 4, 7, 9, 11, 18, 25]) {
      const bad = Buffer.from(header)
      bad[offset] ^= 1
      await fs.writeFile(flac, bad)
      expect((await input(6)).samples).toBe(samples)
    }
  })
  it.each([
    'size',
    'name',
    'missing',
    'owner',
    'ambiguous',
    'two-targets',
    'referenced',
    'wave',
    'error',
    'unindexed'
  ])('证据不充分时保留源文件，拒绝改名 (%s)', async (problem) => {
    if (problem === 'size') await write(source, Buffer.concat([audio, Buffer.alloc(1)]))
    if (problem === 'name') await write(db, catalog(track(1, target, 'Other.mp3')))
    if (problem === 'missing') await fs.unlink(file(dat + '2EX'))
    if (problem === 'owner') await write(dat + 'EXT', bundle(source).EXT)
    if (problem === 'ambiguous') await write(directory + 'Copy.mp3', audio)
    if (problem === 'two-targets')
      await write(db, catalog(track(1, target), track(2, directory + 'Another.mp3')))
    if (problem === 'referenced') await write(db, catalog(track(1, target), track(2, source)))
    if (problem === 'wave') measure.mockResolvedValue('different')
    if (problem === 'error') measure.mockRejectedValue(new Error('decode'))
    if (problem === 'unindexed')
      await write('PIONEER/USBANLZ/Other/ANLZ1234.DAT', bundle(source).DAT)
    const { state, preview, apply } = await prepare()
    expect(preview.token).toBe('')
    expect(preview.renames).toHaveLength(0)
    expect(preview.skipped.length).toBeGreaterThan(0)
    expect(state.report.items.filter((i) => i.kind === 'orphan')).toHaveLength(0)
    if (!['wave', 'error'].includes(problem)) expect(measure).not.toHaveBeenCalled()
    await expect(apply()).rejects.toThrow()
    expect(await fs.readFile(file(source))).toBeTruthy()
    await expect(fs.stat(file(target))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it.each(['occupied', 'modified', 'extra', 'analysis', 'database', 'swapped', 'decoder'])(
    '确认后变化则拒绝旧清单并保留现场 (%s)',
    async (problem) => {
      const { preview, apply } = await prepare()
      expect(preview.token).not.toBe('')
      if (problem === 'occupied') await write(target, 'other')
      if (problem === 'modified') await write(source, Buffer.alloc(audio.length, 1))
      if (problem === 'extra') await write(directory + 'duplicate.mp3', audio)
      if (problem === 'analysis') await write(dat + 'DAT', bundle(source).DAT)
      if (problem === 'database') await write(db, catalog(track(1, source)))
      if (problem === 'swapped')
        await write(
          '.frkb-usb-id.json',
          JSON.stringify({ uuid: 'bf12638d-e407-486c-8c22-75968efb8486' })
        )
      if (problem === 'decoder') measure.mockResolvedValue('changed')
      await expect(apply()).rejects.toThrow()
      expect(await fs.readFile(file(source))).toEqual(
        problem === 'modified' ? Buffer.alloc(audio.length, 1) : audio
      )
      if (problem === 'occupied') expect(await fs.readFile(file(target), 'utf8')).toBe('other')
      else await expect(fs.stat(file(target))).rejects.toMatchObject({ code: 'ENOENT' })
    }
  )
  it('可用空间仅够同时暂存两份时不开始音频发布，也不依赖将来删除的字节', async () => {
    const { apply } = await prepare()
    const available = await fs.statfs(root)
    vi.spyOn(fs, 'statfs').mockResolvedValue({ ...available, bsize: 4096, bavail: 259 })
    const commit = vi.spyOn(usbRecovery()!, 'commit')
    await expect(apply()).rejects.toThrow('可用空间不足')
    expect(commit).not.toHaveBeenCalled()
    expect(await fs.readFile(file(source))).toEqual(audio)
    await expect(fs.stat(file(target))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('未能移除旧名时按事务反向恢复文件并验证无悬挂记录', async () => {
    const { apply } = await prepare()
    const unlink = fs.unlink.bind(fs)
    vi.spyOn(fs, 'unlink').mockImplementation(async (p) => {
      if (p === file(source)) throw new Error('busy audio')
      await unlink(p)
    })
    await expect(apply()).rejects.toThrow('busy audio')
    expect(await fs.readFile(file(source))).toEqual(audio)
    await expect(fs.stat(file(target))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await usbRecovery()?.hasPending(root)).toBe(false)
  })
  it.each(['continue', 'restore'] as const)(
    '中断后重启并选择 %s，保留唯一正确副本和原撤销记录',
    async (action) => {
      const store = usbRecovery()!
      const local = store.cleanupDirectory(uuid)
      await fs.mkdir(local, { recursive: true })
      const prior = JSON.stringify({
        id: '6da4a1df-4cb3-4747-8c35-fb20aa966549',
        undoable: true,
        outcome: 'saved',
        completed: 1
      })
      await fs.writeFile(path.join(local, 'receipt.json'), prior)
      const { apply } = await prepare()
      const unlink = fs.unlink.bind(fs)
      const blocked = vi.spyOn(fs, 'unlink').mockImplementation(async (p) => {
        if (p === file(source) || p === file(target)) throw new Error('device unavailable')
        await unlink(p)
      })
      await expect(apply()).rejects.toThrow('保存结果待核对')
      blocked.mockRestore()
      expect(await fs.readFile(file(source))).toEqual(audio)
      expect(await fs.readFile(file(target))).toEqual(audio)
      configureUsbRecovery(path.join(folder, 'local'))
      const restarted = usbRecovery()!
      const status = await restarted.status(root)
      expect(status?.state).toBe('interrupted')
      expect(status?.actions).toEqual(['continue', 'restore'])
      await expect(restarted.resolve(root, action, 'stale')).rejects.toThrow()
      await restarted.resolve(root, action, status!.revision)
      const ok = action === 'continue' ? target : source
      expect(await fs.readFile(file(ok))).toEqual(audio)
      await expect(fs.stat(file(ok === target ? source : target))).rejects.toMatchObject({
        code: 'ENOENT'
      })
      expect(await restarted.hasPending(root)).toBe(false)
      expect(await fs.readFile(path.join(local, 'receipt.json'), 'utf8')).toBe(prior)
      expect(await fs.readdir(local)).toEqual(['receipt.json'])
      await expect(fs.stat(journalFolder(root))).rejects.toMatchObject({ code: 'ENOENT' })
    }
  )
  it('发布中旧名被外部移走时保留唯一正确的音频，清理中断记录后才允许继续写入', async () => {
    const { apply } = await prepare()
    const copy = fs.copyFile.bind(fs)
    const during = vi.spyOn(fs, 'copyFile').mockImplementation(async (from, to, flags) => {
      await copy(from, to, flags)
      if (to === file(target)) await fs.unlink(file(source))
    })
    await expect(apply()).rejects.toThrow('保存结果待核对')
    during.mockRestore()
    expect(await fs.readFile(file(target))).toEqual(audio)
    const store = usbRecovery()!
    const status = await store.status(root)
    expect(status?.actions).toEqual(['continue'])
    await expect(store.guard(root)).rejects.toThrow()
    await store.resolve(root, 'continue', status!.revision)
    expect(await store.guard(root)).toBe(uuid)
    expect(await fs.readFile(file(target))).toEqual(audio)
    await expect(fs.stat(journalFolder(root))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('发布前被取消时保持音频和数据库原状', async () => {
    const repair = new UsbMediaRepair(await scan())
    const { token } = await repair.preview(signal, progress)
    const stop = new AbortController()
    const call = () => {
      stop.signal.throwIfAborted()
      return Promise.resolve()
    }
    await expect(
      repair.apply(token, stop.signal, call, (event) => {
        if (event.phase === 'restoreMedia') stop.abort(new Error('interrupted'))
      })
    ).rejects.toThrow('interrupted')
    expect(await fs.readFile(file(source))).toEqual(audio)
    expect(await usbRecovery()?.hasPending(root)).toBe(false)
    await expect(fs.stat(file(target))).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('字面替换字符必须与实际目录项、文件名字段及分析路径一致，并且不允许删除', async () => {
    const literal = directory + 'Test\ufffdMusic.mp3'
    await write(db, catalog(track(1, literal)))
    for (const [ext, bytes] of Object.entries(bundle(literal))) await write(dat + ext, bytes)
    expect((await scan()).report.complete).toBe(false)
    await fs.rename(file(source), file(literal))
    const { state, preview } = await prepare()
    expect(preview.token).toBe('')
    expect(
      state.report.items.filter((i) => i.path === literal || i.issue === 'invalidAnalysis')
    ).toEqual([])
    await write(db, catalog(track(1, literal, 'TestMusic.mp3')))
    expect((await scan()).report.complete).toBe(false)
  })
  it('多条路径共用同一份音频时扫描不完整，操作禁用', async () => {
    await fs.link(file(source), file(directory + 'link.mp3'))
    const state = await scan()
    expect(state.report.complete).toBe(false)
    await expect(new UsbMediaRepair(state).preview(signal, progress)).rejects.toThrow()
  })
  it('令牌不可伪造、重复使用或过期使用', async () => {
    const state = await scan()
    const repair = new UsbMediaRepair(state)
    const { token } = await repair.preview(signal, progress)
    await expect(repair.apply('wrong', signal, guard, progress)).rejects.toThrow()
    await expect(repair.apply(token, signal, guard, progress)).rejects.toThrow()
    const fresh = await repair.preview(signal, progress)
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 610000)
    await expect(repair.apply(fresh.token, signal, guard, progress)).rejects.toThrow()
    expect(await fs.readFile(file(source))).toEqual(audio)
  })
})
