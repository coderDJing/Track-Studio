import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { UsbImportInput, UsbImportPreview } from '../../../shared/usbImport'
import { canInitializePioneerLibrary, readUsbImportVolume } from './deviceDetection'
import { ensurePioneerUsbIdentity } from './usbIdentity'
import { usbRecovery } from './usbLocalRecovery'
import { waitForPioneerUsbEdits } from './usbSongEditing'
import {
  assertUsbRoot,
  cleanupUsbStage,
  readUsbRootIdentity,
  withPioneerUsbExclusive,
  withPioneerUsbRead
} from './usbWrite'
import {
  assertUsbFileContainment,
  commitUsbFiles,
  journalFolder,
  optionalUsbFileHash,
  recoverUsbWrite
} from './usbWriteFiles'
import { planUsbImport, validateImport } from './usbImportPlan'
import { readDesktopUsbSources } from '../rekordboxDesktopLibrary/usbSources'

type Ticket = {
  owner: number
  expires: number
  input: UsbImportInput
  deviceIdentity: string
  revision: string
}
const tickets = new Map<string, Ticket>()
const session = randomUUID()
const mismatch = 'U 盘已更换或预览已过期，请重新预览'
async function staged<T>(task: (folder: string) => Promise<T>) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-usb-write-'))
  try {
    return await task(folder)
  } finally {
    await cleanupUsbStage(folder)
  }
}

export async function previewUsbImport(
  input: UsbImportInput,
  owner: number
): Promise<UsbImportPreview> {
  validateImport(input)
  const { root, deviceIdentity } = await readUsbRootIdentity(input.rootPath)
  const request = structuredClone({ ...input, rootPath: root })
  await waitForPioneerUsbEdits(root)
  const { preview, revision } = await withPioneerUsbRead(root, () =>
    staged(async (stage) =>
      planUsbImport(
        request,
        stage,
        await readUsbImportVolume(root),
        undefined,
        undefined,
        readDesktopUsbSources
      )
    )
  )
  if (preview.state === 'empty' && !(await canInitializePioneerLibrary(root)))
    throw new Error(mismatch)
  if ((await readUsbRootIdentity(root)).deviceIdentity !== deviceIdentity) throw new Error(mismatch)
  for (const [id, ticket] of tickets)
    if (ticket.expires <= Date.now() || ticket.owner === owner) tickets.delete(id)
  if (tickets.size >= 32) throw new Error('待确认的导歌操作过多')
  const token = randomUUID()
  tickets.set(token, {
    owner,
    input: request,
    revision,
    deviceIdentity,
    expires: Date.now() + 600000
  })
  setTimeout(() => tickets.delete(token), 600000).unref()
  return {
    ...preview,
    token,
    deviceIdentity: createHash('sha256')
      .update(session + deviceIdentity)
      .digest('hex')
  }
}

async function checkSpace(root: string, plan: Awaited<ReturnType<typeof planUsbImport>>) {
  const { bsize, bavail } = await fs.statfs(root)
  let blocks = 2
  for (const item of plan.replacements) {
    blocks += Math.ceil((await fs.stat(item.staged)).size / bsize) + 1
    if (plan.expected.get(item.target))
      blocks += Math.ceil((await fs.stat(item.target)).size / bsize)
  }
  for (const file of plan.deletions) blocks += Math.ceil((await fs.stat(file)).size / bsize)
  if (blocks > bavail) throw new Error('U 盘空间不足以同时保存导入文件与恢复备份')
}

export async function applyUsbImport(token: string, owner: number) {
  const ticket = tickets.get(token)
  if (!ticket || ticket.owner !== owner) throw new Error(mismatch)
  tickets.delete(token)
  if (ticket.expires <= Date.now()) throw new Error(mismatch)
  const root = ticket.input.rootPath
  const checkDrive = async () => {
    if ((await assertUsbRoot(root, false)).deviceIdentity !== ticket.deviceIdentity)
      throw new Error(mismatch)
    if (await usbRecovery()?.hasPending(root)) throw new Error('请先恢复上一次 U 盘写入')
  }
  await waitForPioneerUsbEdits(root)
  await checkDrive()
  return withPioneerUsbExclusive(root, () =>
    staged(async (stage) => {
      const journal = journalFolder(root)
      await assertUsbFileContainment(root, journal)
      // A committed transaction may still have its backups after a cleanup failure.
      // Recovery verifies the saved hashes before removing them. A new revision
      // check below also prevents applying a preview based on a partial rollback.
      await recoverUsbWrite(root)
      const plan = await planUsbImport(
        ticket.input,
        stage,
        await readUsbImportVolume(root),
        ticket.revision,
        undefined,
        readDesktopUsbSources
      )
      const { expected, replacements, deletions, libraries } = plan
      if (!replacements.length && !deletions.length) return { root, libraries }
      await checkSpace(root, plan)
      await checkDrive()
      if (plan.preview.state === 'empty' && !(await canInitializePioneerLibrary(root)))
        throw new Error(mismatch)
      const marker = path.join(root, '.frkb-usb-id.json')
      await assertUsbFileContainment(root, marker)
      if ((await optionalUsbFileHash(marker)) !== expected.get(marker)) throw new Error(mismatch)
      if (!expected.get(marker)) {
        const identity = await ensurePioneerUsbIdentity(root)
        if (!identity.persisted || !identity.created)
          throw new Error('未能建立 U 盘身份，请重新预览')
        expected.set(marker, await optionalUsbFileHash(marker))
      }
      await assertUsbFileContainment(root, journal)
      await fs.mkdir(path.dirname(journal), { recursive: true })
      await checkDrive()
      const recovery = usbRecovery()
      if (recovery) await recovery.commit({ root, expected, replacements, deletions })
      else await commitUsbFiles(root, replacements, deletions, expected)
      return { root, libraries }
    })
  )
}
