// Run: pnpm exec vitest run src/main/services/moveFileWithoutOverwrite.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { moveFileWithoutOverwrite } from './moveFileWithoutOverwrite'

let root: string
let source: string
let target: string

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), 'frkb-recycle-restore-'))
  source = path.join(root, 'source.mp3')
  target = path.join(root, 'target.mp3')
  await fs.writeFile(source, 'original')
})

afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(root, { recursive: true, force: true })
})

const differentVolume = () => Object.assign(new Error('different volume'), { code: 'EXDEV' })

it('leaves both files intact when a cross-volume destination is already in use', async () => {
  vi.spyOn(fs, 'link').mockRejectedValueOnce(differentVolume())
  await fs.writeFile(target, 'existing')
  await expect(
    moveFileWithoutOverwrite(source, target, await fs.stat(source))
  ).rejects.toMatchObject({ code: 'EEXIST' })
  expect(await fs.readFile(target, 'utf8')).toBe('existing')
  expect(await fs.readFile(source, 'utf8')).toBe('original')
})

it('rolls back the newly created target if it cannot remove the recycle bin source', async () => {
  vi.spyOn(fs, 'unlink').mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'EBUSY' }))
  await expect(
    moveFileWithoutOverwrite(source, target, await fs.stat(source))
  ).rejects.toMatchObject({ code: 'EBUSY' })
  expect(await fs.readFile(source, 'utf8')).toBe('original')
  await expect(fs.stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('keeps the source and removes the temporary copy if the review expires while copying', async () => {
  vi.spyOn(fs, 'link').mockRejectedValueOnce(differentVolume())
  let current = true
  const copyFile = fs.copyFile.bind(fs)
  vi.spyOn(fs, 'copyFile').mockImplementationOnce(async (...args) => {
    await copyFile(...args)
    current = false
  })
  const beforeUnlink = () => {
    if (!current) throw new Error('stale-cue-preview')
  }
  await expect(
    moveFileWithoutOverwrite(source, target, await fs.stat(source), beforeUnlink)
  ).rejects.toThrow('stale-cue-preview')
  expect(await fs.readFile(source, 'utf8')).toBe('original')
  await expect(fs.stat(target)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('does not delete someone else’s replacement when a move fails after staging', async () => {
  await expect(
    moveFileWithoutOverwrite(source, target, await fs.stat(source), async () => {
      await fs.rename(target, target + '.previous')
      await fs.writeFile(target, 'replacement')
      throw new Error('destination moved')
    })
  ).rejects.toThrow('destination moved')
  expect(await fs.readFile(source, 'utf8')).toBe('original')
  expect(await fs.readFile(target, 'utf8')).toBe('replacement')
})
