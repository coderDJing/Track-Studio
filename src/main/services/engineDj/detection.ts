import fs from 'node:fs/promises'
import { engineDatabasePath, legacyEngineDatabasePath, readLegacyEngineVersion } from './database'

type EngineProbe = { available: boolean; legacyEngineVersion?: string }

export async function probeEngineLibrary(
  root: string,
  readLegacy: (
    root: string
  ) => string | undefined | Promise<string | undefined> = readLegacyEngineVersion
): Promise<EngineProbe> {
  // Migration leaves the original Engine PRIME files in place. Database2 always wins.
  try {
    await fs.access(engineDatabasePath(root))
    return { available: true }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT'))
      return { available: false }
  }
  try {
    await fs.access(legacyEngineDatabasePath(root))
    const version = await readLegacy(root)
    if (version) return { available: false, legacyEngineVersion: version }
  } catch {
    // A missing, unreadable or unrelated m.db is not evidence of a 1.x library.
  }
  return { available: false }
}
