import { DatabaseSync } from 'node:sqlite'
import { mkdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import type { AudioFacts } from '../../../shared/usbCompatibilityRules'

export interface AudioCache {
  read(file: string, revision: string): AudioFacts | undefined
  write(file: string, revision: string, facts: AudioFacts): void
  close(): void
  available: boolean
}

// Only decoded header fields on the local computer. The target models, filesystem,
// library, playlists and cue slots are deliberately absent from this cache.
export async function openAudioCache(
  userData: string,
  root: string,
  volume: string
): Promise<AudioCache> {
  const base = await realpath(userData)
  const relative = path.relative(root, base)
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) {
    throw new Error('The local cache must be outside the inspected volume')
  }
  const dir = path.join(base, 'usb-compatibility')
  await mkdir(dir, { recursive: true })
  if (path.relative(dir, await realpath(dir))) throw new Error('Invalid cache location')
  const db = new DatabaseSync(path.join(dir, 'headers-v1.sqlite'))
  try {
    db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE IF NOT EXISTS header (volume TEXT, file TEXT, revision TEXT, facts TEXT, PRIMARY KEY(volume,file)) WITHOUT ROWID'
    )
    const find = db.prepare('SELECT facts FROM header WHERE volume=? AND file=? AND revision=?')
    const save = db.prepare('INSERT OR REPLACE INTO header VALUES (?,?,?,?)')
    return {
      available: true,
      read(file, revision) {
        if (!this.available) return
        try {
          const raw = find.get(volume, file, revision)?.facts
          if (typeof raw !== 'string') return
          const facts: AudioFacts = JSON.parse(raw)
          if (
            typeof facts?.codec === 'string' &&
            typeof facts.container === 'string' &&
            typeof facts.extension === 'string' &&
            Number.isFinite(facts.sampleRate) &&
            Number.isFinite(facts.channels)
          )
            return facts
        } catch {
          this.available = false
        }
        return
      },
      write(file, revision, facts) {
        if (!this.available) return
        try {
          save.run(volume, file, revision, JSON.stringify(facts))
        } catch {
          this.available = false
        }
      },
      close() {
        db.close()
      }
    }
  } catch (err) {
    db.close()
    throw err
  }
}
