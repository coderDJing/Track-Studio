import { mapUsbFiles, reportUsbProgress } from './usbProgress'
import type { UsbCountedStage } from '../../../shared/pioneerUsbSync'
import { randomUUID, createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { readPioneerUsbUuid } from './usbIdentity'
import {
  assertUsbFileContainment,
  commitUsbFiles,
  journalFolder,
  optionalUsbFileHash,
  resolveUsbFile,
  syncUsbFile,
  usbFileHash,
  usbRelativePath,
  UsbMediaRolledBack,
  validateMediaEntries,
  type UsbReplacement
} from './usbWriteFiles'
import type { UsbSyncReport } from '../../../shared/pioneerUsbSync'

type Proof = { relative: string; before: string | null; after: string | null; changed: boolean }
type Operation = {
  id: string
  uuid: string
  entries: Proof[]
  mediaRepair?: boolean
  undoable: boolean
  mode: 'save' | 'restore' | 'undo'
}
type Receipt = { id: string; outcome: 'saved' | 'restored'; undoable: boolean; completed: number }
type Save = {
  root: string
  expected: Map<string, string | null>
  replacements: UsbReplacement[]
  deletions: string[]
  undoable?: boolean
  dependencies?: ReadonlySet<string>
  beforePublish?: () => Promise<void>
}
type Pending = {
  root: string
  operation: Operation
  folder: string
  map: Map<string, string | null>
  atStart: boolean
  atEnd: boolean
  revision: string
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
async function persist(file: string, data: unknown) {
  const temp = file + '.' + randomUUID()
  await fs.writeFile(temp, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
  await syncUsbFile(temp)
  await fs.rename(temp, file)
}
async function read<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}
const issue = '原盘或本机备份已变化，无法自动恢复。已保留备份和中断记录'
const localFile = (folder: string, side: 'before' | 'after', index: number) =>
  path.join(folder, side + '-' + index)
const checkedCopy = async (from: string, to: string, expected: string) => {
  await fs.copyFile(from, to)
  await syncUsbFile(to)
  if ((await usbFileHash(to)) !== expected) throw new Error(issue)
}

export type UsbSyncProof = { file: string; digest: string }
export class UsbRecoveryStore {
  async checkpoint(root: string): Promise<UsbSyncProof | undefined> {
    const uuid = await readPioneerUsbUuid(root)
    if (!uuid) return
    const prior = await read<{ digest: string }>(path.join(this.directory(uuid), 'sync.json'))
    if (!prior) return
    if (!/^[a-f0-9]{64}$/.test(prior.digest)) throw new Error(issue)
    return { digest: prior.digest, file: path.join(this.directory(uuid), prior.digest + '.db') }
  }
  async rememberSync(root: string, digest: string, expectedUuid: string) {
    const previous = await this.checkpoint(root)
    if (previous?.digest === digest) return
    const uuid = await readPioneerUsbUuid(root)
    if (!uuid || uuid !== expectedUuid || !/^[a-f0-9]{64}$/.test(digest)) throw new Error(issue)
    const directory = this.directory(uuid)
    await fs.mkdir(directory, { recursive: true, mode: 0o700 })
    const temp = path.join(directory, randomUUID() + '.tmp')
    try {
      const source = path.join(root, 'PIONEER', 'rekordbox', 'exportSyncCore.db')
      await assertUsbFileContainment(root, source)
      await checkedCopy(source, temp, digest)
      if ((await readPioneerUsbUuid(root)) !== uuid) throw new Error(issue)
      await fs.rename(temp, path.join(directory, digest + '.db'))
      await persist(path.join(directory, 'sync.json'), { digest })
      if (previous) await fs.rm(previous.file, { force: true })
    } finally {
      await fs.rm(temp, { force: true })
    }
  }

  constructor(private readonly storage: string) {}
  /** Completed operations are local, never part of free space on the stick. */
  cleanupDirectory(uuid: string) {
    return this.directory(uuid)
  }
  private directory(uuid: string) {
    return path.join(this.storage, hash(uuid))
  }
  private folder(uuid: string, id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error(issue)
    return path.join(this.directory(uuid), id)
  }
  private async pending(uuid: string) {
    const pending = await read<{ id: string; digest: string; mode: Operation['mode'] }>(
      path.join(this.directory(uuid), 'pending.json')
    )
    if (!pending) return
    const file = path.join(this.folder(uuid, pending.id), 'manifest.json')
    if ((await usbFileHash(file)) !== pending.digest) throw new Error(issue)
    const data = await read<Operation>(file)
    if (!data || data.id !== pending.id || data.uuid !== uuid) throw new Error(issue)
    return { ...data, mode: pending.mode }
  }
  private async activate(operation: Operation) {
    const { uuid, id } = operation
    const file = path.join(this.folder(uuid, id), 'manifest.json')
    if (operation.mode === 'save') await persist(file, operation)
    await persist(path.join(this.directory(uuid), 'pending.json'), {
      id,
      digest: await usbFileHash(file),
      mode: operation.mode
    })
  }
  private async verify(
    root: string,
    operation: Operation,
    stage: UsbCountedStage = 'recovery'
  ): Promise<Pending> {
    const { uuid, id, entries } = operation
    if (!uuid || (await readPioneerUsbUuid(root)) !== uuid) throw new Error(issue)
    const folder = this.folder(uuid, id)
    let atStart = true,
      atEnd = true
    const verified = await mapUsbFiles(
      entries,
      stage,
      async (item, index) => {
        const file = resolveUsbFile(root, item.relative)
        await assertUsbFileContainment(root, file)
        const current = await optionalUsbFileHash(file)
        if (current !== item.before && current !== item.after) throw new Error(issue)
        if (current !== item.before) atStart = false
        if (current !== item.after) atEnd = false
        if (item.changed) {
          for (const side of ['before', 'after'] as const) {
            if (
              item[side] !== null &&
              (await optionalUsbFileHash(localFile(folder, side, index))) !== item[side]
            )
              throw new Error(issue)
          }
        }
        return [file, current] as const
      },
      2
    )
    const map = new Map(verified)
    const revision = hash(JSON.stringify([id, operation.mode, ...map.values()]))
    return { root, operation, folder, map, atStart, atEnd, revision }
  }
  private async settle(check: Pending, outcome: Receipt['outcome']) {
    const {
      operation: { id, uuid, undoable },
      folder,
      atStart,
      atEnd
    } = check
    if (outcome === 'saved' ? !atEnd : !atStart) throw new Error(issue)
    const directory = this.directory(uuid)
    if (check.operation.mediaRepair) {
      // Repairs never change the catalogs. Keep the user's existing sync
      // checkpoint and undo receipt. Release both temporary audio copies.
      await fs.unlink(path.join(directory, 'pending.json'))
      await fs.rm(folder, { recursive: true, force: true }).catch(() => undefined)
      return
    }
    const snapshot = Array.from(check.map.entries()).find(
      ([file]) => path.basename(file) === 'exportSyncCore.db'
    )
    if (snapshot) {
      const digest = snapshot[1]
      if (digest && outcome === 'saved') await this.rememberSync(check.root, digest, uuid)
      if (!digest && outcome === 'restored') {
        const prior = await this.checkpoint(check.root)
        await fs.rm(path.join(directory, 'sync.json'), { force: true })
        if (prior) await fs.rm(prior.file, { force: true })
      }
    }
    const file = path.join(directory, 'receipt.json')
    const previous = await read<Receipt>(file)
    const retain = undoable && outcome === 'saved'
    const receipt: Receipt = { id, outcome, undoable: retain, completed: Date.now() }
    await persist(path.join(directory, 'receipt-' + id + '.json'), receipt)
    await persist(file, receipt)
    await fs.unlink(path.join(directory, 'pending.json'))
    if (outcome === 'restored')
      await fs.rm(folder, { recursive: true, force: true }).catch(() => undefined)
    if (previous && previous.id !== id)
      await fs
        .rm(this.folder(uuid, previous.id), { recursive: true, force: true })
        .catch(() => undefined)
  }
  async hasPending(root: string) {
    const uuid = await readPioneerUsbUuid(root)
    return !!uuid && !!(await this.pending(uuid))
  }
  async guard(root: string) {
    const uuid = await readPioneerUsbUuid(root)
    if (!uuid) throw new Error('请重新连接并识别此 U 盘，设备身份未保存')
    if (await this.pending(uuid)) throw new Error('此盘有未完成的保存，请在 U 盘菜单核对后继续')
    return uuid
  }
  private readonly activeRoots = new Set<string>()
  isWriting(root: string) {
    return this.activeRoots.has(path.resolve(root))
  }
  private async publishing(root: string, task: () => Promise<void>) {
    const key = path.resolve(root)
    if (this.activeRoots.has(key)) throw new Error('此 U 盘正在保存')
    this.activeRoots.add(key)
    try {
      await task()
    } finally {
      this.activeRoots.delete(key)
    }
  }
  commit(save: Save) {
    return this.publishing(save.root, () => this.commitFiles(save))
  }
  private async commitFiles(save: Save) {
    const { root, expected, replacements, deletions } = save
    const uuid = await this.guard(root)
    const id = randomUUID(),
      folder = this.folder(uuid, id)
    await fs.mkdir(folder, { recursive: true, mode: 0o700 })
    const changed = new Map<string, string | null>(replacements.map((r) => [r.target, r.staged]))
    for (const file of deletions) changed.set(file, null)
    const entries: Proof[] = new Array(expected.size)
    const operation: Operation = { id, uuid, entries, undoable: !!save.undoable, mode: 'save' }
    if (replacements.some((entry) => entry.mediaRepair)) operation.mediaRepair = true
    try {
      await mapUsbFiles(
        [...expected],
        'backup',
        async ([target, before], index) => {
          const relative = usbRelativePath(root, target)
          await assertUsbFileContainment(root, target)
          if ((await optionalUsbFileHash(target)) !== before)
            throw new Error('备份前设备文件已变化')
          const staged = changed.get(target)
          const after =
            staged === undefined ? before : staged === null ? null : await usbFileHash(staged)
          if (staged !== undefined) {
            if (before) await checkedCopy(target, localFile(folder, 'before', index), before)
            if (staged && after) await checkedCopy(staged, localFile(folder, 'after', index), after)
          }
          entries[index] = { relative, before, after, changed: staged !== undefined }
        },
        2
      )
      if (entries.filter((e) => e.changed).length !== changed.size)
        throw new Error('写入目标缺少校验依据')
      if ((await this.guard(root)) !== uuid) throw new Error(issue)
      await this.activate(operation)
    } catch (error) {
      await fs.rm(folder, { recursive: true, force: true })
      throw error
    }
    try {
      await commitUsbFiles(
        root,
        replacements,
        deletions,
        expected,
        false,
        id,
        save.dependencies,
        save.beforePublish
      )
      await this.settle(await this.verify(root, operation, 'readback'), 'saved')
    } catch (error) {
      // An unrelated file may now exist at a target we never created. A live
      // rollback verified our own changes and left that file untouched.
      if (
        error instanceof UsbMediaRolledBack &&
        (await readPioneerUsbUuid(root)) === uuid &&
        (await this.pending(uuid))?.id === id
      ) {
        await fs.unlink(path.join(this.directory(uuid), 'pending.json'))
        await fs.rm(folder, { recursive: true, force: true }).catch(() => undefined)
        throw error
      }
      // A matching end state with an unfinished on-device journal still
      // needs reconciliation. Keep the local copies and pending operation.
      const unresolved =
        operation.mediaRepair &&
        (await fs.lstat(journalFolder(root)).then(
          () => true,
          (e: NodeJS.ErrnoException) => e.code !== 'ENOENT'
        ))
      const check = unresolved
        ? undefined
        : await this.verify(root, operation).catch(() => undefined)
      if (check?.atEnd) {
        await this.settle(check, 'saved')
        return
      }
      if (check?.atStart) {
        await this.settle(check, 'restored')
        throw error
      }
      throw new Error(
        '保存结果待核对，请在本机重新连接原盘并处理，暂勿用于其他设备。' + String(error),
        { cause: error }
      )
    }
  }
  private async undoCandidate(root: string, uuid: string) {
    const receipt = await read<Receipt>(path.join(this.directory(uuid), 'receipt.json'))
    if (!receipt?.undoable) return
    const operation = await read<Operation>(
      path.join(this.folder(uuid, receipt.id), 'manifest.json')
    )
    if (!operation || operation.id !== receipt.id || operation.uuid !== uuid || !operation.undoable)
      return
    const result = await this.verify(root, operation, 'undoCheck')
    if (result.atEnd) return result
  }
  async status(root: string, includeUndo = true): Promise<UsbSyncReport | undefined> {
    const uuid = await readPioneerUsbUuid(root)
    if (!uuid) return
    const pending = await this.pending(uuid)
    const summary = { conflicts: [], tracks: 0, playlists: 0 }
    if (pending) {
      try {
        const check = await this.verify(root, pending)
        return {
          ...summary,
          state: 'interrupted',
          operationId: pending.id,
          revision: check.revision,
          actions:
            pending.mode !== 'save'
              ? ['restore']
              : check.atEnd
                ? ['continue']
                : ['continue', 'restore']
        }
      } catch (error) {
        return {
          ...summary,
          state: 'interrupted',
          operationId: pending.id,
          revision: '',
          actions: [],
          detail: error instanceof Error ? error.message : String(error)
        }
      }
    }
    if (includeUndo) {
      const undo = await this.undoCandidate(root, uuid).catch(() => undefined)
      if (undo)
        return {
          ...summary,
          state: 'unified',
          operationId: undo.operation.id,
          revision: undo.revision,
          actions: ['undo']
        }
    }
  }
  resolve(root: string, action: 'undo' | 'continue' | 'restore', revision: string) {
    return this.publishing(root, () => this.resolveFiles(root, action, revision))
  }
  private async resolveFiles(
    root: string,
    action: 'undo' | 'continue' | 'restore',
    revision: string
  ) {
    const uuid = await readPioneerUsbUuid(root)
    if (!uuid) throw new Error(issue)
    let op = await this.pending(uuid)
    let confirmed: Pending | undefined
    if (action === 'undo') {
      if (op) throw new Error(issue)
      const undo = await this.undoCandidate(root, uuid)
      if (!undo || undo.revision !== revision) throw new Error(issue)
      op = { ...undo.operation, mode: 'undo' }
      await this.activate(op)
    } else {
      if (!op) throw new Error(issue)
      const check = await this.verify(root, op)
      if (
        check.revision !== revision ||
        (action === 'continue' && op.mode !== 'save') ||
        (action === 'restore' && op.mode === 'save' && check.atEnd)
      )
        throw new Error(issue)
      confirmed = check
      if (action === 'restore' && op.mode === 'save') {
        confirmed = undefined
        op = { ...op, mode: 'restore' }
        await this.activate(op)
      }
    }
    const check = confirmed ?? (await this.verify(root, op))
    const directory = journalFolder(root)
    await assertUsbFileContainment(root, directory)
    await assertUsbFileContainment(root, path.join(directory, 'journal.json'))
    const journal = await read<{ operationId?: string }>(path.join(directory, 'journal.json'))
    if (journal && journal.operationId !== op.id) throw new Error(issue)
    const side = action === 'continue' ? 'after' : 'before'
    // Both choices can resume on the next mount. In either direction, restore
    // and verify all missing audio before removing any surviving name.
    await fs.mkdir(directory, { recursive: true })
    const temp = path.join(directory, 'local-' + op.id + '.tmp')
    await assertUsbFileContainment(root, temp)
    const edits = [...op.entries.entries()].filter(([, item]) => item.changed)
    const copies = new Map<Proof, Proof>()
    if (op.mediaRepair) {
      edits.sort(([, a], [, b]) => Number(a.after === null) - Number(b.after === null))
      for (const [oldIndex, newIndex] of validateMediaEntries(edits.map(([, entry]) => entry))) {
        const oldName = edits[oldIndex][1],
          newName = edits[newIndex][1]
        if (side === 'after') copies.set(oldName, newName)
        else copies.set(newName, oldName)
      }
      if (side === 'before') edits.reverse()
    }
    const changes = edits.filter(
      ([, entry]) => check.map.get(resolveUsbFile(root, entry.relative)) !== entry[side]
    )
    let completed = 0
    for (const [index, entry] of changes) {
      reportUsbProgress({ stage: 'restoreFiles', completed: completed++, total: changes.length })
      const target = resolveUsbFile(root, entry.relative)
      const wanted = entry[side]
      await fs.rm(temp, { force: true })
      if (wanted) await checkedCopy(localFile(check.folder, side, index), temp, wanted)
      await assertUsbFileContainment(root, target)
      if (wanted && entry.before === null) {
        // A disconnect can occur before the first audio/analysis subfolder was made.
        await fs.mkdir(path.dirname(target), { recursive: true })
        await assertUsbFileContainment(root, target)
      }
      if (
        (await readPioneerUsbUuid(root)) !== uuid ||
        (await optionalUsbFileHash(target)) !== check.map.get(target)
      )
        throw new Error(issue)
      if (wanted && op.mediaRepair) {
        await fs.copyFile(temp, target, fs.constants.COPYFILE_EXCL)
        await syncUsbFile(target)
        if ((await usbFileHash(target)) !== wanted) throw new Error(issue)
      } else if (wanted) await fs.rename(temp, target)
      else {
        const other = copies.get(entry)
        if (other) {
          const destination = resolveUsbFile(root, other.relative)
          await assertUsbFileContainment(root, destination)
          if ((await usbFileHash(destination)) !== other[side]) throw new Error(issue)
        }
        await fs.unlink(target)
      }
    }
    if (completed) reportUsbProgress({ stage: 'restoreFiles', completed, total: changes.length })
    const verified = await this.verify(root, op, 'readback')
    if (side === 'after' ? !verified.atEnd : !verified.atStart) throw new Error(issue)
    await fs.rm(directory, { recursive: true, force: true })
    await this.settle(verified, side === 'after' ? 'saved' : 'restored')
  }
}
let store: UsbRecoveryStore | undefined
export const configureUsbRecovery = (directory: string) => {
  store = new UsbRecoveryStore(directory)
}
export const usbRecovery = () => store
