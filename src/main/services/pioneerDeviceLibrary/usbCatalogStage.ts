import { createHash } from 'node:crypto'
import { closeSync, openSync, readSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { baseName, catalogNames, oneName, sidecars } from './usbCatalogFiles'
import {
  openUsbOneLibraryDatabase,
  validateUsbOneLibraryIntegrity
} from './usbOneLibraryConnection'
import { usbFileHash } from './usbWriteFiles'

const emptyHash = createHash('sha256').digest('hex')
const oneWal = oneName + '-wal'

export class UsbCatalogTransactionError extends Error {
  constructor(name: string, cause?: unknown) {
    super(`无法核对曲库事务文件 ${name}。请在 rekordbox 中正常弹出 U 盘，重新连接后再试。`, {
      cause
    })
  }
}

// RESTART 会从头复用 WAL，较短的新事务后面可能仍有旧帧。只允许完整的
// 旧代帧，不能把 SQLite 忽略的本轮损坏帧或未提交帧当作可丢弃的尾部。
function validWalTail(file: string, size: number, pageSize: number, committed: number) {
  const stride = 24 + pageSize
  const frames = (size - 32) / stride
  if (!Number.isSafeInteger(frames) || frames < committed) return false
  if (frames === committed) return true
  const fd = openSync(file, 'r')
  try {
    const header = Buffer.alloc(32)
    if (readSync(fd, header, 0, 32, 0) !== 32 || header.readUInt32BE(8) !== pageSize) return false
    const sequence = header.readUInt32BE(12)
    const salt = header.readUInt32BE(16)
    const randomSalt = header.readUInt32BE(20)
    const salts = Buffer.alloc(8)
    for (let i = committed; i < frames; i++) {
      if (readSync(fd, salts, 0, 8, 32 + i * stride + 8) !== 8) return false
      const age = (salt - salts.readUInt32BE(0)) >>> 0
      if (!age || age > sequence || salts.readUInt32BE(4) === randomSalt) return false
    }
    return true
  } finally {
    closeSync(fd)
  }
}

// 只在独立副本上重建索引并合入 WAL。
function checkpointOneLibrary(copy: string, walSize: number) {
  const db = openUsbOneLibraryDatabase(copy, false)
  try {
    const pageSize = db.pragma('page_size', { simple: true })
    const result = db.prepare('PRAGMA wal_checkpoint(FULL)').get()
    if (
      typeof pageSize !== 'number' ||
      result?.busy !== 0 ||
      typeof result.log !== 'number' ||
      result.log <= 0 ||
      result.checkpointed !== result.log ||
      !validWalTail(copy + '-wal', walSize, pageSize, result.log)
    )
      throw new UsbCatalogTransactionError(oneWal)
    if (db.pragma('journal_mode = DELETE', { simple: true }) !== 'delete')
      throw new UsbCatalogTransactionError(oneWal)
    validateUsbOneLibraryIntegrity(db)
  } finally {
    db.close()
  }
}

export async function readUsbCatalogSources(
  root: string,
  remember: (file: string) => Promise<string | null>
) {
  const directory = path.join(root, 'PIONEER', 'rekordbox')
  const hashes = new Map<string, string | null>()
  for (const name of catalogNames) hashes.set(name, await remember(path.join(directory, name)))
  const hasData = (name: string) => !!hashes.get(name) && hashes.get(name) !== emptyHash
  for (const sql of [oneName, baseName]) {
    for (const suffix of sidecars) {
      const name = sql + suffix
      if (!hashes.get(name)) continue
      // 共同快照按单文件摘要备份，不能用未合入的快照 WAL 建立同步基准。
      if (!hashes.get(sql) || (suffix !== '-shm' && name !== oneWal && hasData(name)))
        throw new UsbCatalogTransactionError(name)
    }
  }
  const copyChecked = async (name: string, target: string) => {
    await fs.copyFile(path.join(directory, name), target, fs.constants.COPYFILE_EXCL)
    if ((await usbFileHash(target)) !== hashes.get(name))
      throw new Error('读取期间设备内容发生变化')
  }
  const copy = async (name: string, target: string) => {
    await copyChecked(name, target)
    if (name !== oneName || !hasData(oneWal)) return
    const wal = target + '-wal'
    await copyChecked(oneWal, wal)
    const { size } = await fs.stat(wal)
    try {
      checkpointOneLibrary(target, size)
    } catch (error) {
      if (error instanceof UsbCatalogTransactionError) throw error
      throw new UsbCatalogTransactionError(oneWal, error)
    }
  }
  return { directory, hashes, copy, hasOneWal: hasData(oneWal) }
}
