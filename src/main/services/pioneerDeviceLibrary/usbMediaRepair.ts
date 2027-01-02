import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type {
  UsbCleanupProgress,
  UsbMediaRepairApplied,
  UsbMediaRepairPreview,
  UsbMediaRepairSkip
} from '../../../shared/pioneerUsbCleanup'
import { measureUsbRepairAudio } from './importAssets'
import {
  checkScanFile,
  inspectCleanup,
  verifyCleanupCatalogs,
  type CleanupState
} from './usbCleanup'
import { cleanupKey } from './usbCleanupInventory'
import { readEmbeddedArtwork } from './usbCleanupArtworkImage'
import { readPioneerUsbUuid } from './usbIdentity'
import { usbRecovery } from './usbLocalRecovery'
import { resolveRepairCovers } from './usbMediaRepairCovers'
import type { AudioRepair } from './usbMediaRepairIndex'
import { recordedFingerprint } from './usbMediaRepairWave'
import {
  assertUsbFileContainment,
  journalFolder,
  resolveUsbFile,
  usbFileHash,
  type UsbReplacement
} from './usbWriteFiles'

type Progress = (update: Omit<UsbCleanupProgress, 'runId'>) => void
type Preview = Omit<UsbMediaRepairPreview, 'token'>
type Plan = {
  preview: Preview
  expected: Map<string, string | null>
  replacements: UsbReplacement[]
  deletions: string[]
  outputs: [string, string][]
  copyBytes: number
}
const changed = '文件、曲库或设备已变化，请重新扫描再修复'
const notReady = '请先完成扫描并核对自动修复清单'
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const fingerprint = (plan: Plan) =>
  hash(JSON.stringify([plan.preview, [...plan.expected], plan.outputs]))

async function checkDevice(state: CleanupState) {
  if (!state.report.complete || !state.uuid) throw new Error(notReady)
  const identity = resolveUsbFile(state.root, '.frkb-usb-id.json')
  await assertUsbFileContainment(state.root, identity)
  const stat = await fs.lstat(identity)
  if (!stat.isFile() || stat.nlink !== 1 || (await readPioneerUsbUuid(state.root)) !== state.uuid)
    throw new Error(changed)
  const journal = journalFolder(state.root)
  await assertUsbFileContainment(state.root, journal)
  if (
    await fs.lstat(journal).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
  )
    throw new Error('此盘有未完成的写入，请先处理再修复')
  await usbRecovery()?.guard(state.root)
  return identity
}

