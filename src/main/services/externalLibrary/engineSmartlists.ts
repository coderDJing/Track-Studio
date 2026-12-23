import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import type { ExternalLibraryPlaylist } from '../../../shared/externalLibrary'

type SmartRow = {
  listUuid: string
  title: string
  parentPlaylistPath: string | null
  nextPlaylistPath: string | null
  nextListUuid: string | null
}

const textColumns = new Set(['album', 'artist', 'title', 'fileType', 'comment', 'genre', 'label'])
const numberColumns = new Set([
  'ROUND(bpmAnalyzed)',
  'dateAdded',
  'length',
  'year',
  'key',
  'IFNULL(rating, 0)'
])
const operators = new Set([
  '=',
  '!=',
  '>',
  '<',
  'IS',
  'IS NOT',
  'LIKE',
  'NOT LIKE',
  'BEGINSWITH',
  'ENDSWITH',
  'BETWEEN',
  'IN'
])
const invalid = () =>
  new Error('ENGINE_SMARTLIST_RULES_UNSUPPORTED: 当前版本无法读取此 Engine DJ 智能歌单的规则。')

export function engineSmartlistMembers(db: DatabaseSync, root: string, uuid: string): string[] {
  const row = db.prepare('SELECT rules FROM Smartlist WHERE listUuid=?').get(uuid)
  let doc: unknown
  try {
    doc = JSON.parse(String(row?.rules || 'null'))
  } catch {
    throw invalid()
  }
  if (
    !doc ||
    typeof doc !== 'object' ||
    !('rv' in doc) ||
    (doc.rv !== 1 && doc.rv !== 2) ||
    !('match' in doc) ||
    (doc.match !== 'one' && doc.match !== 'all') ||
    !('rules' in doc) ||
    !Array.isArray(doc.rules) ||
    !doc.rules.length ||
    doc.rules.length > 8
  )
    throw invalid()
  const args: SQLInputValue[] = []
  const clauses = doc.rules.map((rule: Record<string, unknown>) => {
    if (!rule || typeof rule.v !== 'string' || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(rule.v))
      throw invalid()
    // The document revision and the operator/column allowlists determine compatibility.
    // A newer rule.v alone does not change the meaning of a supported expression.
    const col = String(rule.col),
      con = String(rule.con),
      value = rule.param
    if (!operators.has(con) || typeof value !== 'string') throw invalid()
    if (textColumns.has(col)) {
      if (con === 'IS' || con === 'IS NOT') return `(${col} ${con} NULL)`
      const op = con === 'BEGINSWITH' || con === 'ENDSWITH' ? 'LIKE' : con
      if (!['LIKE', 'NOT LIKE', '=', '!='].includes(op) || !/^'[\s\S]*'$/.test(value))
        throw invalid()
      const pattern = value.slice(1, -1)
      if (pattern.includes('\\') && !op.includes('LIKE')) return '(0)'
      args.push(pattern)
      return `(${col} ${op} ?${op.includes('LIKE') && pattern.includes('\\') ? " ESCAPE '\\'" : ''})`
    }
    if (col === 'stemsStatus' || col === 'isAnalyzed') {
      if (con !== '=' || !['true', 'false'].includes(value)) throw invalid()
      if (col === 'isAnalyzed') {
        args.push(Number(value === 'true'))
        return '(isAnalyzed = ?)'
      }
      let files: string[]
      try {
        files = readdirSync(path.join(root, 'Stems'), { withFileTypes: true })
          .filter((entry) => entry.isFile() && entry.name.endsWith('.stems'))
          .map((entry) => entry.name)
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
        files = []
      }
      args.push(JSON.stringify(files))
      return `(${value === 'true' ? '' : 'NOT '}EXISTS (SELECT 1 FROM json_each(?) WHERE value = originTrackId || ' ' || originDatabaseUuid || '.stems'))`
    }
    if (!numberColumns.has(col)) throw invalid()
    const parts =
      con === 'BETWEEN'
        ? value.split(' AND ')
        : con === 'IN' && /^\([\d,]+\)$/.test(value)
          ? value.slice(1, -1).split(',')
          : [value]
    if (
      !['BETWEEN', 'IN', '=', '!=', '<', '>'].includes(con) ||
      (con === 'BETWEEN' && parts.length !== 2) ||
      parts.length > 24 ||
      parts.some((v) => !/^-?\d+$/.test(v) || !Number.isSafeInteger(Number(v)))
    )
      throw invalid()
    args.push(...parts.map(Number))
    return `(${col} ${con} ${con === 'BETWEEN' ? '? AND ?' : con === 'IN' ? '(' + parts.map(() => '?').join(',') + ')' : '?'})`
  })
  return db
    .prepare(
      'SELECT id FROM Track WHERE ' +
        clauses.join(doc.match === 'one' ? ' OR ' : ' AND ') +
        ' ORDER BY id'
    )
    .all(...args)
    .map((row) => String(row.id))
}

export const smartPrefix = 'engine-smart:'

export function addEngineSmartlists(
  db: DatabaseSync,
  playlists: ExternalLibraryPlaylist[],
  warnings: string[]
) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='Smartlist' AND type='table'").get())
    return
  const rows = db
    .prepare(
      'SELECT listUuid,title,parentPlaylistPath,nextPlaylistPath,nextListUuid FROM Smartlist'
    )
    .all() as SmartRow[]
  if (!rows.length) return
  const paths = new Map(
    db
      .prepare('SELECT id,path FROM PlaylistPath')
      .all()
      .map((row) => [String(row.path), String(row.id)])
  )
  const inserted = new Set<string>()
  // A chain precedes its next ordinary sibling, or ends the parent when there is no successor.
  const children = new Map<string | null, ExternalLibraryPlaylist[]>()
  for (const item of playlists) {
    const siblings = children.get(item.parentId) || []
    siblings.push(item)
    children.set(item.parentId, siblings)
  }
  const previous = new Map<string, (typeof rows)[number]>()
  for (const row of rows) if (row.nextListUuid) previous.set(row.nextListUuid, row)
  for (const tail of rows.filter((row) => !row.nextListUuid)) {
    const parentId = tail.parentPlaylistPath ? paths.get(tail.parentPlaylistPath) : null
    const nextId = tail.nextPlaylistPath ? paths.get(tail.nextPlaylistPath) : null
    if (parentId === undefined || nextId === undefined) continue
    const siblings = children.get(parentId) || []
    const index = nextId ? siblings.findIndex((p) => p.id === nextId) : siblings.length
    if (index < 0) continue
    let row: typeof tail | undefined = tail
    const chain: ExternalLibraryPlaylist[] = []
    while (
      row &&
      !inserted.has(row.listUuid) &&
      (row.parentPlaylistPath || '') === (tail.parentPlaylistPath || '')
    ) {
      inserted.add(row.listUuid)
      chain.push({
        id: smartPrefix + row.listUuid,
        parentId,
        name: row.title,
        isFolder: false,
        isSmartPlaylist: true,
        order: 0,
        trackIds: []
      })
      row = previous.get(row.listUuid)
    }
    siblings.splice(index, 0, ...chain.reverse())
    children.set(parentId, siblings)
  }
  for (const row of rows)
    if (!inserted.has(row.listUuid)) warnings.push('Engine DJ 智能歌单路径无效：' + row.title)
  playlists.length = 0
  for (const siblings of children.values())
    siblings.forEach((item, order) => playlists.push({ ...item, order }))
}
