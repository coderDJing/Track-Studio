import path from 'node:path'
import { copyFileSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

export const engineDatabasePath = (
  root: string,
  name: 'm.db' | 'hm.db' | 'sm.db' | 'stm.db' = 'm.db'
) => path.join(root, 'Engine Library', 'Database2', name)

export function inside(root: string, file: string) {
  const relative = path.relative(root, file)
  return (
    !!relative &&
    !path.isAbsolute(relative) &&
    relative !== '..' &&
    !relative.startsWith('..' + path.sep)
  )
}

function revision(file: string) {
  const stat = statSync(file, { bigint: true, throwIfNoEntry: false })
  return stat ? [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':') : ''
}

// A normal read-only SQLite connection may still create WAL shared memory on a USB drive.
// Read clean exports in place. Recover outstanding journal pages only in a private copy.
export function readLibrary<T>(
  root: string,
  read: (db: DatabaseSync) => T,
  name: 'm.db' | 'hm.db' | 'sm.db' | 'stm.db' = 'm.db'
): T {
  if (!path.isAbsolute(root)) throw new Error('Engine DJ 设备路径无效')
  const canonicalRoot = realpathSync(root)
  const file = realpathSync(engineDatabasePath(root, name))
  if (!inside(canonicalRoot, file)) throw new Error('Engine DJ 数据库超出设备范围')
  const journals = [file + '-wal', file + '-journal']
  const files = [file, ...journals]
  const before = files.map(revision)
  let directory: string | undefined
  try {
    let target = file
    const pending = journals.filter((journal) => statSync(journal, { throwIfNoEntry: false })?.size)
    if (pending.length) {
      directory = mkdtempSync(path.join(tmpdir(), 'frkb-engine-'))
      target = path.join(directory, 'm.db')
      for (const source of [file, ...pending]) {
        if (!inside(canonicalRoot, realpathSync(source)))
          throw new Error('Engine DJ 日志超出设备范围')
        copyFileSync(source, target + source.slice(file.length))
      }
    }
    const url = pathToFileURL(target)
    if (!directory) url.searchParams.set('immutable', '1')
    const db = new DatabaseSync(url.href, { readOnly: !directory })
    try {
      db.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON; BEGIN')
      const result = read(db)
      if (files.some((source, index) => revision(source) !== before[index])) {
        throw new Error('读取期间 Engine DJ 曲库已变化，请重新打开')
      }
      return result
    } finally {
      db.close()
    }
  } finally {
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
}

export function readEngineIdentity(root: string): string {
  return readLibrary(root, (db) =>
    String(db.prepare('SELECT uuid FROM Information LIMIT 1').get()?.uuid || '')
  )
}
