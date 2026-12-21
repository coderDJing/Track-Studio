import fs from 'fs-extra'
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { hashFileSha256 } from '../../curatedLibrarySync/hashFile'
import { LibraryRelocateError, type LibraryInventory, type VerifiedLibraryFiles } from './types'
import { LIBRARY_RELOCATE_DEST_MARKER } from './types'
import { pathsEqual, relocateNameKey, toRelativePathKey } from './paths'
import { collectLibraryInventory, isIgnoredRelocateName } from './inventory'

const COPY_RETRY_LIMIT = 3
const COPY_RETRY_DELAY_MS = 200

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const throwIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) {
    throw new LibraryRelocateError('CANCELED', '已取消移动曲库')
  }
}

const isMissing = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'

const statIfPresent = (filePath: string) =>
  fs.lstat(filePath).catch((error: unknown) => {
    if (isMissing(error)) return null
    throw error
  })

const sameContent = async (source: string, dest: string, signal?: AbortSignal) => {
  try {
    const [sourceHash, destHash] = await Promise.all([
      hashFileSha256(source, signal),
      hashFileSha256(dest, signal)
    ])
    return sourceHash === destHash
  } catch (error) {
    throwIfAborted(signal)
    throw error
  }
}

const copyFileWithRetry = async (source: string, dest: string, signal?: AbortSignal) => {
  let lastError: unknown = null
  for (let attempt = 1; attempt <= COPY_RETRY_LIMIT; attempt += 1) {
    throwIfAborted(signal)
    try {
      await fs.ensureDir(path.dirname(dest))
      await fs.copyFile(source, dest)
      return
    } catch (error) {
      lastError = error
      if (attempt < COPY_RETRY_LIMIT) await wait(COPY_RETRY_DELAY_MS * attempt)
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError || 'copy failed'))
}

type RelocatePaths = {
  destPath: string
  sourcePath: string
}

export const isOwnedRelocateDestination = async ({ destPath, sourcePath }: RelocatePaths) => {
  if (!(await statIfPresent(destPath))?.isDirectory()) return false
  const markerPath = path.join(destPath, LIBRARY_RELOCATE_DEST_MARKER)
  if (!(await statIfPresent(markerPath))?.isFile()) return false
  try {
    const marker: unknown = await fs.readJson(markerPath)
    return (
      typeof marker === 'object' &&
      marker !== null &&
      'sourcePath' in marker &&
      typeof marker.sourcePath === 'string' &&
      'destPath' in marker &&
      typeof marker.destPath === 'string' &&
      pathsEqual(marker.sourcePath, sourcePath) &&
      pathsEqual(marker.destPath, destPath)
    )
  } catch (error) {
    if (error instanceof SyntaxError || isMissing(error)) return false
    throw error
  }
}

const claimCopyDestination = async (paths: RelocatePaths) => {
  try {
    await fs.mkdir(paths.destPath)
  } catch (error) {
    if (typeof error !== 'object' || !error || !('code' in error) || error.code !== 'EEXIST') {
      throw error
    }
    if (!(await isOwnedRelocateDestination(paths))) {
      throw new LibraryRelocateError('DEST_EXISTS', paths.destPath)
    }
    await collectLibraryInventory(paths.destPath)
    return
  }
  await fs.writeJson(
    path.join(paths.destPath, LIBRARY_RELOCATE_DEST_MARKER),
    { ...paths, updatedAt: new Date().toISOString() },
    { flag: 'wx' }
  )
}

export const removeRelocateDestMarker = async (paths: RelocatePaths): Promise<void> => {
  if (await isOwnedRelocateDestination(paths)) {
    await fs.remove(path.join(paths.destPath, LIBRARY_RELOCATE_DEST_MARKER))
  }
}

export const copyLibraryTree = async (params: {
  sourcePath: string
  destPath: string
  inventory?: LibraryInventory
  signal?: AbortSignal
  onProgress?: (
    copiedBytes: number,
    copiedFiles: number,
    currentPath: string
  ) => void | Promise<void>
}): Promise<{
  copiedBytes: number
  copiedFiles: number
  totalBytes: number
  totalFiles: number
}> => {
  const { files, directories, totalBytes } =
    params.inventory || (await collectLibraryInventory(params.sourcePath))
  let copiedBytes = 0
  let copiedFiles = 0
  await claimCopyDestination({ destPath: params.destPath, sourcePath: params.sourcePath })

  // SET 等歌单的引用保存在 SQLite 中，歌单本身可以是空目录。
  for (const directory of directories) {
    throwIfAborted(params.signal)
    await fs.ensureDir(path.join(params.destPath, directory))
  }

  for (const file of files) {
    throwIfAborted(params.signal)
    const destFile = path.join(params.destPath, file.relativePath)
    const destStat = await statIfPresent(destFile)
    if (destStat && !destStat.isFile()) {
      throw new LibraryRelocateError('UNSUPPORTED_ENTRY', destFile)
    }
    const alreadyCopied =
      destStat?.size === file.size && (await sameContent(file.absPath, destFile, params.signal))
    if (!alreadyCopied) {
      await copyFileWithRetry(file.absPath, destFile, params.signal)
      await fs.utimes(destFile, new Date(), file.mtimeMs / 1000)
    }
    copiedBytes += file.size
    copiedFiles += 1
    await params.onProgress?.(copiedBytes, copiedFiles, file.relativePath)
  }

  return { copiedBytes, copiedFiles, totalBytes, totalFiles: files.length }
}

