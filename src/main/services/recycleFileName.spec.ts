import { afterEach, beforeEach, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { resolveUniqueRecycleFileName } from './recycleFileName'

let root: string
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-recycle-name-'))
})
afterEach(() => fs.rm(root, { recursive: true, force: true }))

it('fits a collision suffix into a long Unicode file name without splitting characters', async () => {
  const original = '歌'.repeat(83) + 'a.wav'
  await fs.writeFile(path.join(root, original), 'existing')
  const name = await resolveUniqueRecycleFileName(root, original)
  expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255)
  expect(name).toMatch(/^歌+\(1\)\.wav$/u)
  expect(await fs.readFile(path.join(root, original), 'utf8')).toBe('existing')
})

it('treats an oversized sequence number in an existing filename as ordinary text', async () => {
  const name = 'Track(99999999999999999999).wav'
  await fs.writeFile(path.join(root, name), 'existing')
  expect(await resolveUniqueRecycleFileName(root, name)).toBe('Track(99999999999999999999)(1).wav')
})
