import fs from 'node:fs/promises'
import path from 'node:path'
import store from '../store'
import { getLibraryDb, getMetaValue, setMetaValue, type SqliteDatabase } from '../libraryDb'
import { getCoreFsDirName } from '../coreLibraries'
import { log } from '../log'
import { resolveAbsoluteFilePath } from '../libraryCacheDb/pathResolvers'
import { mainFilePathKey } from '../filePathComparison'
import { getNeteaseStoreDir, toRelativeStorePath } from '../netease/paths'
import { getSetCustodyDirAbs } from './setCustody'
import { getMixtapeVaultRootAbs } from './libraryStemAssetStorage'
import { createLibraryDirectoryCheck, readManagedAudioReferences } from './managedAudioReferences'
import { moveFileToRecycleBin } from '../recycleBinService'

const DONE = 'managed_audio_cleanup_v1'
const backupName =
  /^\.([1-9]\d{0,19})\.old\.[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.(flac|mp3|m4a|aac|ogg|wav)$/i
const isMissing = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'

// 只在冷启动、合并及 SET 事务恢复后、窗口和后台写入启动前执行。
export async function cleanOrphanDataOnStartup(): Promise<void> {
  try {
    const root = store.databaseDir
    const db = getLibraryDb()
    if (!root || !db || getMetaValue(db, DONE) === '1') return
    const library = path.resolve(root, 'library')
    const isPhysicalDirectory = await createLibraryDirectoryCheck(root)
    if (!(await isPhysicalDirectory(library))) return
    const recycle = path.join(library, getCoreFsDirName('RecycleBin'))
    if (!(await isPhysicalDirectory(recycle))) return

    const protects = readManagedAudioReferences()
    const audioExtensions = new Set(
      store.settingConfig.audioExt.map((ext) =>
        (ext.startsWith('.') ? ext : '.' + ext).toLowerCase()
      )
    )
    let complete = true
    const run = async (action: () => Promise<void>) => {
      try {
        await action()
      } catch (error) {
        complete = false
        log.error('[library-cleanup] 清理未完成，下次启动重试', error)
      }
    }
    const visit = async (directory: string, recurse: boolean): Promise<boolean> => {
      let reclaimed = false
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name)
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
        if (recurse && entry.isDirectory()) {
          await run(async () => {
            if (!(await isPhysicalDirectory(file))) return
            if (!(await visit(file, true))) return
            reclaimed = true
            try {
              await fs.rmdir(file)
            } catch (error) {
              if (!(error instanceof Error && 'code' in error && error.code === 'ENOTEMPTY'))
                throw error
            }
          })
        } else if (
          entry.isFile() &&
          audioExtensions.has(path.extname(file).toLowerCase()) &&
          !(await protects(file))
        ) {
          await run(async () => {
            // Windows 同名 rename 只核对重命名权限。已被占用的文件留到下次冷启动，
            // 避免 fs-extra 对共享冲突重试一分钟，阻塞主窗口打开。
            if (process.platform === 'win32') await fs.rename(file, file)
            const result = await moveFileToRecycleBin(file, {
              originalPlaylistPath: null,
              sourceType: 'managed_audio_orphan'
            })
            if (result.status === 'moved') reclaimed = true
            if (result.status === 'skipped') {
              // 回收入口的 pathExists 会折叠读取错误：只有 ENOENT 才能算已清理。
              const remaining = await fs.lstat(file).catch((error) => {
                if (isMissing(error)) return null
                throw error
              })
              if (remaining) throw new Error('托管音频仍存在：' + file)
            }
            if (result.status === 'failed') throw new Error(result.error || '回收托管音频失败')
          })
        }
      }
      return reclaimed
    }
    const custody = getSetCustodyDirAbs()
    const vault = getMixtapeVaultRootAbs()
    for (const directory of [custody, vault]) {
      if (directory)
        await run(async () => {
          if (await isPhysicalDirectory(directory)) await visit(directory, directory === custody)
        })
    }
    await run(async () => {
      const directory = getNeteaseStoreDir()
      if (await isPhysicalDirectory(directory))
        await cleanDownloadBackups(db, directory, protects, run)
    })
    await run(() => pruneMissingMetadata(db, library, recycle))
    if (complete) setMetaValue(db, DONE, '1')
  } catch (error) {
    log.error('[library-cleanup] 无法完成旧库核对，下次启动重试', error)
  }
}