export const verifyLibraryTree = async (params: {
  sourcePath: string
  destPath: string
  signal?: AbortSignal
}): Promise<VerifiedLibraryFiles> => {
  const source = await collectLibraryInventory(params.sourcePath)
  const dest = await collectLibraryInventory(params.destPath)
  const destDirectories = new Set(dest.directories.map(relocateNameKey))
  for (const directory of source.directories) {
    if (!destDirectories.has(relocateNameKey(directory))) {
      throw new LibraryRelocateError('VERIFY_FAILED', `目标缺少目录：${directory}`)
    }
  }
  if (source.files.length !== dest.files.length || source.totalBytes !== dest.totalBytes) {
    throw new LibraryRelocateError('VERIFY_FAILED', '复制结果与源库文件数或体积不一致', {
      sourceFiles: source.files.length,
      destFiles: dest.files.length,
      sourceBytes: source.totalBytes,
      destBytes: dest.totalBytes
    })
  }
  const destByKey = new Map(
    dest.files.map((file) => [toRelativePathKey(params.destPath, file.absPath), file])
  )
  const verified: VerifiedLibraryFiles = new Map()
  for (const file of source.files) {
    throwIfAborted(params.signal)
    const key = toRelativePathKey(params.sourcePath, file.absPath)
    const matched = destByKey.get(key)
    if (
      !matched ||
      matched.size !== file.size ||
      !(await sameContent(file.absPath, matched.absPath, params.signal))
    ) {
      throw new LibraryRelocateError('VERIFY_FAILED', `文件校验失败：${file.relativePath}`)
    }
    verified.set(key, { source: file, dest: matched })
  }
  return verified
}

export const renameLibraryRoot = async (params: {
  sourcePath: string
  destPath: string
  signal?: AbortSignal
}): Promise<void> => {
  throwIfAborted(params.signal)
  await fs.ensureDir(path.dirname(params.destPath))
  if (await statIfPresent(params.destPath)) {
    throw new LibraryRelocateError('DEST_EXISTS', `目标目录已存在：${params.destPath}`)
  }
  throwIfAborted(params.signal)
  try {
    await fs.rename(params.sourcePath, params.destPath)
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : ''
    if (code === 'EXDEV') {
      throw error
    }
    throw new LibraryRelocateError(
      'COPY_FAILED',
      error instanceof Error ? error.message : '无法移动曲库目录'
    )
  }
}

// macOS exFAT 上 readdir 返回的分解名可以读取，却可能无法 unlink/rmdir。
// 用原生 realpath 取回实际写入的末级名称，不能一律改成 NFC，原名也可能是分解形式。
const removeDarwinEntry = async (entryPath: string): Promise<void> => {
  const stat = await statIfPresent(entryPath)
  if (!stat) return // 删除主文件时系统可能已经移除了对应的 AppleDouble。
  const name = path.basename(entryPath)
  let target = entryPath
  if (!stat.isSymbolicLink() && name !== relocateNameKey(name)) {
    const actual = path.basename(await realpath(entryPath))
    if (actual !== name) {
      target = path.join(path.dirname(entryPath), actual)
      const resolved = await fs.lstat(target)
      if (
        relocateNameKey(actual) !== relocateNameKey(name) ||
        resolved.dev !== stat.dev ||
        resolved.ino !== stat.ino
      ) {
        throw new LibraryRelocateError('VERIFY_FAILED', `清理时路径已改变：${entryPath}`)
      }
    }
  }
  if (!stat.isDirectory()) {
    await fs.unlink(target)
    return
  }
  // 先删正文，后删元数据，最后移除归属标记，清理中断后仍可安全重试。
  const order = (child: string) =>
    child === LIBRARY_RELOCATE_DEST_MARKER ? 2 : child.startsWith('._') ? 1 : 0
  const children = await fs.readdir(target)
  for (const child of children.sort((a, b) => order(a) - order(b))) {
    await removeDarwinEntry(path.join(target, child))
  }
  await fs.rmdir(target)
}

export const removeRelocateDirectory = async (dirPath: string): Promise<void> => {
  if (!dirPath) return
  if (process.platform === 'darwin') return removeDarwinEntry(dirPath)
  await fs.remove(dirPath)
}

export { isIgnoredRelocateName }
