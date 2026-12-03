import fs from 'node:fs/promises'
import type { Stats } from 'node:fs'
import path from 'node:path'
import store from '../store'
import { getLibraryDb } from '../libraryDb'
import { mainFilePathKey } from '../filePathComparison'
import type { DjSourceRecyclePlan } from '../../shared/djSourceRecycle'
import { readAudioFileVersion } from './audioCopyIdentity'

type SourceVerification = { stat: Stats; beforeUnlink(): Promise<void> }
export type RecycleSourceGuard = (
  filePath: string,
  assertStillEligible?: () => void
) => Promise<SourceVerification>

export function createDjSourceRecycleGuard(plan: DjSourceRecyclePlan): RecycleSourceGuard {
  const db = getLibraryDb()
  const byPath = new Map(
    (Array.isArray(plan?.files) ? plan.files : [])
      .filter((file) => typeof file?.filePath === 'string' && path.isAbsolute(file.filePath))
      .map((file) => [mainFilePathKey(path.resolve(file.filePath)), file])
  )
  return async (filePath, assertStillEligible) => {
    const assertContext = () => {
      if (!db || db !== getLibraryDb() || plan?.libraryDir !== store.databaseDir)
        throw new Error('DJ_RECYCLE_CONTEXT_CHANGED')
      assertStillEligible?.()
    }
    const proof = byPath.get(mainFilePathKey(path.resolve(filePath)))
    if (!proof || !Array.isArray(proof.destinations) || !proof.destinations.length)
      throw new Error('DJ_RECYCLE_SOURCE_UNVERIFIED')
    const verifyDestinations = async (sourceIdentity: string) => {
      assertContext()
      for (const expected of proof.destinations) {
        if (typeof expected?.filePath !== 'string' || !path.isAbsolute(expected.filePath))
          throw new Error('DJ_RECYCLE_DESTINATION_CHANGED')
        const current = await readAudioFileVersion(expected.filePath).catch(() => undefined)
        if (!current || current.identity === sourceIdentity || current.version !== expected.version)
          throw new Error('DJ_RECYCLE_DESTINATION_CHANGED')
      }
    }

    assertContext()
    const stat = await fs.lstat(filePath)
    const source = await readAudioFileVersion(filePath, false).catch(() => undefined)
    if (!stat.isFile() || !source || source.version !== proof.version)
      throw new Error('DJ_RECYCLE_SOURCE_CHANGED')
    await verifyDestinations(source.identity)
    assertContext()
    return {
      stat,
      async beforeUnlink() {
        await verifyDestinations(source.identity)
        // Creating a hard link changes ctime. Identity, size and mtime must still match.
        const current = await readAudioFileVersion(filePath, false).catch(() => undefined)
        if (current?.dataVersion !== source.dataVersion)
          throw new Error('DJ_RECYCLE_SOURCE_CHANGED')
        assertContext()
      }
    }
  }
}
