import { createHash } from 'node:crypto'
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

// 只在独立副本上重建索引并合入 WAL。SQLite 会忽略损坏或未提交的尾帧，
// 因此必须确认读回的已提交帧覆盖整个文件，不能只检查 checkpoint 是否成功。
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
      32 + result.log * (24 + pageSize) !== walSize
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
