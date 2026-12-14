import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { usbCatalogSchema } from './usbCatalogSchema'
import {
  openUsbOneLibraryDatabase,
  quoteUsbSqlIdentifier as quote,
  USB_ONE_LIBRARY_KEY,
  usbOneLibrarySchema,
  validateUsbOneLibraryIntegrity,
  type UsbOneLibraryDatabaseConstructor,
  type UsbOneLibraryDatabase
} from './usbOneLibraryConnection'

export type CatalogRow = Record<string, unknown>
export type UsbCatalog = Record<string, CatalogRow[]>
export const catalogColumns = Object.fromEntries(
  [...usbCatalogSchema.matchAll(/CREATE TABLE (\w+)\(([^)]+)\)/g)].map(([, table, fields]) => [
    table,
    fields.split(',').map((field) => field.trim().split(/\s+/)[0])
  ])
)
export const catalogTables = Object.keys(catalogColumns)
export function numberField(row: CatalogRow, key: string) {
  const value = row[key] ?? 0
  if (value === '') return 0
  if (typeof value !== 'number' || !Number.isSafeInteger(value))
    throw new Error('曲库数值无效 ' + key)
  return value
}
export function textField(row: CatalogRow, key: string) {
  const value = row[key] ?? ''
  if (typeof value !== 'string' || value.includes('\0')) throw new Error('曲库文本无效 ' + key)
  return value
}

export function catalogIndex(rows: CatalogRow[], field: string) {
  const result = new Map<number, CatalogRow>()
  for (const row of rows) {
    const id = numberField(row, field)
    if (id <= 0 || id > 0xffffffff || result.has(id)) throw new Error('曲库编号重复或无效 ' + field)
    result.set(id, row)
  }
  return result
}
export function validateCatalog(c: UsbCatalog) {
  if (
    c.property.length !== 1 ||
    numberField(c.property[0], 'numberOfContents') !== c.content.length
  )
    throw new Error('设备记录与曲目总数不符')
  const tracks = catalogIndex(c.content, 'content_id')
  for (const row of tracks.values())
    if (!textField(row, 'path')) throw new Error('曲目缺少音频路径')
  for (const table of ['playlist', 'history', 'hotCueBankList', 'myTag']) {
    const key = table + '_id'
    const nodes = catalogIndex(c[table], key)
    const visited = new Set<number>()
    for (const [id, node] of nodes) {
      if (![0, 1].includes(numberField(node, 'attribute'))) throw new Error('曲库目录类别无效')
      const seen = new Set<number>()
      let current = id
      while (current && !visited.has(current)) {
        if (seen.has(current)) throw new Error('曲库目录存在循环')
        seen.add(current)
        current = numberField(nodes.get(current)!, key + '_parent')
        const parent = nodes.get(current)
        if (current && (!parent || numberField(parent, 'attribute') !== 1))
          throw new Error('曲库父目录无效')
      }
      seen.forEach((item) => visited.add(item))
    }
    const slots = new Set<string>()
    for (const row of c[table === 'hotCueBankList' ? 'hotCueBankList_cue' : table + '_content']) {
      const id = numberField(row, key)
      if (!nodes.has(id) || numberField(nodes.get(id)!, 'attribute') !== 0)
        throw new Error('曲库成员引用无效 ' + table)
      if (table !== 'hotCueBankList' && !tracks.has(numberField(row, 'content_id')))
        throw new Error('成员曲目不存在')
      if (table === 'myTag') continue
      const position = numberField(row, 'sequenceNo')
      if (position < 0) throw new Error('曲库成员序号无效 ' + table)
      const slot = id + ':' + position
      if (slots.has(slot)) throw new Error('曲库成员序号重复 ' + table)
      slots.add(slot)
    }
  }
  const cues = catalogIndex(c.cue, 'cue_id')
  const banks = new Set<number>()
  for (const cue of cues.values()) {
    if (!tracks.has(numberField(cue, 'content_id'))) throw new Error('标点曲目不存在')
    if (cue.kind === 101) banks.add(numberField(cue, 'cue_id'))
  }
  for (const row of c.hotCueBankList_cue) {
    banks.delete(numberField(row, 'cue_id'))
    const cue = cues.get(numberField(row, 'cue_id'))
    if (!cue || cue.kind !== 101 || !tracks.has(numberField(cue, 'content_id')))
      throw new Error('Bank Cue 关联无效')
  }
  if (banks.size) throw new Error('存在未关联 Bank 的标点')
  const owners = new Map<string, string>()
  for (const track of c.content) {
    const file = textField(track, 'analysisDataFilePath').replace(/\\/g, '/').toLowerCase()
    if (!file) continue
    const audio = textField(track, 'path').replace(/\\/g, '/').toLowerCase()
    if (owners.has(file) && owners.get(file) !== audio) throw new Error('分析文件被不同音频共用')
    owners.set(file, audio)
  }
}
export function supportedExport(property: CatalogRow) {
  return (
    property.appName === 'rekordbox' &&
    property.dbVersion === '1000' &&
    typeof property.appVersion === 'string' &&
    /^703\d{2}$/.test(property.appVersion)
  )
}

