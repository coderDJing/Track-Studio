import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  PioneerUsbLibraryType,
  PioneerUsbWriteOperation
} from '../../../shared/pioneerUsbWrite'
import { UsbPdbContainer } from './usbPdbContainer'
import { usbFileHash } from './usbWriteFiles'
import {
  assertUsbOneLibraryStagedCopy,
  openUsbOneLibraryDatabase,
  quoteUsbSqlIdentifier,
  requireUsbOneLibraryColumns,
  usbOneLibrarySchema,
  validateUsbOneLibraryIntegrity
} from './usbOneLibraryConnection'

type DeleteHistory = Extract<PioneerUsbWriteOperation, { kind: 'delete-history' }>
const HISTORY_PLAYLISTS = 11
const HISTORY_ENTRIES = 12

type HistoryEntry = { entryIndex: number; trackId: number }

export function hashPioneerHistoryEntries(entries: readonly HistoryEntry[]) {
  const ordered = entries
    .map(({ entryIndex, trackId }) => [entryIndex, trackId])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  return createHash('sha256').update(JSON.stringify(ordered)).digest('hex')
}

function verifyHistoryEntries(entries: readonly HistoryEntry[], expectedHash: string) {
  if (hashPioneerHistoryEntries(entries) !== expectedHash) {
    throw new Error('U 盘上的演出历史在导入后已变化，未删除原历史')
  }
}

function verifyHistoryName(name: unknown, operation: DeleteHistory) {
  if (String(name ?? '').trim() !== operation.expectedName) {
    throw new Error('演出历史已变化，请重新打开列表')
  }
}

export function removeDeviceLibraryHistory(bytes: Buffer, operation: DeleteHistory) {
  const database = new UsbPdbContainer(bytes)
  const target = database
    .rows(HISTORY_PLAYLISTS)
    .filter((row) => database.u32(row, 0) === operation.historyId)
  if (target.length !== 1) throw new Error('设备上未找到唯一的目标演出历史')
  verifyHistoryName(database.string(target[0], 4), operation)
  const entries = database
    .rows(HISTORY_ENTRIES)
    .filter((row) => database.u32(row, 4) === operation.historyId)
  if (operation.expectedEntriesHash !== undefined) {
    verifyHistoryEntries(
      entries.map((row) => ({ entryIndex: database.u32(row, 8), trackId: database.u32(row, 0) })),
      operation.expectedEntriesHash
    )
  }
  for (const row of entries) database.deleteRow(row)
  database.deleteRow(target[0])
  database.refresh()
  return { bytes: database.toBuffer(), trackCount: entries.length }
}

export function removeOneLibraryHistoryCopy(
  databasePath: string,
  root: string,
  operation: DeleteHistory
) {
  assertUsbOneLibraryStagedCopy(databasePath, root)
  const db = openUsbOneLibraryDatabase(databasePath, false)
  try {
    const schema = usbOneLibrarySchema(db)
    requireUsbOneLibraryColumns(schema, 'history', ['history_id', 'name', 'history_id_parent'])
    requireUsbOneLibraryColumns(schema, 'history_content', ['history_id'])
    validateUsbOneLibraryIntegrity(db)
    if (
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND tbl_name IN ('history', 'history_content') LIMIT 1"
        )
        .get()
    ) {
      throw new Error('OneLibrary 历史表包含未知触发器')
    }
    for (const table of schema.keys()) {
      for (const link of db
        .prepare(`PRAGMA foreign_key_list(${quoteUsbSqlIdentifier(table)})`)
        .all()) {
        const parent = String(link.table).toLowerCase()
        if (
          parent === 'history_content' ||
          (parent === 'history' && table !== 'history' && table !== 'history_content')
        ) {
          throw new Error('OneLibrary 历史存在未知的外部引用')
        }
      }
    }
    if (db.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') {
      throw new Error('无法将 OneLibrary 暂存副本转换为独立数据库文件')
    }
    let trackCount = 0
    db.transaction(() => {
      const target = db
        .prepare('SELECT name FROM history WHERE history_id = ?')
        .get(operation.historyId)
      if (!target) throw new Error('OneLibrary 中未找到目标演出历史')
      verifyHistoryName(target.name, operation)
      if (
        db
          .prepare('SELECT 1 FROM history WHERE history_id_parent = ? LIMIT 1')
          .get(operation.historyId)
      ) {
        throw new Error('请选择一场演出历史')
      }
      if (operation.expectedEntriesHash !== undefined) {
        const entries = db
          .prepare<[number], HistoryEntry>(
            'SELECT sequenceNo AS entryIndex, content_id AS trackId FROM history_content WHERE history_id = ?'
          )
          .all(operation.historyId)
        verifyHistoryEntries(entries, operation.expectedEntriesHash)
      }
      trackCount = db
        .prepare('DELETE FROM history_content WHERE history_id = ?')
        .run(operation.historyId).changes
      const deleted = db
        .prepare('DELETE FROM history WHERE history_id = ?')
        .run(operation.historyId)
      if (deleted.changes !== 1) throw new Error('OneLibrary 目标演出历史不唯一')
      validateUsbOneLibraryIntegrity(db)
    }).immediate()
    return trackCount
  } finally {
    db.close()
  }
}

export async function stageUsbHistoryDeletion(
  root: string,
  stage: string,
  target: string,
  originalHash: string,
  libraryType: PioneerUsbLibraryType,
  operation: DeleteHistory
) {
  const staged = path.join(stage, path.basename(target))
  await fs.copyFile(target, staged)
  if ((await usbFileHash(staged)) !== originalHash) throw new Error('数据库在复制期间发生变化')
  if (libraryType === 'oneLibrary') {
    const trackCount = removeOneLibraryHistoryCopy(staged, root, operation)
    return { replacement: { target, staged }, trackCount }
  }
  const result = removeDeviceLibraryHistory(await fs.readFile(staged), operation)
  await fs.writeFile(staged, result.bytes)
  return { replacement: { target, staged }, trackCount: result.trackCount }
}
