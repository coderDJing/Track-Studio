import { randomUUID } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { copyFile, lstat, unlink } from 'node:fs/promises'
import path from 'node:path'
import type { AutoImportFile, AutoImportRunner } from '../../../shared/autoImport'
import type { FingerprintMode } from '../../../shared/fingerprints'
import { mainFilePathKey } from '../../filePathComparison'
import FingerprintStore from '../../fingerprintStore'
import { removeSongCacheEntry } from '../../libraryCacheDb'
import { normalizeAudioExtensions } from '../../libraryTreeDbHelpers'
import { log } from '../../log'
import { markGlobalSongSearchDirty } from '../../services/globalSongSearch'
import { enqueueKeyAnalysisList } from '../../services/keyAnalysisQueue'
import { moveFileWithoutOverwrite } from '../../services/moveFileWithoutOverwrite'
import { stampPlaylistSongsAddedAt } from '../../services/playlistAddedAt'
import { appendSongListTrackNumbers } from '../../services/playlistTrackNumbers'
import { beginPlaylistViewSnapshotMutationByRoot } from '../../services/playlistViewSnapshotService'
import { sameFileRevision } from '../../services/trackFileRevision'
import store from '../../store'
import { getSongsAnalyseResult } from '../../utils'
import { openAutoImportTarget } from './autoImportTarget'

type Job = Parameters<AutoImportRunner>[0]
type Target = NonNullable<Awaited<ReturnType<typeof openAutoImportTarget>>>
type OwnedCopy = { path: string; stat: Stats }
type Imported = OwnedCopy & { source: string; hash?: string }

async function validateSource(file: AutoImportFile, validate: Job['validate']) {
  if (!(await validate(file))) throw Error('auto-import-source-changed')
  const stat = await lstat(file.path)
  if (
    !stat.isFile() ||
    stat.size <= 0 ||
    stat.size !== file.size ||
    Math.abs(stat.mtimeMs - file.mtimeMs) > 1
  ) {
    throw Error('auto-import-source-changed')
  }
  return stat
}

async function requireTarget(target: Target) {
  if (!(await target.verify())) throw Error('missing-playlist')
}

// Never discard an unrelated file that has since taken the destination name.
async function discardCopy(copy: OwnedCopy) {
  try {
    const stat = await lstat(copy.path)
    if (stat.isFile() && sameFileRevision(stat, copy.stat)) {
      await unlink(copy.path)
      return true
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      log.error('[auto-import] Could not remove an incomplete copy', error)
    }
  }
  return false
}

