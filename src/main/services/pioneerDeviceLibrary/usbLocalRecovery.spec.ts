import { it, expect, afterEach, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { UsbRecoveryStore } from './usbLocalRecovery'
import { optionalUsbFileHash } from './usbWriteFiles'

const temporary: string[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const dir of temporary.splice(0)) await fs.rm(dir, { recursive: true, force: true })
})
async function fixture() {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'ts-usb-recovery-'))
  temporary.push(work)
  const root = path.join(work, 'mount'),
    local = path.join(work, 'local')
  const db = path.join(root, 'PIONEER', 'rekordbox')
  await fs.mkdir(db, { recursive: true })
  await fs.writeFile(path.join(root, '.frkb-usb-id.json'), JSON.stringify({ uuid: randomUUID() }))
  const files = ['export.pdb', 'exportLibrary.db', 'exportSyncCore.db'].map((name) =>
    path.join(db, name)
  )
  const replacements = files.map((target, i) => ({ target, staged: path.join(work, 'stage' + i) }))
  const expected = new Map<string, string | null>()
  for (const [index, { target, staged }] of replacements.entries()) {
    if (index < 2) await fs.writeFile(target, 'old' + index)
    await fs.writeFile(staged, 'new' + index)
    expected.set(target, await optionalUsbFileHash(target))
  }
  const store = new UsbRecoveryStore(local)
  const save = () => store.commit({ root, replacements, deletions: [], expected, undoable: true })
  const disconnect = async (after: number) => {
    const away = path.join(work, 'away')
    const move = fs.rename.bind(fs)
    const spy = vi.spyOn(fs, 'rename').mockImplementation(async (a, b) => {
      await move(a, b)
      if (b === files[after]) {
        expect(store.isWriting(root)).toBe(true)
        await move(root, away)
      }
    })
    await expect(save()).rejects.toThrow('核对')
    spy.mockRestore()
    expect(store.isWriting(root)).toBe(false)
    await move(away, root)
    return new UsbRecoveryStore(local)
  }
  const contents = () =>
    Promise.all(files.map((file) => fs.readFile(file, 'utf8').catch(() => null)))
  return { root, store, save, disconnect, contents, files, local }
}
it('undo rolls back a newly created snapshot after a verified merge', async () => {
  const { root, store, save, contents } = await fixture()
  await save()
  expect(await contents()).toEqual(['new0', 'new1', 'new2'])
  const offer = await store.status(root)
  expect(offer?.actions).toEqual(['undo'])
  await store.resolve(root, 'undo', offer!.revision)
  expect(await contents()).toEqual(['old0', 'old1', null])
  expect(await store.status(root)).toBeUndefined()
})
it.each(['continue', 'restore'] as const)(
  'resumes a partial transaction after a cold start with %s',
  async (action) => {
    const { root, disconnect, contents } = await fixture()
    const store = await disconnect(0)
    expect(await contents()).toEqual(['new0', 'old1', null])
    const offer = await store.status(root)
    expect(offer?.actions).toEqual(['continue', 'restore'])
    await store.resolve(root, action, offer!.revision)
    expect(await contents()).toEqual(
      action === 'continue' ? ['new0', 'new1', 'new2'] : ['old0', 'old1', null]
    )
    expect(await store.hasPending(root)).toBe(false)
  }
)
it('verifies a lost receipt without reapplying the three completed files', async () => {
  const { root, disconnect, files } = await fixture()
  const store = await disconnect(2)
  const offer = await store.status(root)
  expect(offer?.actions).toEqual(['continue'])
  const inode = (await fs.stat(files[0])).ino
  await store.resolve(root, 'continue', offer!.revision)
  expect((await fs.stat(files[0])).ino).toBe(inode)
  expect((await store.status(root))?.operationId).toBe(offer?.operationId)
})
it('protects third-party changes even after the recovery offer was opened', async () => {
  const { root, disconnect, files, contents } = await fixture()
  const store = await disconnect(0)
  const offer = await store.status(root)
  await fs.writeFile(files[1], 'external')
  await expect(store.resolve(root, 'restore', offer!.revision)).rejects.toThrow()
  expect((await store.status(root))?.actions).toEqual([])
  expect(await contents()).toEqual(['new0', 'external', null])
})

it('resumes a second interruption without reversing the restore decision', async () => {
  const { root, disconnect, contents, local, files } = await fixture()
  const store = await disconnect(1)
  const offer = await store.status(root)
  const rename = fs.rename.bind(fs)
  const spy = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
    await rename(from, to)
    if (to === files[0]) await rename(root, root + '-away')
  })
  await expect(store.resolve(root, 'restore', offer!.revision)).rejects.toThrow()
  spy.mockRestore()
  await rename(root + '-away', root)
  const cold = new UsbRecoveryStore(local)
  const next = await cold.status(root)
  expect(next?.actions).toEqual(['restore'])
  await expect(cold.resolve(root, 'continue', next!.revision)).rejects.toThrow()
  await cold.resolve(root, 'restore', next!.revision)
  expect(await contents()).toEqual(['old0', 'old1', null])
})
it('does not offer stale work on a different device mounted at the same path', async () => {
  const { root, disconnect, contents } = await fixture()
  const store = await disconnect(0)
  const offer = await store.status(root)
  await fs.writeFile(path.join(root, '.frkb-usb-id.json'), JSON.stringify({ uuid: randomUUID() }))
  expect(await store.status(root)).toBeUndefined()
  await expect(store.resolve(root, 'continue', offer!.revision)).rejects.toThrow()
  expect(await contents()).toEqual(['new0', 'old1', null])
})
it('refuses damaged local backups before publishing any file', async () => {
  const { root, disconnect, contents, local } = await fixture()
  const store = await disconnect(0)
  const offer = await store.status(root)
  const [folder] = await fs.readdir(local)
  await fs.writeFile(path.join(local, folder, offer!.operationId!, 'after-1'), 'corrupt')
  expect((await store.status(root))?.actions).toEqual([])
  await expect(store.resolve(root, 'continue', offer!.revision)).rejects.toThrow()
  expect(await contents()).toEqual(['new0', 'old1', null])
})
