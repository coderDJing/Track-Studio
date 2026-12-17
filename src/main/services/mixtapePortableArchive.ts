import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as tar from 'tar'
import { getCoreFsDirName } from '../coreLibraries'
import { getNodeAbsPath } from '../curatedLibrarySync/paths'
import { mainFilePathKey } from '../filePathComparison'
import { getLibraryDb, isSqliteRow } from '../libraryDb'
import { findLibraryNodeByPath, insertLibraryNode, loadLibraryNodes } from '../libraryTreeDb'
import { NODE_UUID_MARKER_FILE, readUuidMarker, writeUuidMarker } from '../libraryTreeDbHelpers'
import { beginLibraryTreeWatcherBulkOperation } from '../libraryTreeWatcher'
import { listMixtapeItems } from '../mixtapeDb'
import store from '../store'
import { sanitizeSetExportNamePart } from '../../shared/setFolderExportName'
import { getMixtapeVaultRootAbs } from './libraryStemAssetStorage'
import { assertLibraryMergeMutationAllowed } from './libraryMerge/runtime'

export const MIXTAPE_PORTABLE_ARCHIVE_EXT = 'frkbmix'
export const MIXTAPE_PORTABLE_FORMAT = 'frkb-mixtape-portable'
export const MIXTAPE_PORTABLE_VERSION = 1

export type PortableArchiveAssetEntry = {
  assetId: string
  archiveRelPath: string
  originalFileName: string
  size: number
}

export type PortableArchiveTrackEntry = {
  oldId: string
  assetId: string
  mashupSourceAssetId?: string
  mixOrder: number
  info: Record<string, unknown>
}

export type MixtapePortableManifest = {
  format: typeof MIXTAPE_PORTABLE_FORMAT
  version: typeof MIXTAPE_PORTABLE_VERSION
  projectName: string
  createdAtIso: string
  project: {
    mixMode: 'eq' | 'stem'
    stemMode: '3stems' | '4stems'
    stemProfile: 'quality'
    info: Record<string, unknown>
  }
  files: PortableArchiveAssetEntry[]
  items: PortableArchiveTrackEntry[]
  sampleExternalAssets: Record<string, string>
}

function sanitizeFileBase(name: string): string {
  const cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned || 'audio'
}

export function isSafePortableArchiveEntryPath(entryPath: string): boolean {
  if (typeof entryPath !== 'string' || !entryPath) return false
  if (entryPath.includes('\\') || entryPath.startsWith('/') || /^[A-Za-z]:/.test(entryPath)) {
    return false
  }
  const parts = entryPath.split('/')
  if (parts.some((seg) => !seg || seg === '.' || seg === '..')) return false
  if (entryPath === 'manifest.json') return true
  if (entryPath === 'audio') return true
  return parts.length === 2 && parts[0] === 'audio'
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    return isSqliteRow(parsed) ? { ...parsed } : {}
  } catch {
    return {}
  }
}

async function linkOrCopyFile(sourcePath: string, targetPath: string): Promise<void> {
  try {
    await fs.link(sourcePath, targetPath)
  } catch {
    await fs.copyFile(sourcePath, targetPath)
  }
}

