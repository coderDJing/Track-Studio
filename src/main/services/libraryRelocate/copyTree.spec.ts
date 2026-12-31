import { afterEach, describe, expect, it, vi } from 'vitest'
import fsExtra from 'fs-extra'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { copyLibraryTree, removeRelocateDirectory, verifyLibraryTree } from './copyTree'
import { collectLibraryInventory } from './inventory'
import { toRelativePathKey } from './paths'
import { LIBRARY_RELOCATE_DEST_MARKER } from './types'

const tempRoots: string[] = []

const makeDir = async (name: string): Promise<string> => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), `frkb-relocate-copy-${name}-`))
  tempRoots.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(
    tempRoots.splice(0).map(async (root) => {
      await fs.rm(root, { recursive: true, force: true })
    })
  )
})

describe('copyLibraryTree', () => {
  it.runIf(process.platform === 'darwin')(
    '跨卷核对组合和分解形式的目录、音频、空歌单，仍拒绝同大小的内容变化',
    async () => {
      const sourcePath = await makeDir('apfs')
      const destPath = await makeDir('exfat')
      const folder = 'Café'
      const files = ['journée.mp3', 'RÜFÜS.flac', '아이릿.wav']
      for (const root of [sourcePath, destPath]) {
        const form = root === sourcePath ? 'NFC' : 'NFD'
        const dir = path.join(root, folder.normalize(form))
        await fs.mkdir(path.join(dir, '空歌单 한글'.normalize(form)), { recursive: true })
        for (const file of files) await fs.writeFile(path.join(dir, file.normalize(form)), file)
      }
      const verified = await verifyLibraryTree({ sourcePath, destPath })
      expect(verified.size).toBe(files.length)
      for (const file of files) {
        const key = toRelativePathKey(sourcePath, path.join(sourcePath, folder, file))
        expect(verified.get(key)?.dest.relativePath.normalize('NFC')).toBe(path.join(folder, file))
      }
      const changed = path.join(destPath, folder, files[0]).normalize('NFD')
      await fs.writeFile(changed, 'Journée.mp3')
      await expect(verifyLibraryTree({ sourcePath, destPath })).rejects.toMatchObject({
        code: 'VERIFY_FAILED'
      })
    }
  )

  it.runIf(process.platform === 'darwin')(
    '清理时使用实际写入的文件名，最后删除归属标记且不跟随符号链接',
    async () => {
      const root = await makeDir('cleanup')
      const other = path.join(await makeDir('other'), 'keep')
      await fs.writeFile(other, 'outside')
      await fs.symlink(other, path.join(root, 'link'))
      const original = 'journée.mp3'
      const decomposed = '한글.wav'.normalize('NFD')
      const names = [LIBRARY_RELOCATE_DEST_MARKER, original, decomposed]
      for (const name of names) await fs.writeFile(path.join(root, name), 'test')
      const listed = [LIBRARY_RELOCATE_DEST_MARKER, original.normalize('NFD'), decomposed, 'link']
      const directoryReader: { readdir(dir: string): Promise<string[]> } = fsExtra
      const read = vi.spyOn(directoryReader, 'readdir').mockResolvedValueOnce(listed)
      const unlink = vi.spyOn(fsExtra, 'unlink')
      try {
        await removeRelocateDirectory(root)
        expect(unlink).toHaveBeenCalledWith(path.join(root, original))
        expect(unlink).toHaveBeenCalledWith(path.join(root, decomposed))
        expect(unlink).toHaveBeenLastCalledWith(path.join(root, LIBRARY_RELOCATE_DEST_MARKER))
        expect(await fs.readFile(other, 'utf8')).toBe('outside')
        await expect(fs.stat(root)).rejects.toMatchObject({ code: 'ENOENT' })
      } finally {
        read.mockRestore()
        unlink.mockRestore()
      }
    }
  )

  it('扫描缓存轮换不影响复制与续传，SET 托管音频、恢复文件和普通同名目录仍要校验', async () => {
    const sourcePath = await makeDir('source')
    const destPath = path.join(await makeDir('target'), 'Lib')
    const paths = { sourcePath, destPath }
    const cache = path.join(sourcePath, '.set-sync-cache')
    const scan = path.join(cache, 'scan-oFcLUH')
    await fs.mkdir(scan, { recursive: true })
    await fs.writeFile(path.join(scan, 'metadata'), 'temporary')
    await fs.writeFile(path.join(cache, 'sync.lock'), '')
    const currentScan = path.join(cache, 'scan-11111111-1111-4111-8111-111111111111')
    await fs.mkdir(currentScan)
    await fs.writeFile(path.join(currentScan, 'manifest.json'), 'temporary')
    const keep = [
      'library/SetLibrary/__set_custody__/song.wav',
      'library/.set-sync-cache/scan-oFcLUH/song.wav',
      '.set-sync-cache/downloads-v1/account/partial',
      '.set-sync-cache/tree-journal.json',
      '.set-sync-cache/tree-previous/.frkb.uuid'
    ]
    for (const file of keep) {
      await fs.mkdir(path.dirname(path.join(sourcePath, file)), { recursive: true })
      await fs.writeFile(path.join(sourcePath, file), 'keep')
    }
    const emptyPlaylist = 'library/SetLibrary/Friday'
    await fs.mkdir(path.join(sourcePath, emptyPlaylist))
    const inventory = await collectLibraryInventory(sourcePath)
    expect(inventory.files).toHaveLength(keep.length)
    expect(inventory.totalBytes).toBe(4 * keep.length)
    await fs.rm(scan, { recursive: true })
    await copyLibraryTree({ ...paths, inventory })
    await fs.rmdir(path.join(destPath, emptyPlaylist))
    await expect(verifyLibraryTree(paths)).rejects.toMatchObject({ code: 'VERIFY_FAILED' })
    await fs.mkdir(path.join(destPath, '.set-sync-cache', 'scan-old123'))
    await fs.writeFile(path.join(destPath, '.set-sync-cache', 'scan-old123', 'partial'), 'old')
    await copyLibraryTree(paths)
    await verifyLibraryTree(paths)
    for (const file of keep) {
      expect(await fs.readFile(path.join(destPath, file), 'utf8')).toBe('keep')
    }
    await fs.writeFile(path.join(destPath, keep[0]), 'oops')
    await expect(verifyLibraryTree(paths)).rejects.toMatchObject({ code: 'VERIFY_FAILED' })
  })

  it('识别文件、目录和移动标记配对的 AppleDouble，保留普通 ._ 文件并拒绝多余文件', async () => {
    const sourcePath = await makeDir('source')
    const destPath = path.join(await makeDir('target'), 'Lib')
    const paths = { sourcePath, destPath }
    await fs.mkdir(path.join(sourcePath, 'library'))
    await fs.writeFile(path.join(sourcePath, 'library', 'track.wav'), 'audio')
    await fs.writeFile(path.join(sourcePath, 'notes'), 'notes')
    await fs.writeFile(path.join(sourcePath, '._notes'), 'user')
    await copyLibraryTree(paths)
    const metadata = Buffer.alloc(4096)
    metadata.writeUInt32BE(0x00051607, 0)
    metadata.writeUInt32BE(0x00020000, 4)
    metadata.writeUInt16BE(2, 24)
    for (const name of ['._library', 'library/._track.wav', '._' + LIBRARY_RELOCATE_DEST_MARKER]) {
      await fs.writeFile(path.join(destPath, name), metadata)
    }
    await verifyLibraryTree(paths)
    expect(await fs.readFile(path.join(destPath, '._notes'), 'utf8')).toBe('user')
    await fs.writeFile(path.join(destPath, '._library'), 'extra')
    await expect(verifyLibraryTree(paths)).rejects.toMatchObject({ code: 'VERIFY_FAILED' })
    await fs.writeFile(path.join(destPath, '._library'), metadata)
    await fs.writeFile(path.join(destPath, '._orphan'), metadata)
    await expect(verifyLibraryTree(paths)).rejects.toMatchObject({ code: 'VERIFY_FAILED' })
  })

  it('复制后文件数和体积与源库一致，续传会跳过已完整文件', async () => {
    const source = await makeDir('src')
    await fs.mkdir(path.join(source, 'library', 'nested'), { recursive: true })
    await fs.writeFile(path.join(source, 'FRKB.database.frkbdb'), 'manifest')
    await fs.writeFile(path.join(source, 'library', 'nested', 'a.wav'), 'aaaa')
    await fs.writeFile(path.join(source, 'library', 'nested', 'b.wav'), 'bbbbbbbb')
    const dest = path.join(await makeDir('dest-root'), 'Lib')

    const first = await copyLibraryTree({ sourcePath: source, destPath: dest })
    expect(first.copiedFiles).toBe(3)
    await verifyLibraryTree({ sourcePath: source, destPath: dest })

    const before = await collectLibraryInventory(dest)
    const second = await copyLibraryTree({ sourcePath: source, destPath: dest })
    const after = await collectLibraryInventory(dest)
    expect(second.copiedFiles).toBe(3)
    expect(after.totalBytes).toBe(before.totalBytes)
  })

  it('拒绝使用未标记的目标目录，并修复同体积的错误内容', async () => {
    const source = await makeDir('source')
    const dest = path.join(await makeDir('target'), 'Lib')
    await fs.writeFile(path.join(source, 'track.wav'), 'good')
    await fs.mkdir(dest)
    await fs.writeFile(path.join(dest, 'track.wav'), 'user')
    await expect(copyLibraryTree({ sourcePath: source, destPath: dest })).rejects.toMatchObject({
      code: 'DEST_EXISTS'
    })
    expect(await fs.readFile(path.join(dest, 'track.wav'), 'utf8')).toBe('user')

    const ownedDest = path.join(path.dirname(dest), 'Owned')
    await copyLibraryTree({ sourcePath: source, destPath: ownedDest })
    await fs.writeFile(path.join(ownedDest, 'track.wav'), 'bad!')
    await expect(
      verifyLibraryTree({ sourcePath: source, destPath: ownedDest })
    ).rejects.toMatchObject({
      code: 'VERIFY_FAILED'
    })
    let persistedFiles = 0
    await copyLibraryTree({
      sourcePath: source,
      destPath: ownedDest,
      onProgress: async (_bytes, files) => {
        await fs.stat(path.join(ownedDest, 'track.wav'))
        persistedFiles = files
      }
    })
    expect(persistedFiles).toBe(1)
    expect(await fs.readFile(path.join(ownedDest, 'track.wav'), 'utf8')).toBe('good')
  })
})
