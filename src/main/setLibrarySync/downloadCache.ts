import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { SetSyncAsset } from '../../shared/setLibrarySync'
import { hashFileSha256 } from '../curatedLibrarySync/hashFile'

const blobName = /^[a-f0-9]{64}$/
const unsafePath = () => new Error('SET_SYNC_UNSAFE_CACHE_PATH')

export function getSetDownloadDirectory(scanDirectory: string, userKey: string): string {
  const root = path.dirname(scanDirectory)
  if (!path.isAbsolute(root) || path.basename(root) !== '.set-sync-cache') throw unsafePath()
  return path.join(root, 'downloads-v1', createHash('sha256').update(userKey).digest('hex'))
}

const statEntry = (file: string) =>
  fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })

async function checkDirectory(directory: string, create = false): Promise<void> {
  const stat = await statEntry(directory)
  if (!stat && create) {
    await fs.mkdir(directory, { mode: 0o700 })
    return
  }
  // lstat rejects symlinks and Windows directory junctions at each cache level.
  if (!stat?.isDirectory()) throw unsafePath()
}

async function checkDownloads(directory: string, create: boolean) {
  const parent = path.dirname(directory)
  await checkDirectory(path.dirname(parent))
  await checkDirectory(parent, create)
  await checkDirectory(directory, create)
}

async function privateFile(file: string) {
  const stat = await statEntry(file)
  // A Range response appends to this file. Never write through a link to another file.
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw unsafePath()
  return stat
}

export async function prepareSetDownload(
  asset: SetSyncAsset,
  scanDirectory: string,
  userKey: string,
  signal: AbortSignal
) {
  if (!blobName.test(asset.sha256)) throw unsafePath()
  const directory = getSetDownloadDirectory(scanDirectory, userKey)
  await checkDownloads(directory, true)
  const target = path.join(directory, asset.sha256)
  const stat = await privateFile(target)
  if (stat && stat.size >= asset.size) {
    if (stat.size === asset.size && (await hashFileSha256(target, signal)) === asset.sha256)
      return { target, ready: true }
    signal.throwIfAborted()
    await fs.unlink(target)
  }
  // Leave short files in place so the downloader can request the missing range.
  return { target, ready: false }
}

/** A retry can materialize the same merged analysis after the scan was reopened. */
export async function writeMergedSetAnalysis(directory: string, sha256: string, bytes: Buffer) {
  if (!blobName.test(sha256)) throw unsafePath()
  await checkDirectory(path.dirname(directory))
  await checkDirectory(directory)
  const file = path.join(directory, sha256)
  const stat = await privateFile(file)
  if (stat) {
    if (stat.size === bytes.length && (await fs.readFile(file)).equals(bytes)) return file
    await fs.unlink(file)
  }
  await fs.writeFile(file, bytes, { flag: 'wx' })
  return file
}

/** Called only after a successful apply, under the per-library sync lock. */
export async function clearSetDownloads(scanDirectory: string, userKey: string): Promise<void> {
  try {
    const directory = getSetDownloadDirectory(scanDirectory, userKey)
    await checkDownloads(directory, false)
    for (const name of await fs.readdir(directory)) {
      if (!blobName.test(name)) continue
      const file = path.join(directory, name)
      try {
        if (await privateFile(file)) await fs.unlink(file)
      } catch {
        // An occupied file can be retried on the next successful sync.
      }
    }
    await fs.rmdir(directory)
  } catch {
    // The directory may be absent, occupied, or contain files not owned by SET sync.
  }
}
