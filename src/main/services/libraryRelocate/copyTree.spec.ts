import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { copyLibraryTree, verifyLibraryTree } from './copyTree'
import { collectLibraryInventory } from './inventory'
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
  it('扫描缓存轮换不影响复制与续传，SET 托管音频、恢复文件和普通同名目录仍要校验', async () => {
    const sourcePath = await makeDir('source')
    const destPath = path.join(await makeDir('target'), 'Lib')
    const paths = { sourcePath, destPath }
    const cache = path.join(sourcePath, '.set-sync-cache')
    const scan = path.join(cache, 'scan-oFcLUH')
    await fs.mkdir(scan, { recursive: true })
    await fs.writeFile(path.join(scan, 'metadata'), 'temporary')
    const keep = [
      'library/SetLibrary/__set_custody__/song.wav',
      'library/.set-sync-cache/scan-oFcLUH/song.wav',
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
