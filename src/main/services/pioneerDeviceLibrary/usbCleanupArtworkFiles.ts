import fs from 'node:fs/promises'
import path from 'node:path'
import { isUsbArtworkTarget } from '../../../shared/pioneerUsbCleanup'
import { verifyCleanupCatalogs, type CleanupState } from './usbCleanup'
import { catalogStamp } from './usbCleanupInventory'
import { cleanupFileProof } from './usbCleanupScan'
import { assertUsbFileContainment, resolveUsbFile } from './usbWriteFiles'

export type ArtworkFile = { relative: string; bytes: Buffer }
type Created = { file: string; bytes: Buffer; proof?: string }
type CreatedDirectory = { dir: string; inode: bigint }
const changed = '设备或封面文件在修复期间发生变化，请重新扫描'

async function ensureDirectory(
  root: string,
  dir: string,
  device: bigint,
  created: CreatedDirectory[]
) {
  let parent = root
  for (const component of path.relative(root, dir).split(path.sep)) {
    parent = path.join(parent, component)
    await assertUsbFileContainment(root, parent)
    const stat = await fs
      .lstat(parent, { bigint: true })
      .catch(async (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        await fs.mkdir(parent)
        const made = await fs.lstat(parent, { bigint: true })
        created.push({ dir: parent, inode: made.ino })
        return made
      })
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.dev !== device)
      throw new Error(changed)
  }
}

async function verifyCreated(root: string, entry: Created, partial = false) {
  await assertUsbFileContainment(root, entry.file)
  const stat = await fs.lstat(entry.file, { bigint: true })
  if (entry.proof !== cleanupFileProof(stat) || !stat.isFile() || stat.nlink > 1n)
    throw new Error(changed)
  const expected = partial ? entry.bytes.subarray(0, Number(stat.size)) : entry.bytes
  if (stat.size !== BigInt(expected.length) || !(await fs.readFile(entry.file)).equals(expected))
    throw new Error(changed)
}

/** Artwork creation is exclusive, including on FAT32. The database replacement
 * transaction uses overwrite-by-rename, which is inappropriate for these files. */
export async function createArtworkFiles(
  state: CleanupState,
  files: ArtworkFile[],
  guard: () => Promise<void>,
  report: (checked: number) => void
) {
  const { root } = state
  const created: Created[] = []
  const directories: CreatedDirectory[] = []
  const checkedDirs = new Set<string>()
  const checkCatalogStamps = async () => {
    for (const [file, stamp] of state.stamps)
      if ((await catalogStamp(file)) !== stamp) throw new Error(changed)
  }
  await guard()
  await verifyCleanupCatalogs(state)
  const device = (await fs.lstat(root, { bigint: true })).dev
  report(0)
  try {
    for (const { relative, bytes } of files) {
      if (!isUsbArtworkTarget(relative.replace(/_m\.jpg$/i, '.jpg')) || !bytes.length)
        throw new Error('封面路径或内容无效')
      await guard()
      if (created.length % 16 === 0) await checkCatalogStamps()
      const file = resolveUsbFile(root, relative)
      const dir = path.dirname(file)
      if (!checkedDirs.has(dir)) {
        await ensureDirectory(root, dir, device, directories)
        checkedDirs.add(dir)
      }
      await assertUsbFileContainment(root, file)
      const handle = await fs.open(file, 'wx')
      const entry: Created = { file, bytes }
      created.push(entry)
      try {
        await handle.writeFile(bytes)
        await handle.sync()
      } finally {
        // Windows may finalize the last-write timestamp only on close.
        const written = await handle.stat({ bigint: true }).finally(() => handle.close())
        const saved = await fs.lstat(file, { bigint: true })
        if (saved.dev === device && written.ino === saved.ino && written.size === saved.size)
          entry.proof = cleanupFileProof(saved)
      }
      await verifyCreated(root, entry)
      report(created.length)
    }
    await guard()
    await checkCatalogStamps()
  } catch (error) {
    // Only remove this attempt's creations if both the device and the file
    // still match. A disconnected volume or external change must stay untouched.
    let incomplete = false
    for (const entry of created.reverse()) {
      try {
        await guard()
        await verifyCreated(root, entry, true)
        await fs.unlink(entry.file)
      } catch {
        incomplete = true
      }
    }
    for (const { dir, inode } of directories.reverse()) {
      try {
        await guard()
        await assertUsbFileContainment(root, dir)
        const stat = await fs.lstat(dir, { bigint: true })
        if (stat.dev === device && stat.ino === inode && stat.isDirectory()) await fs.rmdir(dir)
        else incomplete = true
      } catch {
        incomplete = true
      }
    }
    if (incomplete)
      throw new Error('修复中断，部分新增文件可能保留，请重新扫描核对', { cause: error })
    throw error
  }
}