// A newer patch build must have exactly the supported DDL, including constraints and indexes.
function matchesExportSchema(db: UsbOneLibraryDatabase) {
  const normalize = (sql: string) =>
    sql
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/\s*([(),])\s*/g, '$1')
      .trim()
  const expected = usbCatalogSchema.split(';').map(normalize).filter(Boolean).sort()
  const actual = db
    .prepare("SELECT sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL")
    .all()
    .map((row) => normalize(textField(row, 'sql')))
    .sort()
  return JSON.stringify(actual) === JSON.stringify(expected)
}
export function readSqlCatalog(
  file: string,
  options: { snapshot?: boolean; onLegacy?: () => void } = {}
): UsbCatalog {
  const db = openUsbOneLibraryDatabase(file, true)
  try {
    validateUsbOneLibraryIntegrity(db)
    const schema = usbOneLibrarySchema(db)
    if (
      schema.size !== catalogTables.length ||
      db.prepare("SELECT 1 FROM sqlite_master WHERE type IN ('trigger','view')").get()
    )
      throw new Error('此版本含有未验证的表或触发器')
    const result: UsbCatalog = {}
    for (const name of catalogTables) {
      const columns = schema.get(name)
      const legacyProperty =
        name === 'property' &&
        columns?.length === 6 &&
        catalogColumns.property.slice(0, 6).every((key, i) => key === columns[i].name)
      if (
        !columns ||
        (!legacyProperty &&
          (columns.length !== catalogColumns[name].length ||
            !columns.every((field) => catalogColumns[name].includes(field.name))))
      )
        throw new Error('无法识别曲库表 ' + name)
      result[name] = db.prepare('SELECT * FROM ' + quote(name)).all()
      if (legacyProperty) {
        if (options.snapshot) throw new Error('未验证的旧版曲库不能作为同步快照')
        options.onLegacy?.()
        // Values for explicit conversion only. A legacy source may never establish a common base.
        for (const row of result.property)
          Object.assign(row, { appName: 'rekordbox', appVersion: '70300' })
      }
    }
    validateCatalog(result)
    const property = result.property[0]
    if (options.snapshot && !supportedExport(property))
      throw new Error('未验证的同步快照版本 ' + String(property.appVersion))
    if (supportedExport(property) && property.appVersion !== '70300' && !matchesExportSchema(db))
      throw new Error('未验证的导出版本或数据库结构 ' + String(property.appVersion))
    return result
  } finally {
    db.close()
  }
}

export function catalogDigest(c: UsbCatalog, tables = catalogTables) {
  const hash = createHash('sha256')
  for (const table of tables) {
    hash.update(table)
    const keys = catalogColumns[table]
    const rows = c[table].map((row) => JSON.stringify(keys.map((key) => row[key]))).sort()
    for (const row of rows) hash.update(row)
  }
  return hash.digest('hex')
}

