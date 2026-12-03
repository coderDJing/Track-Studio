import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { copyLibraryTree, verifyLibraryTree } from './copyTree'
import { collectLibraryInventory } from './inventory'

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