async function copyTrack(file: AutoImportFile, target: Target, validate: Job['validate']) {
  // The staging file must remain reachable if the playlist is renamed during copying.
  const stagingPath = path.join(target.databaseDir, '.frkb-import-' + randomUUID() + '.tmp')
  const original = await validateSource(file, validate)
  await requireTarget(target)
  await copyFile(file.path, stagingPath, constants.COPYFILE_EXCL)
  const staged = await lstat(stagingPath)
  let moved = false
  try {
    const after = await validateSource(file, validate)
    if (!staged.isFile() || staged.size !== original.size || !sameFileRevision(after, original)) {
      throw Error('auto-import-source-changed')
    }
    const { name, ext } = path.parse(file.path)
    for (let index = 0; ; index++) {
      const dest = path.join(target.absPath, index ? name + ' (' + index + ')' + ext : name + ext)
      await requireTarget(target)
      try {
        await moveFileWithoutOverwrite(stagingPath, dest, staged, async () => {
          await requireTarget(target)
        })
        moved = true
        const stat = await lstat(dest)
        if (!stat.isFile() || stat.size !== original.size) throw Error('auto-import-output-changed')
        return { path: dest, stat }
      } catch (error) {
        if (moved || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
  } finally {
    if (!moved) await discardCopy({ path: stagingPath, stat: staged })
  }
}

async function collectHashes(job: Job, mode: FingerprintMode) {
  const hashes = new Map<string, string>()
  const missing: string[] = []
  for (const file of job.files) {
    const key = mainFilePathKey(file.path)
    if (
      file.fingerprint?.mode === mode &&
      file.fingerprint.hash &&
      file.fingerprint.hash !== 'error'
    ) {
      hashes.set(key, file.fingerprint.hash)
    } else if (await job.validate(file).catch(() => false)) {
      missing.push(file.path)
    }
  }
  if (missing.length) {
    const result = await getSongsAnalyseResult(missing, () => {}, mode)
    for (const entry of result.songsAnalyseResult) {
      if (entry.sha256_Hash && entry.sha256_Hash !== 'error' && !entry.error)
        hashes.set(mainFilePathKey(entry.file_path), entry.sha256_Hash)
    }
  }
  return hashes
}

async function recordImports(
  job: Job,
  mode: FingerprintMode,
  target: Target,
  copies: Imported[],
  startedAt: number
) {
  const listRoot = target.absPath
  const filePaths = copies.map((copy) => copy.path)
  await requireTarget(target)
  const numbers = await appendSongListTrackNumbers({ listRoot, appendedFilePaths: filePaths })
  if (!numbers.updated) throw Error('auto-import-track-numbers-failed')
  await requireTarget(target)
  for (const copy of copies) {
    if (!sameFileRevision(await lstat(copy.path), copy.stat))
      throw Error('auto-import-output-changed')
  }
  if (job.deduplicate) {
    const hashes = copies.flatMap((copy) => (copy.hash ? [copy.hash] : []))
    await FingerprintStore.unionFingerprintListWithStats(hashes, mode, () => {
      if (!target.currentLibrary()) throw Error('missing-playlist')
    })
  }
  // After committing fingerprints, rolling files back on an unrelated queue or
  // search notification error would cause the next attempt to skip them as duplicates.
  try {
    if (!target.currentLibrary()) return
    await stampPlaylistSongsAddedAt({ listRoot, filePaths, importStartedAt: startedAt })
    if (!target.currentLibrary()) return
    markGlobalSongSearchDirty('importSongs', { songListUUID: job.playlistId })
    if (job.analyze) enqueueKeyAnalysisList(filePaths, 'background', { source: 'background' })
  } catch (error) {
    log.error('[auto-import] Could not refresh imported tracks', error)
  }
}

// Manual import and the watcher use the same fingerprint store and playlist bookkeeping.
// The watcher can only copy, and has no foreground progress or recycle-bin operations.
export async function runAutoImport(job: Job, mode: FingerprintMode): ReturnType<AutoImportRunner> {
  const startedAt = Date.now()
  const target = await openAutoImportTarget(job.playlistId)
  if (!target) throw Error('missing-playlist')
  const extensions = normalizeAudioExtensions(store.settingConfig.audioExt)
  const copies: Imported[] = []
  const duplicates: string[] = []
  const failed: string[] = []
  const hashes = job.deduplicate ? await collectHashes(job, mode) : undefined
  await requireTarget(target)
  const seen = new Set(hashes ? await FingerprintStore.getFingerprintListForMode(mode) : [])
  let finishMutation: (() => void) | undefined
  try {
    for (const file of job.files) {
      const hash = hashes?.get(mainFilePathKey(file.path))
      try {
        if (
          !path.isAbsolute(file.path) ||
          !extensions.has(path.extname(file.path).toLowerCase()) ||
          mainFilePathKey(path.dirname(file.path)) === mainFilePathKey(target.absPath) ||
          (job.deduplicate && !hash)
        )
          throw Error('invalid-auto-import-file')
        if (hash && seen.has(hash)) {
          await validateSource(file, job.validate)
          await requireTarget(target)
          duplicates.push(file.path)
          continue
        }
        finishMutation ??= beginPlaylistViewSnapshotMutationByRoot(target.absPath)
        const copy = await copyTrack(file, target, job.validate)
        copies.push({ ...copy, source: file.path, hash })
        if (hash) seen.add(hash)
      } catch {
        failed.push(file.path)
      }
    }
    if (copies.length) {
      try {
        await recordImports(job, mode, target, copies, startedAt)
      } catch (error) {
        for (const copy of copies) {
          if ((await discardCopy(copy)) && target.currentLibrary()) {
            await removeSongCacheEntry(target.absPath, copy.path)
          }
        }
        log.error('[auto-import] Could not record imported files', error)
        return { imported: [], duplicates: [], failed: job.files.map((file) => file.path) }
      }
    }
    return { imported: copies.map((copy) => copy.source), duplicates, failed }
  } finally {
    finishMutation?.()
  }
}