async function pruneMissingMetadata(db: SqliteDatabase, library: string, recycle: string) {
  const byDirectory = new Map<
    string,
    Array<{ list_root: string; file_path: string; name: string }>
  >()
  for (const table of ['collection_health_probes', 'collection_health_integrity'] as const) {
    byDirectory.clear()
    for (const row of db
      .prepare<{ list_root: string; file_path: string }>(
        `SELECT list_root, file_path FROM ${table}`
      )
      .iterate()) {
      const file = resolveAbsoluteFilePath(row.list_root, row.file_path)
      const rel = path.relative(library, file)
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue
      const dir = path.dirname(file)
      const group = byDirectory.get(dir) || []
      group.push({ ...row, name: path.basename(file) })
      byDirectory.set(dir, group)
    }
    const remove = db.prepare(`DELETE FROM ${table} WHERE list_root=? AND file_path=?`)
    for (const [dir, rows] of byDirectory) {
      const names = await fs.readdir(dir).catch((error) => {
        if (isMissing(error)) return []
        throw error
      })
      const alive = new Set(names.map((name) => name.normalize('NFC').toLowerCase()))
      db.transaction(() => {
        for (const row of rows)
          if (!alive.has(row.name.normalize('NFC').toLowerCase()))
            remove.run(row.list_root, row.file_path)
      })()
    }
  }
  const detach = db.prepare(
    'UPDATE track_version_files SET relative_path=NULL WHERE id=? AND relative_path=?'
  )
  const versions = db
    .prepare<{ id: string; relative_path: string }>(
      'SELECT id, relative_path FROM track_version_files WHERE relative_path IS NOT NULL'
    )
    .all()
  for (const row of versions) {
    const file = path.resolve(library, row.relative_path.replace(/\\/g, '/'))
    if (mainFilePathKey(path.dirname(file)) !== mainFilePathKey(recycle)) continue
    try {
      await fs.lstat(file)
    } catch (error) {
      if (!isMissing(error)) throw error
      detach.run(row.id, row.relative_path)
    }
  }
}

async function cleanDownloadBackups(
  db: SqliteDatabase,
  directory: string,
  protects: (file: string) => Promise<boolean>,
  run: (action: () => Promise<void>) => Promise<void>
) {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    const match = entry.isFile() && backupName.exec(entry.name)
    const file = path.join(directory, entry.name)
    if (!match || (await protects(file))) continue
    await run(async () => {
      const final = path.join(directory, match[1] + '.' + match[2])
      const known = db
        .prepare<{ size_bytes: number }>(
          `SELECT size_bytes FROM netease_file
        WHERE song_id = ? AND frkb_file_path_key(list_root) = frkb_file_path_key(?)
        AND frkb_file_path_key(file_path) = frkb_file_path_key(?)`
        )
        .get(match[1], path.dirname(directory), toRelativeStorePath(final))
      if (!known?.size_bytes) return
      const stat = await fs.lstat(final).catch((error) => {
        if (isMissing(error)) return null
        throw error
      })
      if (stat?.isFile() && stat.size === known.size_bytes) await fs.unlink(file)
      else if (
        !stat &&
        entries.filter((e) => {
          const other = backupName.exec(e.name)
          return other && other[1] === match[1] && other[2] === match[2]
        }).length === 1 &&
        (await fs.stat(file)).size === known.size_bytes
      ) {
        // 替换中断且正式文件缺失时，备份是唯一可验证的原件。
        await fs.rename(file, final)
      }
    })
  }
}
