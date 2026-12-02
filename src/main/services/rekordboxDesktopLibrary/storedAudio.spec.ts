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
      finishRekordboxStorageWrite([b])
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