export async function exportMixtapePortableArchive(params: {
  playlistId: string
  targetFilePath: string
}): Promise<{ filePath: string; trackCount: number; assetCount: number }> {
  const db = getLibraryDb()
  const playlistId = String(params.playlistId || '').trim()
  if (!db || !store.databaseDir || !playlistId) {
    throw new Error('MIXTAPE_PORTABLE_PROJECT_UNAVAILABLE')
  }

  const node = (loadLibraryNodes() ?? []).find(
    (n) => n.uuid === playlistId && n.nodeType === 'mixtapeList'
  )
  const projectRow = db
    .prepare<{
      mix_mode: string
      stem_mode: string
      stem_profile: string
      info_json: string | null
    }>(
      'SELECT mix_mode, stem_mode, stem_profile, info_json FROM mixtape_projects WHERE playlist_uuid = ?'
    )
    .get(playlistId)

  if (!projectRow) {
    throw new Error('MIXTAPE_PORTABLE_PROJECT_UNAVAILABLE')
  }

  const items = listMixtapeItems(playlistId)
  const projectInfo = parseJsonObject(projectRow.info_json)
  if (!items.length && !Array.isArray(projectInfo.sampleClips)) {
    throw new Error('MIXTAPE_PORTABLE_EMPTY')
  }

  const assetByPathKey = new Map<
    string,
    { sourceAbsPath: string; entry: PortableArchiveAssetEntry }
  >()
  let nextAssetSeq = 1

  const registerAsset = async (absPath: string): Promise<string> => {
    const trimmed = String(absPath || '').trim()
    if (!trimmed || !path.isAbsolute(trimmed)) {
      throw new Error('MIXTAPE_PORTABLE_SOURCE_MISSING')
    }
    const key = mainFilePathKey(trimmed)
    const existing = assetByPathKey.get(key)
    if (existing) return existing.entry.assetId

    const stat = await fs.stat(trimmed).catch(() => null)
    if (!stat?.isFile()) {
      throw new Error('MIXTAPE_PORTABLE_SOURCE_MISSING')
    }
    const ext = path.extname(trimmed) || '.wav'
    const base = sanitizeFileBase(path.basename(trimmed, ext)).slice(0, 60)
    const assetId = `asset_${String(nextAssetSeq++).padStart(3, '0')}`
    const safeFileName = `${assetId}_${base}${ext}`
    const entry: PortableArchiveAssetEntry = {
      assetId,
      archiveRelPath: `audio/${safeFileName}`,
      originalFileName: path.basename(trimmed),
      size: stat.size
    }
    assetByPathKey.set(key, { sourceAbsPath: trimmed, entry })
    return assetId
  }

  const manifestItems: PortableArchiveTrackEntry[] = []
  for (const item of items) {
    const assetId = await registerAsset(item.filePath)
    const info = parseJsonObject(item.infoJson)
    let mashupSourceAssetId: string | undefined
    if (typeof info.mashupSourcePath === 'string' && info.mashupSourcePath.trim()) {
      const mashupStat = await fs.stat(info.mashupSourcePath).catch(() => null)
      if (mashupStat?.isFile()) {
        mashupSourceAssetId = await registerAsset(info.mashupSourcePath)
      }
      delete info.mashupSourcePath
    }
    // Strip machine-local stem cache paths so target machine regenerates or stays portable
    delete info.stemVocalPath
    delete info.stemInstPath
    delete info.stemBassPath
    delete info.stemDrumsPath

    manifestItems.push({
      oldId: item.id,
      assetId,
      ...(mashupSourceAssetId ? { mashupSourceAssetId } : {}),
      mixOrder: item.mixOrder,
      info
    })
  }

  const sampleExternalAssets: Record<string, string> = {}
  const sanitizedProjectInfo: Record<string, unknown> = {
    ...projectInfo,
    editor: 'studio'
  }
  delete sanitizedProjectInfo.studioSampleAssets

  if (Array.isArray(projectInfo.sampleClips)) {
    const nextClips: Record<string, unknown>[] = []
    for (const rawClip of projectInfo.sampleClips) {
      if (!isSqliteRow(rawClip)) continue
      const clipCopy: Record<string, unknown> = JSON.parse(JSON.stringify(rawClip))
      const clipId = typeof clipCopy.id === 'string' ? clipCopy.id : ''
      if (isSqliteRow(clipCopy.externalSource)) {
        const extFile =
          typeof clipCopy.externalSource.filePath === 'string'
            ? clipCopy.externalSource.filePath
            : ''
        if (clipId && extFile) {
          const assetId = await registerAsset(extFile)
          sampleExternalAssets[clipId] = assetId
          clipCopy.externalSource = {
            ...clipCopy.externalSource,
            filePath: ''
          }
        }
      }
      nextClips.push(clipCopy)
    }
    sanitizedProjectInfo.sampleClips = nextClips
  }

  const manifest: MixtapePortableManifest = {
    format: MIXTAPE_PORTABLE_FORMAT,
    version: MIXTAPE_PORTABLE_VERSION,
    projectName: node?.dirName || 'Mixtape',
    createdAtIso: new Date().toISOString(),
    project: {
      mixMode: projectRow.mix_mode === 'eq' ? 'eq' : 'stem',
      stemMode: projectRow.stem_mode === '3stems' ? '3stems' : '4stems',
      stemProfile: 'quality',
      info: sanitizedProjectInfo
    },
    files: [...assetByPathKey.values()].map((v) => v.entry),
    items: manifestItems,
    sampleExternalAssets
  }

  const stageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-mixpkg-export-'))
  const tempArchivePath = `${params.targetFilePath}.${randomUUID().slice(0, 8)}.tmp`
  try {
    const stageAudioDir = path.join(stageDir, 'audio')
    await fs.mkdir(stageAudioDir, { recursive: true })
    await fs.writeFile(
      path.join(stageDir, 'manifest.json'),
      JSON.stringify(manifest, null, 2),
      'utf8'
    )
    for (const { sourceAbsPath, entry } of assetByPathKey.values()) {
      const dest = path.join(stageDir, ...entry.archiveRelPath.split('/'))
      await linkOrCopyFile(sourceAbsPath, dest)
    }
    await fs.mkdir(path.dirname(params.targetFilePath), { recursive: true })
    await tar.create(
      {
        gzip: false,
        portable: true,
        cwd: stageDir,
        file: tempArchivePath
      },
      ['manifest.json', 'audio']
    )
    await fs.rename(tempArchivePath, params.targetFilePath)
    return {
      filePath: params.targetFilePath,
      trackCount: manifest.items.length,
      assetCount: manifest.files.length
    }
  } finally {
    await fs.unlink(tempArchivePath).catch(() => {})
    await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {})
  }
}

