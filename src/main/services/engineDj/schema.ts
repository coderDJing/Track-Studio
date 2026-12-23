import type { DatabaseSync } from 'node:sqlite'

function tableColumns(db: DatabaseSync, table: string) {
  const rows = db
    .prepare(
      `SELECT name, type, pk FROM pragma_table_info(?)
       WHERE EXISTS (SELECT 1 FROM pragma_table_list
         WHERE schema='main' AND name=? COLLATE NOCASE AND type='table')`
    )
    .all(table, table)
  if (!rows.length) throw new Error(`缺少数据表 ${table}`)
  return rows
}

export function readEngineInfo(db: DatabaseSync) {
  const columns = tableColumns(db, 'Information')
  // Do not SELECT * here. The played indicator can exceed JS's safe integer range.
  const fields = ['schemaVersionMajor', 'schemaVersionMinor', 'schemaVersionPatch']
  const select = [...fields, 'uuid'].map((key) =>
    columns.some((col) => col.name === key) ? key : `NULL AS ${key}`
  )
  const rows = db.prepare(`SELECT ${select.join(',')} FROM Information LIMIT 2`).all()
  if (rows.length !== 1) throw new Error('曲库版本记录缺失或不唯一')
  const parts = fields.map((key) => {
    const value = rows[0][key]
    return (typeof value === 'number' || typeof value === 'string') &&
      /^\d+$/.test(String(value)) &&
      Number.isSafeInteger(Number(value))
      ? Number(value)
      : undefined
  })
  return {
    uuid: rows[0].uuid,
    version: parts.every((part) => part === undefined)
      ? '未知'
      : parts.map((part) => part ?? '?').join('.'),
    major: parts[0],
    minor: parts[1],
    patch: parts[2],
    complete: !parts.includes(undefined)
  }
}

export type EngineInfo = ReturnType<typeof readEngineInfo>

export function assertEngineIdentity(info: EngineInfo, write: boolean) {
  if (info.major === undefined || (write && !info.complete))
    throw new Error('曲库版本信息不完整或无效')
  if (info.major === 1) throw new Error('Engine PRIME 1.x 旧版曲库，请先迁移曲库')
  if (info.major < 2) throw new Error('无法按 Database2 格式访问此曲库')
  if (typeof info.uuid !== 'string' || !info.uuid.trim()) throw new Error('缺少曲库标识')
  return info.uuid
}

export function assertEngineUnchanged(db: DatabaseSync, info: EngineInfo) {
  const saved = readEngineInfo(db)
  if (saved.version !== info.version || saved.uuid !== info.uuid)
    throw new Error('写入后曲库版本或标识发生变化')
}

export function requireEngineTable(db: DatabaseSync, table: string, fields: string[], key = 'id') {
  const columns = tableColumns(db, table)
  const missing = fields.filter((field) => !columns.some((c) => c.name === field))
  if (missing.length) throw new Error(`数据表 ${table} 缺少字段 ${missing.join('、')}`)
  const primary = columns.filter((c) => c.pk)
  if (
    primary.length !== 1 ||
    primary[0].name !== key ||
    String(primary[0].type).toUpperCase() !== 'INTEGER'
  )
    throw new Error(`无法识别 ${table} 的主键 ${key}`)
}

// In v2 PerformanceData is a view over Track. In v3 it is a real table.
export function performanceTable(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='PerformanceData'").get())
    return 'PerformanceData'
  if (db.prepare("SELECT 1 FROM pragma_table_info('Track') WHERE name='beatData'").get())
    return 'Track'
  return undefined
}
