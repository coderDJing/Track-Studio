import { mapUsbFiles, reportUsbProgress } from './usbProgress'
import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { log } from '../../log'
import { isUsbArtworkTarget } from '../../../shared/pioneerUsbCleanup'

export const usbFileHash = async (filePath: string): Promise<string> => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

export const optionalUsbFileHash = async (filePath: string): Promise<string | null> => {
  try {
    return await usbFileHash(filePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export const usbAnalysisFamily = (base: string) => {
  const stem = base.slice(0, -path.extname(base).length)
  return ['.DAT', '.EXT', '.2EX', '.3EX', '.CUE'].map((extension) => stem + extension)
}

export const usbRelativePath = (root: string, filePath: string): string => {
  const relative = path.relative(root, filePath)
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  )
    throw new Error('文件路径超出 U 盘范围')
  return relative
}

/** Device paths begin with '/' relative to the volume, never a host drive prefix. */
export const resolveUsbFile = (root: string, devicePath: string): string => {
  if (!devicePath || /^[a-z]:/i.test(devicePath) || devicePath.startsWith('\\\\'))
    throw new Error('无效 U 盘文件路径')
  const parts = devicePath.replace(/\\/g, '/').split('/').filter(Boolean)
  if (
    !parts.length ||
    parts.some((part) => part === '.' || part === '..' || part.includes(':') || part.includes('\0'))
  )
    throw new Error('无效 U 盘文件路径')
  const result = path.resolve(root, ...parts)
  usbRelativePath(root, result)
  return result
}

export const assertUsbFileContainment = async (root: string, filePath: string): Promise<void> => {
  usbRelativePath(root, filePath)
  const canonicalRoot = await fs.realpath(root)
  let candidate = filePath
  while (true) {
    try {
      const real = await fs.realpath(candidate)
      const expected = path.resolve(canonicalRoot, path.relative(root, candidate))
      if (path.relative(expected, real)) throw new Error('U 盘写入路径超出设备范围或包含符号链接')
      const stat = await fs.lstat(candidate)
      if (stat.isSymbolicLink()) throw new Error('U 盘写入不支持符号链接')
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = path.dirname(candidate)
      if (parent === candidate) throw new Error('无法校验 U 盘路径', { cause: error })
      candidate = parent
    }
  }
}

export const syncUsbFile = async (filePath: string): Promise<void> => {
  const handle = await fs.open(filePath, 'r+')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

export type UsbReplacement = { target: string; staged: string; mediaRepair?: boolean }
type JournalEntry = { relative: string; before: string | null; after: string | null }
type UsbJournal = {
  operationId?: string
  mediaRepair?: boolean
  version: 1
  status: 'committing' | 'committed'
  entries: JournalEntry[]
}
export const journalFolder = (root: string, engine = false) =>
  path.join(
    root,
    ...(engine ? ['Engine Library', 'Database2'] : ['PIONEER', 'rekordbox']),
    '.frkb-write-transaction'
  )

const writeJournal = async (directory: string, journal: UsbJournal): Promise<void> => {
  const temporary = path.join(directory, 'journal.next.json')
  await fs.writeFile(temporary, JSON.stringify(journal), { flag: 'w' })
  await syncUsbFile(temporary)
  await fs.rename(temporary, path.join(directory, 'journal.json'))
}

// Recovery may remove a newly published file only in these exact device namespaces.
const isNewUsbFile = (relative: string) => {
  const name = relative.replace(/\\/g, '/')
  return (
    /^PIONEER\/rekordbox\/export(?:\.pdb|Ext\.pdb|Library\.db|SyncCore\.db)(?:-wal|-shm|-journal)?$/.test(
      name
    ) ||
    /^PIONEER\/USBANLZ\/P[0-9a-f]{3}\/[0-9a-f]{8}\/ANLZ\d{4}\.(DAT|EXT|2EX)$/i.test(name) ||
    /^PIONEER\/Artwork\/\d{5}\/[abc]\d+(_m)?\.jpg$/.test(name) ||
    /^Contents\/[^/:]+\/[^/:]+\/[^/:]+\.(mp3|flac|wav)$/i.test(name)
  )
}

// A repair transaction may only add missing standard covers, or move the
// identical bytes of an audio file within its original folder. Do not extend
// the namespaces accepted by ordinary import or recovery journals.
export function isRepairAudioPath(relative: string) {
  const name = relative.replace(/\\/g, '/')
  return (
    /^Contents\/(?:[^/]+\/)*[^/]+\.(?:mp3|flac|wav|aiff?|m4a|mp4)$/i.test(name) &&
    !name
      .split('/')
      .some((part) =>
        /^\.|[. ]$|[<>:"|?*\x00-\x1f\ufffd]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)
      )
  )
}

export function validateMediaEntries(entries: JournalEntry[]) {
  const added = new Map<string, number>()
  const destinations = new Map<number, number>()
  const invalid = '资源修复计划包含无关文件或未配对的音频'
  for (const [index, { relative, before, after }] of entries.entries()) {
    if ((before === null) === (after === null)) throw new Error(invalid)
    const name = relative.replace(/\\/g, '/')
    if (before === null && isUsbArtworkTarget(name.replace(/_m\.jpg$/i, '.jpg'))) continue
    if (!isRepairAudioPath(name)) throw new Error(invalid)
    const key = JSON.stringify([
      path.posix.dirname(name),
      path.posix.extname(name).toLowerCase(),
      before ?? after
    ])
    if (before === null) {
      if (added.has(key)) throw new Error(invalid)
      added.set(key, index)
    } else {
      const destination = added.get(key)
      if (destination === undefined) throw new Error(invalid)
      destinations.set(index, destination)
      added.delete(key)
    }
  }
  if (added.size) throw new Error(invalid)
  return destinations
}

const readJournal = (value: unknown): UsbJournal => {
  if (!value || typeof value !== 'object') throw new Error('U 盘恢复记录无效')
  const data = value as Record<string, unknown>
  if (
    data.version !== 1 ||
    !['committing', 'committed'].includes(String(data.status)) ||
    !Array.isArray(data.entries)
  )
    throw new Error('U 盘恢复记录无效')
  const entries = data.entries.map((value): JournalEntry => {
    if (!value || typeof value !== 'object') throw new Error('U 盘恢复条目无效')
    const item = value as Record<string, unknown>
    if (
      typeof item.relative !== 'string' ||
      (item.before === null
        ? (data.mediaRepair !== true && !isNewUsbFile(item.relative)) || item.after === null
        : typeof item.before !== 'string' || !/^[a-f0-9]{64}$/.test(item.before)) ||
      (item.after !== null &&
        (typeof item.after !== 'string' || !/^[a-f0-9]{64}$/.test(item.after)))
    )
      throw new Error('U 盘恢复条目无效')
    return {
      relative: item.relative,
      before: item.before === null ? null : String(item.before),
      after: item.after
    }
  })
  if (new Set(entries.map((item) => item.relative.toLowerCase())).size !== entries.length)
    throw new Error('恢复记录包含重复路径')
  if (data.mediaRepair === true) validateMediaEntries(entries)
  return {
    version: 1,
    status: data.status as UsbJournal['status'],
    entries,
    mediaRepair: data.mediaRepair === true,
    operationId: typeof data.operationId === 'string' ? data.operationId : undefined
  }
}

// On a live failure, hashes alone cannot tell us who created a colliding
// file. Roll back only the entries this attempt actually published.
type ActiveRepair = { operationId?: string; entries: JournalEntry[]; touched: Set<number> }
export class UsbMediaRolledBack extends Error {}

export async function recoverUsbWrite(root: string, engine = false): Promise<void> {
  await restoreJournal(root, engine)
}

async function restoreJournal(root: string, engine: boolean, repair?: ActiveRepair) {
  const directory = journalFolder(root, engine)
  await assertUsbFileContainment(root, directory)
  try {
    await fs.access(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  let journal: UsbJournal
  try {
    journal = readJournal(
      JSON.parse(await fs.readFile(path.join(directory, 'journal.json'), 'utf8'))
    )
  } catch (error) {
    // Staging before a journal is durable never touches library files. Require explicit inspection
    // if a malformed journal exists rather than guessing whether the operation was started.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    await fs.rm(directory, { recursive: true, maxRetries: 3, retryDelay: 100 })
    return
  }
  if (
    repair &&
    (!journal.mediaRepair ||
      journal.operationId !== repair.operationId ||
      journal.status !== 'committing' ||
      JSON.stringify(journal.entries) !== JSON.stringify(repair.entries))
  )
    throw new Error('设备上的修复记录已变化，无法撤回')
  // Restore the old audio names before removing any new copies.
  const indexes = journal.entries.map((_, i) => i).filter((i) => !repair || repair.touched.has(i))
  if (journal.mediaRepair) indexes.reverse()
  // Even a name that we never removed can disappear in another application
  // while its copy is being published. Do not delete the last correct copy.
  const sources = new Map<number, JournalEntry>()
  if (journal.mediaRepair && journal.status === 'committing') {
    for (const [source, destination] of validateMediaEntries(journal.entries))
      sources.set(destination, journal.entries[source])
  }
  // Validate every path and hash before restoring even one file.
  for (const index of indexes) {
    const entry = journal.entries[index]
    const target = resolveUsbFile(root, entry.relative)
    if (usbRelativePath(root, target).replace(/\\/g, '/') !== entry.relative.replace(/\\/g, '/'))
      throw new Error('恢复路径不规范')
    await assertUsbFileContainment(root, target)
    if (journal.status === 'committing' && entry.before !== null) {
      const backup = path.join(directory, 'before', String(index))
      await assertUsbFileContainment(root, backup)
      if ((await usbFileHash(backup)) !== entry.before) throw new Error('U 盘恢复备份校验失败')
    }
    const current = await optionalUsbFileHash(target)
    if (current !== null && current !== entry.before && current !== entry.after)
      throw new Error('U 盘文件在写入后被其他程序修改，无法自动恢复')
    if (journal.status === 'committed' && current !== entry.after)
      throw new Error('已提交的 U 盘文件发生变化，保留恢复记录供检查')
  }
  if (journal.status === 'committing') {
    for (const index of indexes) {
      const target = resolveUsbFile(root, journal.entries[index].relative)
      const entry = journal.entries[index]
      const current = await optionalUsbFileHash(target)
      if (current === entry.before) continue
      if (current !== null && current !== entry.after) throw new Error('恢复期间设备文件被修改')
      if (entry.before === null) {
        const source = sources.get(index)
        if (source) {
          const original = resolveUsbFile(root, source.relative)
          await assertUsbFileContainment(root, original)
          if ((await optionalUsbFileHash(original)) !== source.before)
            throw new Error('原音频已变化，保留修复副本供核对')
        }
        await fs.unlink(target)
        continue
      }
      const temporary = path.join(directory, 'restore.tmp')
      await fs.copyFile(path.join(directory, 'before', String(index)), temporary)
      await syncUsbFile(temporary)
      if ((await usbFileHash(temporary)) !== entry.before) throw new Error('恢复副本校验失败')
      if (journal.mediaRepair) {
        await fs.copyFile(temporary, target, fs.constants.COPYFILE_EXCL)
        await syncUsbFile(target)
        if ((await usbFileHash(target)) !== entry.before) throw new Error('原音频恢复校验失败')
      } else await fs.rename(temporary, target)
    }
  }
  for (const index of indexes) {
    const entry = journal.entries[index]
    if (
      (await optionalUsbFileHash(resolveUsbFile(root, entry.relative))) !==
      (journal.status === 'committed' ? entry.after : entry.before)
    )
      throw new Error('恢复后文件校验失败')
  }
  await fs.rm(directory, { recursive: true, maxRetries: 3, retryDelay: 100 })
  return true
}

export const commitUsbFiles = async (
  root: string,
  replacements: UsbReplacement[],
  deletions: string[],
  expected: Map<string, string | null>,
  engine = false,
  operationId?: string,
  checkedDependencies?: ReadonlySet<string>,
  beforePublish?: () => Promise<void>
): Promise<void> => {
  const directory = journalFolder(root, engine)
  await assertUsbFileContainment(root, directory)
  for (const [target, hash] of expected) {
    // The recovery store just verified these dependencies while building the
    // manifest. Never skip the final check after the durable journal below.
    if (checkedDependencies?.has(target)) continue
    await assertUsbFileContainment(root, target)
    if ((await optionalUsbFileHash(target)) !== hash)
      throw new Error('U 盘内容在预览后发生变化，请重新预览')
  }
  const targets = [...replacements.map((item) => item.target), ...deletions]
  const mediaRepair = replacements.some((item) => item.mediaRepair) || undefined
  if (mediaRepair && (engine || replacements.some((item) => !item.mediaRepair)))
    throw new Error('资源修复不能与其他写入混合提交')
  if (new Set(targets.map((item) => item.toLowerCase())).size !== targets.length)
    throw new Error('写入计划包含重复文件')
  await fs.mkdir(directory, { recursive: false })
  let activeRepair: ActiveRepair | undefined
  try {
    await fs.mkdir(path.join(directory, 'before'))
    await fs.mkdir(path.join(directory, 'after'))
    const entries: JournalEntry[] = []
    for (let index = 0; index < targets.length; index++) {
      const target = targets[index]
      const before = expected.get(target)
      if (
        before === undefined ||
        (before === null &&
          (index >= replacements.length ||
            (!mediaRepair && !isNewUsbFile(usbRelativePath(root, target)))))
      )
        throw new Error('写入目标缺少原始文件校验')
      if (before !== null) {
        const backup = path.join(directory, 'before', String(index))
        await fs.copyFile(target, backup)
        await syncUsbFile(backup)
        if ((await usbFileHash(backup)) !== before) throw new Error('备份期间 U 盘文件发生变化')
      }
      let after: string | null = null
      if (index < replacements.length) {
        const destination = path.join(directory, 'after', String(index))
        await fs.copyFile(replacements[index].staged, destination)
        await syncUsbFile(destination)
        after = await usbFileHash(destination)
        if (after !== (await usbFileHash(replacements[index].staged)))
          throw new Error('设备暂存副本校验失败')
      }
      entries.push({ relative: usbRelativePath(root, target), before, after })
    }
    const destinations = mediaRepair ? validateMediaEntries(entries) : undefined
    await writeJournal(directory, {
      operationId,
      mediaRepair,
      version: 1,
      status: 'committing',
      entries
    })
    if (mediaRepair) activeRepair = { operationId, entries, touched: new Set() }
    // Recheck after all backups, immediately before modifying the first library file.
    await mapUsbFiles(
      [...expected],
      'precommit',
      async ([target, hash]) => {
        await assertUsbFileContainment(root, target)
        if ((await optionalUsbFileHash(target)) !== hash) throw new Error('提交前 U 盘内容发生变化')
      },
      2
    )
    await beforePublish?.()
    reportUsbProgress({ stage: 'publish', completed: 0, total: targets.length })
    for (const [index, target] of targets.entries()) {
      if (entries[index].before === null) {
        await assertUsbFileContainment(root, target)
        await fs.mkdir(path.dirname(target), { recursive: true })
        await assertUsbFileContainment(root, target)
        if ((await optionalUsbFileHash(target)) !== null)
          throw new Error('新建文件已被占用，请重新预览')
      }
      if (mediaRepair && index < replacements.length) {
        // Never let rename() replace a file that appeared after the absence
        // check. Verify the new bytes before removing any old audio name.
        await fs.copyFile(
          path.join(directory, 'after', String(index)),
          target,
          fs.constants.COPYFILE_EXCL
        )
        activeRepair!.touched.add(index)
        await syncUsbFile(target)
        if ((await usbFileHash(target)) !== entries[index].after)
          throw new Error('新建资源校验失败')
      } else if (mediaRepair) {
        await assertUsbFileContainment(root, target)
        if ((await usbFileHash(target)) !== entries[index].before)
          throw new Error('原音频在修复期间发生变化')
        const destination = destinations?.get(index)
        if (destination === undefined) throw new Error('未找到恢复的音频')
        await assertUsbFileContainment(root, targets[destination])
        if ((await usbFileHash(targets[destination])) !== entries[index].before)
          throw new Error('修复后的音频在写入期间发生变化')
        activeRepair!.touched.add(index)
        await fs.unlink(target)
      } else if (index < replacements.length)
        await fs.rename(path.join(directory, 'after', String(index)), target)
      else await fs.unlink(target)
      reportUsbProgress({ stage: 'publish', completed: index + 1, total: targets.length })
    }
    for (const [index, entry] of entries.entries()) {
      if ((await optionalUsbFileHash(targets[index])) !== entry.after)
        throw new Error('设备写入后读回校验失败')
    }
    await writeJournal(directory, {
      operationId,
      mediaRepair,
      version: 1,
      status: 'committed',
      entries
    })
    // A durable committed journal means the operation succeeded. Cleanup errors
    // must not report a failed write or trigger an impossible rollback afterwards.
    try {
      await fs.rm(directory, { recursive: true, maxRetries: 3, retryDelay: 100 })
    } catch (error) {
      log.error('[pioneer-usb-write] committed backup cleanup failed', { root, error })
    }
  } catch (error) {
    let restored: boolean
    try {
      restored = !!(await restoreJournal(root, engine, activeRepair))
    } catch (recoveryError) {
      throw new Error(
        `U 盘写入失败，恢复未完成：${String(recoveryError)}；请重新连接此 U 盘后重试。原始错误：${String(error)}`,
        { cause: recoveryError }
      )
    }
    if (restored && activeRepair)
      throw new UsbMediaRolledBack(error instanceof Error ? error.message : String(error), {
        cause: error
      })
    throw error
  }
}