async function planMedia(
  state: CleanupState,
  signal: AbortSignal,
  update: Progress,
  stage?: string
): Promise<Plan> {
  signal.throwIfAborted()
  const identity = await checkDevice(state)
  const { root, media } = state
  const expected = await verifyCleanupCatalogs(state)
  expected.set(identity, await usbFileHash(identity))
  const preview: Preview = { renames: [], artwork: [], skipped: [] }
  const plan: Plan = {
    preview,
    expected,
    replacements: [],
    deletions: [],
    outputs: [],
    copyBytes: 0
  }
  const sources = new Map<string, string>()
  const total = media.audio.length + media.artwork.length
  let checked = 0
  const step = () => {
    signal.throwIfAborted()
    update({ phase: 'identify', checked, total })
  }
  step()
  const remember = (file: string, digest: string) => {
    if (expected.has(file) && expected.get(file) !== digest) throw new Error(changed)
    expected.set(file, digest)
  }
  async function read(relative: string, limit: number) {
    signal.throwIfAborted()
    const stat = await checkScanFile(state, relative)
    if (!stat?.isFile() || stat.size > limit) return null
    const file = resolveUsbFile(root, relative)
    const data = await fs.readFile(file, { signal })
    await checkScanFile(state, relative)
    remember(file, hash(data))
    return data
  }
  async function loadCover(owner: string) {
    signal.throwIfAborted()
    const relative = sources.get(cleanupKey(owner)) ?? owner
    if (!(await checkScanFile(state, relative))?.isFile()) return null
    const file = resolveUsbFile(root, relative)
    const data = await readEmbeddedArtwork(file)
    if (data) remember(file, await usbFileHash(file))
    await checkScanFile(state, relative)
    return data
  }
  async function add(relative: string, digest: string, content: Buffer | string) {
    signal.throwIfAborted()
    const target = resolveUsbFile(root, relative)
    if (expected.has(target) || (await checkScanFile(state, relative))) throw new Error(changed)
    expected.set(target, null)
    plan.outputs.push([relative, digest])
    if (!stage) return
    const staged = path.join(stage, String(plan.outputs.length))
    if (typeof content === 'string') await fs.copyFile(content, staged, fs.constants.COPYFILE_EXCL)
    else await fs.writeFile(staged, content, { flag: 'wx' })
    if ((await usbFileHash(staged)) !== digest) throw new Error(changed)
    plan.replacements.push({ target, staged, mediaRepair: true })
  }
  async function identify(item: AudioRepair): Promise<UsbMediaRepairSkip | undefined> {
    if (item.reason) return item.reason
    const { source, target } = item
    if (!source) return 'noCandidate'
    const stat = await checkScanFile(state, source)
    if (!stat?.isFile() || stat.nlink !== 1n) throw new Error(changed)
    let signature: NonNullable<ReturnType<typeof recordedFingerprint>> | undefined
    for (const dat of item.analyses) {
      const stem = dat.slice(0, -4)
      const DAT = await read(dat, 16 * 1024 * 1024)
      const EXT = await read(stem + '.EXT', 16 * 1024 * 1024)
      const two = await read(stem + '.2EX', 16 * 1024 * 1024)
      if (!DAT || !EXT || !two) return 'analysis'
      try {
        const recorded = recordedFingerprint(target, { DAT, EXT, '2EX': two })
        if (!recorded || (signature && signature.fingerprint !== recorded.fingerprint))
          return 'analysis'
        signature = recorded
      } catch {
        return 'analysis'
      }
    }
    if (!signature) return 'analysis'
    const file = resolveUsbFile(root, source)
    const digest = await usbFileHash(file)
    const measured = await measureUsbRepairAudio(file, signature.points).catch(() => null)
    signal.throwIfAborted()
    await checkScanFile(state, source)
    if (!measured) return 'decode'
    if (measured !== signature.fingerprint) return 'waveform'
    remember(file, digest)
    await add(target, digest, file)
    // The original backup, staged image and exclusive destination can all
    // exist simultaneously. Never count future deletions as free space.
    plan.copyBytes += 3 * Number(stat.size)
    plan.deletions.push(file)
    preview.renames.push({ from: source, to: target })
    sources.set(cleanupKey(target), source)
  }

  for (const item of media.audio) {
    const reason = await identify(item)
    if (reason) preview.skipped.push({ path: item.target, reason })
    checked++
    step()
  }
  for (const group of media.artwork) {
    const images = await resolveRepairCovers(group, (p) => read(p, 16 * 1024 * 1024), loadCover)
    if (typeof images === 'string') {
      for (const file of group.missing) preview.skipped.push({ path: file, reason: images })
    } else {
      for (const { bytes, ...item } of images) {
        await add(item.path, hash(bytes), bytes)
        plan.copyBytes += 2 * bytes.length
        preview.artwork.push(item)
      }
    }
    checked++
    step()
  }
  return plan
}

/** One main-process scan, one short-lived confirmation. The renderer can
 * present names but cannot supply a source, destination or replacement. */
export class UsbMediaRepair {
  private confirmed?: { token: string; fingerprint: string; expires: number }

  constructor(private readonly state: CleanupState) {}

  async preview(signal: AbortSignal, update: Progress): Promise<UsbMediaRepairPreview> {
    this.confirmed = undefined
    const plan = await planMedia(this.state, signal, update)
    const token = plan.outputs.length ? randomUUID() : ''
    if (token) {
      this.confirmed = { token, fingerprint: fingerprint(plan), expires: Date.now() + 10 * 60_000 }
    }
    return { token, ...plan.preview }
  }

  async apply(
    token: string,
    signal: AbortSignal,
    guard: () => Promise<void>,
    update: Progress
  ): Promise<UsbMediaRepairApplied> {
    const saved = this.confirmed
    this.confirmed = undefined
    if (!saved || saved.token !== token || saved.expires < Date.now()) throw new Error(notReady)
    const store = usbRecovery()
    if (!store) throw new Error('未初始化设备恢复目录')
    await guard()
    const { root, uuid } = this.state
    const fresh = await inspectCleanup(root, uuid, signal, (p) =>
      update({ phase: 'verify', checked: p.checked, total: p.total })
    )
    if (!fresh.report.complete || fresh.revision !== this.state.revision) throw new Error(changed)
    await guard()
    const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-usb-repair-'))
    try {
      const plan = await planMedia(fresh, signal, update, stage)
      if (!plan.replacements.length || fingerprint(plan) !== saved.fingerprint)
        throw new Error(changed)
      const volume = await fs.statfs(root)
      const copies = plan.replacements.length * 2 + plan.deletions.length
      const needed = plan.copyBytes + copies * volume.bsize + 1024 * 1024
      if (volume.bavail * volume.bsize < needed) throw new Error('U 盘可用空间不足，无法安全修复')
      const { expected, replacements, deletions } = plan
      await guard()
      signal.throwIfAborted()
      update({ phase: 'restoreMedia', checked: 0 })
      await store.commit({ root, expected, replacements, deletions, beforePublish: guard })
      return { renamed: plan.preview.renames.length, created: plan.preview.artwork.length }
    } finally {
      await fs.rm(stage, { force: true, recursive: true })
    }
  }
}
