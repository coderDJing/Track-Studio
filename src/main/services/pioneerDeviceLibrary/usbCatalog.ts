import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { usbCatalogSchema } from './usbCatalogSchema'
import {
  checkpointUsbOneLibraryWal,
  enableUsbOneLibraryWal,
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

const deviceSchema = usbCatalogSchema.replace(', appName varchar, appVersion varchar', '')

// A newer patch build must have exactly the supported DDL, including constraints and indexes.
function matchesExportSchema(db: UsbOneLibraryDatabase, sixColumnProperty = false) {
  const normalize = (sql: string) =>
    sql
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/\s*([(),])\s*/g, '$1')
      .trim()
  const schema = sixColumnProperty ? deviceSchema : usbCatalogSchema
  const expected = schema.split(';').map(normalize).filter(Boolean).sort()
  const actual = db
    .prepare("SELECT sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL")
    .all()
    .map((row) => normalize(textField(row, 'sql')))
    .sort()
  return JSON.stringify(actual) === JSON.stringify(expected)
}

type SqlCatalogReadOptions = { snapshot?: boolean; onLegacy?: () => void }

export function readSqlCatalog(file: string, options: SqlCatalogReadOptions = {}): UsbCatalog {
  return readCatalog(file, options, 'source')
}

function readCatalog(
  file: string,
  options: SqlCatalogReadOptions,
  mode: 'source' | 'updated' | 'unchanged'
): UsbCatalog {
  // 仅在本模块刚关闭的私有输出上允许 SQLite 自行清理读回时产生的空 WAL 和 SHM。
  // 普通只读连接在 Windows 上关闭后会留下这两个临时文件。
  if (mode !== 'source') {
    for (const suffix of ['-wal', '-journal']) {
      const stat = fs.statSync(file + suffix, { throwIfNoEntry: false })
      if (stat && stat.size > 0) throw new Error('OneLibrary 暂存库关闭后仍有独立事务文件')
    }
  }
  const db = openUsbOneLibraryDatabase(file, mode === 'source')
  try {
    if (mode !== 'source') {
      db.pragma('query_only = ON')
      if (mode === 'updated' && db.pragma('journal_mode', { simple: true }) !== 'wal')
        throw new Error('OneLibrary 暂存库未保留 WAL 模式')
    }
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
        if (
          ['1000', '10000'].includes(String(result.property[0]?.dbVersion)) &&
          !matchesExportSchema(db, true)
        )
          throw new Error('无法确认旧版 OneLibrary 结构')
        options.onLegacy?.()
        // In memory only. Never treat these synthetic fields as proof of a shared base.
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

function populate(db: UsbOneLibraryDatabase, c: UsbCatalog, sixColumns: boolean) {
  db.exec(sixColumns ? deviceSchema : usbCatalogSchema)
  db.transaction(() => {
    for (const name of catalogTables) {
      const fields =
        sixColumns && name === 'property'
          ? catalogColumns.property.slice(0, 6)
          : catalogColumns[name]
      const insert = db.prepare(
        'INSERT INTO ' + quote(name) + ' VALUES (' + fields.map(() => '?').join(',') + ')'
      )
      for (const row of c[name]) insert.run(...fields.map((key) => row[key] ?? null))
    }
  }).immediate()
  validateUsbOneLibraryIntegrity(db)
}

/** Creates only a fresh, private staged file. Never executes SQL supplied by the device. */
export function createSqlCatalog(
  file: string,
  c: UsbCatalog,
  format: 'full' | 'device7216' = 'full'
) {
  validateCatalog(c)
  if (
    format === 'device7216' &&
    (c.property[0].dbVersion !== '1000' ||
      c.property[0].appName !== 'rekordbox' ||
      c.property[0].appVersion !== '70300')
  )
    throw new Error('新建六列 OneLibrary 的版本不匹配')
  const Constructor = require('better-sqlite3-multiple-ciphers') as UsbOneLibraryDatabaseConstructor
  fs.closeSync(fs.openSync(file, 'wx', 0o600))
  const db = new Constructor(file)
  try {
    db.pragma("cipher = 'sqlcipher'")
    db.pragma('legacy = 4')
    db.pragma("key = '" + USB_ONE_LIBRARY_KEY + "'")
    enableUsbOneLibraryWal(db)
    populate(db, c, format === 'device7216')
    checkpointUsbOneLibraryWal(db)
  } finally {
    db.close()
  }
  if (catalogDigest(readCatalog(file, {}, 'updated')) !== catalogDigest(c))
    throw new Error('新建 OneLibrary 读回不一致')
}

// The three membership tables have no PRIMARY KEY. Their native row identity
// is the owner and slot, including when a track occurs more than once.
const membershipKeys = new Map([
  ['playlist_content', ['playlist_id', 'sequenceNo']],
  ['history_content', ['history_id', 'sequenceNo']],
  ['hotCueBankList_cue', ['hotCueBankList_id', 'sequenceNo']]
])

// Update a private copy, preserving the source encryption profile, indexes,
// rowids of retained slots, and older property schema.
export function patchSqlCatalog(file: string, previous: UsbCatalog, next: UsbCatalog) {
  validateCatalog(previous)
  validateCatalog(next)
  const db = openUsbOneLibraryDatabase(file, false)
  let changedTables = false
  try {
    const schema = usbOneLibrarySchema(db)
    db.transaction(() => {
      for (const name of catalogTables) {
        if (catalogDigest(previous, [name]) === catalogDigest(next, [name])) continue
        changedTables = true
        const columns = schema.get(name)!.map((column) => column.name)
        const primary = schema.get(name)!.filter((field) => field.pk)
        const keys = primary.length === 1 ? [primary[0].name] : membershipKeys.get(name)
        let changed = next[name]
        if (keys) {
          const params = (row: CatalogRow) => keys.map((key) => row[key] ?? null)
          const identity = (row: CatalogRow) => JSON.stringify(params(row))
          const before = new Map(previous[name].map((row) => [identity(row), row]))
          const retained = new Set(next[name].map(identity))
          if (before.size !== previous[name].length || retained.size !== next[name].length)
            throw new Error('曲库行标识重复 ' + name)
          const where = ' WHERE ' + keys.map((key) => quote(key) + ' IS ?').join(' AND ')
          const remove = db.prepare('DELETE FROM ' + quote(name) + where)
          for (const [id, row] of before)
            if (!retained.has(id) && remove.run(...params(row)).changes !== 1)
              throw new Error('曲库记录删除未命中 ' + name)
          const update = db.prepare(
            'UPDATE ' +
              quote(name) +
              ' SET ' +
              columns.map((c) => quote(c) + ' = ?').join(',') +
              where
          )
          changed = next[name].filter((row) => {
            const old = before.get(identity(row))
            if (!old) return true
            if (
              columns.some((c) => old[c] !== row[c]) &&
              update.run(...columns.map((c) => row[c] ?? null), ...params(old)).changes !== 1
            )
              throw new Error('曲库记录更新未命中 ' + name)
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
    if (changedTables) {
      enableUsbOneLibraryWal(db)
      checkpointUsbOneLibraryWal(db)
    }
    validateUsbOneLibraryIntegrity(db)
  } finally {
    db.close()
  }
  const saved = readCatalog(file, {}, changedTables ? 'updated' : 'unchanged')
  if (catalogDigest(saved) !== catalogDigest(next)) throw new Error('曲库修改后读回不一致')
}