function populate(db: UsbOneLibraryDatabase, c: UsbCatalog) {
  db.exec(usbCatalogSchema)
  db.transaction(() => {
    for (const name of catalogTables) {
      const fields = catalogColumns[name]
      const insert = db.prepare(
        'INSERT INTO ' + quote(name) + ' VALUES (' + fields.map(() => '?').join(',') + ')'
      )
      for (const row of c[name]) insert.run(...fields.map((key) => row[key] ?? null))
    }
  }).immediate()
  validateUsbOneLibraryIntegrity(db)
}

/** Creates only a fresh, private staged file. Never executes SQL supplied by the device. */
export function createSqlCatalog(file: string, c: UsbCatalog) {
  validateCatalog(c)
  const Constructor = require('better-sqlite3-multiple-ciphers') as UsbOneLibraryDatabaseConstructor
  fs.closeSync(fs.openSync(file, 'wx', 0o600))
  const db = new Constructor(file)
  try {
    db.pragma("cipher = 'sqlcipher'")
    db.pragma('legacy = 4')
    db.pragma("key = '" + USB_ONE_LIBRARY_KEY + "'")
    db.pragma('journal_mode = DELETE')
    populate(db, c)
  } finally {
    db.close()
  }
  if (catalogDigest(readSqlCatalog(file)) !== catalogDigest(c))
    throw new Error('新建 OneLibrary 读回不一致')
}

// Update a private copy, preserving the source encryption profile, indexes and
// older property schema. Only rebuild tables changed by the reconciliation.
export function patchSqlCatalog(file: string, previous: UsbCatalog, next: UsbCatalog) {
  validateCatalog(next)
  const db = openUsbOneLibraryDatabase(file, false)
  try {
    const schema = usbOneLibrarySchema(db)
    if (db.pragma('journal_mode = DELETE', { simple: true }) !== 'delete')
      throw new Error('无法合并暂存库事务')
    db.transaction(() => {
      for (const name of catalogTables) {
        if (catalogDigest(previous, [name]) === catalogDigest(next, [name])) continue
        const columns = schema.get(name)!.map((column) => column.name)
        const keys = schema.get(name)!.filter((field) => field.pk)
        const key = keys.length === 1 ? keys[0].name : undefined
        let changed = next[name]
        if (key) {
          const before = new Map(previous[name].map((row) => [row[key], row]))
          const retained = new Set(next[name].map((row) => row[key]))
          const remove = db.prepare('DELETE FROM ' + quote(name) + ' WHERE ' + quote(key) + ' = ?')
          for (const id of before.keys()) if (!retained.has(id)) remove.run(id)
          const update = db.prepare(
            'UPDATE ' +
              quote(name) +
              ' SET ' +
              columns.map((c) => quote(c) + ' = ?').join(',') +
              ' WHERE ' +
              quote(key) +
              ' = ?'
          )
          changed = next[name].filter((row) => {
            const old = before.get(row[key])
            if (!old) return true
            if (columns.some((c) => old[c] !== row[c]))
              update.run(...columns.map((c) => row[c] ?? null), row[key])
            return false
          })
        } else db.exec('DELETE FROM ' + quote(name))
        const insert = db.prepare(
          'INSERT INTO ' +
            quote(name) +
            ' (' +
            columns.map(quote).join(',') +
            ') VALUES (' +
            columns.map(() => '?').join(',') +
            ')'
        )
        for (const row of changed) insert.run(...columns.map((key) => row[key] ?? null))
      }
    }).immediate()
    validateUsbOneLibraryIntegrity(db)
  } finally {
    db.close()
  }
  if (catalogDigest(readSqlCatalog(file)) !== catalogDigest(next))
    throw new Error('曲库修改后读回不一致')
}