function remapIdKeyedObject(
  value: unknown,
  idMap: ReadonlyMap<string, string>
): Record<string, unknown> | undefined {
  if (!isSqliteRow(value)) return undefined
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(value)) {
    out[idMap.get(key) ?? key] = val
  }
  return out
}

export async function importMixtapePortableArchive(params: {
  archiveFilePath: string
  referencePlaylistId?: string
}): Promise<{
  playlistId: string
  playlistName: string
  playlistPath: string
  trackCount: number
}> {
  assertLibraryMergeMutationAllowed()
  const db = getLibraryDb()
  if (!db || !store.databaseDir) {
    throw new Error('MIXTAPE_PORTABLE_LIBRARY_NOT_READY')
  }
  const archiveStat = await fs.stat(params.archiveFilePath).catch(() => null)
  if (!archiveStat?.isFile()) {
    throw new Error('MIXTAPE_PORTABLE_FILE_INVALID')
  }

  const extractDir = await fs.mkdtemp(path.join(os.tmpdir(), 'frkb-mixpkg-import-'))
  try {
    let rejectedUnsafeEntry = false
    await tar.extract({
      file: params.archiveFilePath,
      cwd: extractDir,
      strict: true,
      filter: (entryPath, entry) => {
        const cleanPath = entryPath.replace(/\/+$/, '')
        const entryType = (entry as { type?: string }).type
        if (entryType !== 'File' && entryType !== 'Directory') {
          rejectedUnsafeEntry = true
          return false
        }
        if (!isSafePortableArchiveEntryPath(cleanPath)) {
          rejectedUnsafeEntry = true
          return false
        }
        return true
      }
    })
    if (rejectedUnsafeEntry) {
      throw new Error('MIXTAPE_PORTABLE_UNSAFE_ARCHIVE')
    }

    const rawManifestText = await fs
      .readFile(path.join(extractDir, 'manifest.json'), 'utf8')
      .catch(() => '')
    if (!rawManifestText) {
      throw new Error('MIXTAPE_PORTABLE_MANIFEST_MISSING')
    }
    const parsedManifest: unknown = JSON.parse(rawManifestText)
    if (
      !isSqliteRow(parsedManifest) ||
      parsedManifest.format !== MIXTAPE_PORTABLE_FORMAT ||
      parsedManifest.version !== MIXTAPE_PORTABLE_VERSION ||
      !Array.isArray(parsedManifest.files) ||
      !Array.isArray(parsedManifest.items) ||
      !isSqliteRow(parsedManifest.project)
    ) {
      throw new Error('MIXTAPE_PORTABLE_MANIFEST_INVALID')
    }
    const manifest = parsedManifest as unknown as MixtapePortableManifest

    const nodes = loadLibraryNodes() ?? []
    const refNode = params.referencePlaylistId
      ? nodes.find((n) => n.uuid === params.referencePlaylistId && n.nodeType === 'mixtapeList')
      : undefined
    const mixtapeRootName = getCoreFsDirName('MixtapeLibrary')
    const parentNode = refNode?.parentUuid
      ? nodes.find((n) => n.uuid === refNode.parentUuid)
      : nodes.find(
          (n) =>
            n.nodeType === 'library' &&
            (n.dirName === mixtapeRootName ||
              n.dirName === 'MixtapeLibrary' ||
              n.dirName === '混音库')
        )
    const parentAbsDir = parentNode ? getNodeAbsPath(parentNode.uuid) : null
    const vaultRoot = getMixtapeVaultRootAbs()
    if (!parentNode || !parentAbsDir || !vaultRoot) {
      throw new Error('MIXTAPE_PORTABLE_LIBRARY_NOT_READY')
    }

    await fs.mkdir(parentAbsDir, { recursive: true })
    const newProjectId = randomUUID()
    const portableVaultDir = path.join(vaultRoot, 'portable', newProjectId)
    await fs.mkdir(portableVaultDir, { recursive: true })

    const assetPathMap = new Map<string, string>()
    for (const fileEntry of manifest.files) {
      if (
        !fileEntry ||
        typeof fileEntry.assetId !== 'string' ||
        !isSafePortableArchiveEntryPath(fileEntry.archiveRelPath) ||
        !fileEntry.archiveRelPath.startsWith('audio/')
      ) {
        throw new Error('MIXTAPE_PORTABLE_MANIFEST_INVALID')
      }
      const extractedAbs = path.join(extractDir, ...fileEntry.archiveRelPath.split('/'))
      const extractedStat = await fs.stat(extractedAbs).catch(() => null)
      if (!extractedStat?.isFile()) {
        throw new Error('MIXTAPE_PORTABLE_ASSET_MISSING')
      }
      const ext = path.extname(fileEntry.originalFileName || fileEntry.archiveRelPath) || '.wav'
      const safeOriginal = sanitizeFileBase(
        path.basename(fileEntry.originalFileName || fileEntry.assetId, ext)
      ).slice(0, 64)
      const vaultFileAbs = path.join(portableVaultDir, `${fileEntry.assetId}_${safeOriginal}${ext}`)
      await fs.copyFile(extractedAbs, vaultFileAbs)
      assetPathMap.set(fileEntry.assetId, vaultFileAbs)
    }

    const idMap = new Map<string, string>()
    for (const item of manifest.items) {
      if (!item || typeof item.oldId !== 'string' || !assetPathMap.has(item.assetId)) {
        throw new Error('MIXTAPE_PORTABLE_MANIFEST_INVALID')
      }
      idMap.set(item.oldId, randomUUID())
    }

    const sampleAssetPaths: string[] = []
    const restoredProjectInfo: Record<string, unknown> = isSqliteRow(manifest.project.info)
      ? JSON.parse(JSON.stringify(manifest.project.info))
      : {}
    restoredProjectInfo.editor = 'studio'

    if (Array.isArray(restoredProjectInfo.freeTempoPairs)) {
      restoredProjectInfo.freeTempoPairs = restoredProjectInfo.freeTempoPairs.map(
        (pair: unknown) =>
          Array.isArray(pair) && pair.length === 2
            ? [idMap.get(String(pair[0])) ?? pair[0], idMap.get(String(pair[1])) ?? pair[1]]
            : isSqliteRow(pair)
              ? {
                  ...pair,
                  ...(typeof pair.firstId === 'string'
                    ? { firstId: idMap.get(pair.firstId) ?? pair.firstId }
                    : {}),
                  ...(typeof pair.secondId === 'string'
                    ? { secondId: idMap.get(pair.secondId) ?? pair.secondId }
                    : {})
                }
              : pair
      )
    }

    if (Array.isArray(restoredProjectInfo.sampleClips)) {
      const remappedClips: Record<string, unknown>[] = []
      for (const rawClip of restoredProjectInfo.sampleClips) {
        if (!isSqliteRow(rawClip)) continue
        const clip: Record<string, unknown> = { ...rawClip }
        if (typeof clip.trackId === 'string' && clip.trackId) {
          clip.trackId = idMap.get(clip.trackId) ?? ''
        }
        if (typeof clip.replacesTrackId === 'string' && clip.replacesTrackId) {
          clip.replacesTrackId = idMap.get(clip.replacesTrackId) ?? clip.replacesTrackId
        }
        const clipId = typeof clip.id === 'string' ? clip.id : ''
        const extAssetId = clipId ? manifest.sampleExternalAssets?.[clipId] : undefined
        if (extAssetId && isSqliteRow(clip.externalSource)) {
          const mappedPath = assetPathMap.get(extAssetId)
          if (!mappedPath) throw new Error('MIXTAPE_PORTABLE_ASSET_MISSING')
          clip.externalSource = {
            ...clip.externalSource,
            filePath: mappedPath
          }
          sampleAssetPaths.push(mappedPath)
        }
        remappedClips.push(clip)
      }
      restoredProjectInfo.sampleClips = remappedClips
    }
    if (sampleAssetPaths.length > 0) {
      restoredProjectInfo.studioSampleAssets = [...new Set(sampleAssetPaths)]
    }

    const baseName =
      sanitizeSetExportNamePart(
        [...String(manifest.projectName || 'Mixtape')].slice(0, 52).join('')
      ) || 'Mixtape'
    const unlockWatcher = beginLibraryTreeWatcherBulkOperation()
    let ownedDir: string | undefined
    try {
      for (let n = 1; ; n++) {
        const candidateDir = path.join(parentAbsDir, n === 1 ? baseName : `${baseName} (${n})`)
        if (findLibraryNodeByPath(path.relative(store.databaseDir, candidateDir))) continue
        try {
          await fs.mkdir(candidateDir)
          ownedDir = candidateDir
          break
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
        }
      }
      const projectDir = ownedDir!
      await writeUuidMarker(projectDir, newProjectId)
      if ((await readUuidMarker(projectDir)) !== newProjectId) {
        throw new Error('MIXTAPE_PORTABLE_MARKER_FAILED')
      }

      const now = Date.now()
      const mixMode = manifest.project.mixMode === 'eq' ? 'eq' : 'stem'
      const stemMode = manifest.project.stemMode === '3stems' ? '3stems' : '4stems'

      db.transaction(() => {
        const insertedNode = insertLibraryNode({
          uuid: newProjectId,
          parentUuid: parentNode.uuid,
          dirName: path.basename(projectDir),
          nodeType: 'mixtapeList'
        })
        if (!insertedNode) {
          throw new Error('MIXTAPE_PORTABLE_NODE_CONFLICT')
        }
        db.prepare(
          `INSERT OR REPLACE INTO mixtape_projects (
            playlist_uuid, mix_mode, stem_mode, stem_profile, created_at_ms, updated_at_ms, info_json
          ) VALUES (?, ?, ?, 'quality', ?, ?, ?)`
        ).run(newProjectId, mixMode, stemMode, now, now, JSON.stringify(restoredProjectInfo))

        const insertItemStmt = db.prepare(
          `INSERT INTO mixtape_items (
            id, playlist_uuid, file_path, mix_order, origin_playlist_uuid, origin_path_snapshot, info_json, created_at_ms
          ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`
        )

        manifest.items.forEach((entry, idx) => {
          const newItemId = idMap.get(entry.oldId)!
          const newFilePath = assetPathMap.get(entry.assetId)!
          const infoCopy: Record<string, unknown> = isSqliteRow(entry.info)
            ? JSON.parse(JSON.stringify(entry.info))
            : {}
          if (infoCopy.studioTransitionFx) {
            infoCopy.studioTransitionFx = remapIdKeyedObject(infoCopy.studioTransitionFx, idMap)
          }
          if (infoCopy.studioKeyChanges) {
            infoCopy.studioKeyChanges = remapIdKeyedObject(infoCopy.studioKeyChanges, idMap)
          }
          if (entry.mashupSourceAssetId && assetPathMap.has(entry.mashupSourceAssetId)) {
            infoCopy.mashupSourcePath = assetPathMap.get(entry.mashupSourceAssetId)
          }
          insertItemStmt.run(
            newItemId,
            newProjectId,
            newFilePath,
            idx + 1,
            newFilePath,
            JSON.stringify(infoCopy),
            now + idx
          )
        })
      })()

      ownedDir = undefined
      return {
        playlistId: newProjectId,
        playlistName: path.basename(projectDir),
        playlistPath: path.relative(store.databaseDir, projectDir).split(path.sep).join('/'),
        trackCount: manifest.items.length
      }
    } catch (error) {
      await fs.rm(portableVaultDir, { recursive: true, force: true }).catch(() => {})
      if (ownedDir) {
        if ((await readUuidMarker(ownedDir).catch(() => '')) === newProjectId) {
          await fs.unlink(path.join(ownedDir, NODE_UUID_MARKER_FILE)).catch(() => {})
        }
        await fs.rmdir(ownedDir).catch(() => {})
      }
      throw error
    } finally {
      unlockWatcher()
    }
  } finally {
    await fs.rm(extractDir, { recursive: true, force: true }).catch(() => {})
  }
}
