import { describe, it, expect } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { mainFilePathKey } from '../../filePathComparison'
import { stageRekordboxAudio, releaseStagedAudio, finishRekordboxStorageWrite } from './storedAudio'

describe('rekordbox storage for repeat playlist writes', () => {
  it('reuses identical audio across writes and never removes a committed or unrelated file on failure', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-write-'))
    try {
      const storage = path.join(directory, 'storage')
      await fs.mkdir(storage)
      const source = path.join(directory, 'song.mp3')
      const clash = path.join(storage, 'song.mp3')
      await fs.writeFile(source, 'audio')
      await fs.writeFile(clash, 'other')
      const originals = new Set([mainFilePathKey(source)])
      const stage = () => stageRekordboxAudio(source, storage, originals)
      const [a, b] = await Promise.all([stage(), stage()])
      expect(a).toBe(path.join(storage, 'song(1).mp3'))
      expect(b).toBe(a)
      await releaseStagedAudio([a])
      expect(await fs.readFile(b, 'utf8')).toBe('audio')
      await finishRekordboxStorageWrite([b])
      expect(await stage()).toBe(b)
      await releaseStagedAudio([b])
      expect(await fs.readFile(b, 'utf8')).toBe('audio')
      expect(await fs.readFile(clash, 'utf8')).toBe('other')
      await fs.writeFile(source, 'third')
      const fresh = await stage()
      await releaseStagedAudio([fresh])
      await expect(fs.access(fresh)).rejects.toThrow()
    } finally {
      await fs.rm(directory, { recursive: true, force: true })
    }
  })
})

it('does not let a failed write remove replacement audio or a copy staged through a directory alias', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-staged-replacement-'))
  try {
    const storage = path.join(directory, 'storage')
    const alias = path.join(directory, 'alias')
    await fs.mkdir(storage)
    await fs.symlink(storage, alias, 'junction')
    const source = path.join(directory, 'song.mp3')
    await fs.writeFile(source, 'audio')
    const first = await stageRekordboxAudio(source, storage)
    const second = await stageRekordboxAudio(source, alias)
    await releaseStagedAudio([first])
    expect(await fs.readFile(second, 'utf8')).toBe('audio')

    await fs.rename(first, first + '.original')
    await fs.writeFile(first, 'replacement')
    const current = await stageRekordboxAudio(source, storage)
    expect(current).not.toBe(first)
    await releaseStagedAudio([second])
    expect(await fs.readFile(first, 'utf8')).toBe('replacement')
    expect(await fs.readFile(current, 'utf8')).toBe('audio')
    await releaseStagedAudio([current])
    await expect(fs.access(current)).rejects.toThrow()
  } finally {
    await fs.rm(directory, { recursive: true, force: true })
  }
})
