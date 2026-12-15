import fs from 'node:fs'
import path from 'node:path'
import {
  getMixtapeProjectMixMode,
  listMixtapeItems,
  removeMixtapeItemsById,
  updateMixtapeItemFilePathsById,
  type MixtapeItemRecord
} from '../mixtapeDb'
import { isMixtapeStudioProject } from '../mixtapeProjectTempoDb'
import { upsertMixtapeItemStemStateById, type MixtapeStemStatus } from '../mixtapeStemDb'
import store from '../store'
import { loadLibraryNodes, type LibraryNodeRow } from '../libraryTreeDb'
import { listSetItemsByPlaylist } from '../setListDb'
import { queueMixtapeRawWaveforms } from '../services/mixtapeRawWaveformQueue'
import { queueUnifiedDisplayWaveforms } from '../services/unifiedDisplayWaveformQueue'
import {
  cleanupMixtapeWaveformCache,
  cleanupOrphanedMixtapeVaultFiles
} from '../services/mixtapeWaveformMaintenance'
import { resolveMissingMixtapeFilePath } from '../recycleBinService'
import { isStudioSourcePresent } from '../services/mixtapeStudioSource'

type MixtapeMissingRecovery = {
  recovered: Array<{
    itemId: string
    fromPath: string
    toPath: string
    source: 'recycle_bin' | 'mixtape_vault'
  }>
  removedPaths: string[]
}

const normalizeUniquePaths = (values: unknown[]): string[] => {
  if (!Array.isArray(values)) return []
  return Array.from(
    new Set(
      values
        .filter((value) => typeof value === 'string')
        .map((value) => String(value).trim())
        .filter(Boolean)
    )
  )
}

type OriginPlaylistSnapshot =
  | {
      nodeType: 'songList'
      rootPath: string
    }
  | {
      nodeType: 'mixtapeList' | 'setList'
      filePathKeys: Set<string>
    }

type OriginPlaylistResolver = {
  canValidate: boolean
  resolve: (playlistUuid: string) => OriginPlaylistSnapshot | null
}

type MixtapeItemInfoJson = Record<string, unknown>

const READY_STEM_PATH_FIELDS = [
  'stemVocalPath',
  'stemInstPath',
  'stemBassPath',
  'stemDrumsPath'
] as const

const parseMixtapeItemInfoJson = (raw: unknown): MixtapeItemInfoJson => {
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as MixtapeItemInfoJson)
      : {}
  } catch {
    return {}
  }
}

const normalizeInfoText = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : ''

const normalizeStemStatus = (value: unknown): MixtapeStemStatus => {
  if (
    value === 'idle' ||
    value === 'pending' ||
    value === 'running' ||
    value === 'ready' ||
    value === 'failed'
  ) {
    return value
  }
  return 'ready'
}

const hasReadyStemAssetMismatch = (info: MixtapeItemInfoJson): boolean => {
  if (normalizeStemStatus(info.stemStatus) !== 'ready') return false
  const stemPaths = READY_STEM_PATH_FIELDS.map((field) => normalizeInfoText(info[field]))
  if (!stemPaths.some(Boolean)) return false
  return stemPaths.some((filePath) => !filePath || !fs.existsSync(filePath))
}

const normalizeFilePathKey = (value: unknown): string => {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return ''
  const resolved = path.resolve(text)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

const isPathUnderRoot = (rootPath: string, filePath: string): boolean => {
  const rootKey = normalizeFilePathKey(rootPath)
  const fileKey = normalizeFilePathKey(filePath)
  if (!rootKey || !fileKey) return false
  return fileKey === rootKey || fileKey.startsWith(`${rootKey}${path.sep}`)
}

const buildLibraryNodePathMap = (nodes: readonly LibraryNodeRow[]): Map<string, string> => {
  const root = nodes.find((row) => row.parentUuid === null && row.nodeType === 'root')
  if (!root) return new Map()

  const childrenMap = new Map<string, LibraryNodeRow[]>()
  for (const row of nodes) {
    if (!row.parentUuid) continue
    const list = childrenMap.get(row.parentUuid)
    if (list) {
      list.push(row)
    } else {
      childrenMap.set(row.parentUuid, [row])
    }
  }

  const pathByUuid = new Map<string, string>([[root.uuid, root.dirName]])
  const queue: LibraryNodeRow[] = [root]
  for (let index = 0; index < queue.length; index += 1) {
    const parent = queue[index]
    const parentPath = pathByUuid.get(parent.uuid)
    if (!parentPath) continue
    const children = childrenMap.get(parent.uuid) || []
    for (const child of children) {
      if (pathByUuid.has(child.uuid)) continue
      pathByUuid.set(child.uuid, path.join(parentPath, child.dirName))
      queue.push(child)
    }
  }
  return pathByUuid
}

const createOriginPlaylistResolver = (): OriginPlaylistResolver => {
  const libraryRoot = store.databaseDir || ''
  const nodes = loadLibraryNodes(libraryRoot) || []
  const pathByUuid = buildLibraryNodePathMap(nodes)
  const canValidate = !!libraryRoot && pathByUuid.size > 0
  if (!canValidate) {
    return {
      canValidate: false,
      resolve: () => null
    }
  }

  const nodeByUuid = new Map(nodes.map((row) => [row.uuid, row]))
  const snapshotCache = new Map<string, OriginPlaylistSnapshot | null>()

  return {
    canValidate: true,
    resolve: (playlistUuid: string): OriginPlaylistSnapshot | null => {
      const normalizedUuid = typeof playlistUuid === 'string' ? playlistUuid.trim() : ''
      if (!normalizedUuid) return null
      if (snapshotCache.has(normalizedUuid)) {
        return snapshotCache.get(normalizedUuid) || null
      }

      const node = nodeByUuid.get(normalizedUuid)
      let snapshot: OriginPlaylistSnapshot | null = null
      if (node?.nodeType === 'songList') {
        const relativePath = pathByUuid.get(normalizedUuid)
        const rootPath = relativePath ? path.join(libraryRoot, relativePath) : ''
        snapshot = rootPath ? { nodeType: 'songList', rootPath } : null
      } else if (node?.nodeType === 'mixtapeList') {
        snapshot = {
          nodeType: 'mixtapeList',
          filePathKeys: new Set(
            listMixtapeItems(normalizedUuid)
              .map((item) => normalizeFilePathKey(item.filePath))
              .filter(Boolean)
          )
        }
      } else if (node?.nodeType === 'setList') {
        // SET 条目可能存相对 library 的托管路径，需与 setList:load-items 一致地解析为绝对路径
        snapshot = {
          nodeType: 'setList',
          filePathKeys: new Set(
            listSetItemsByPlaylist(normalizedUuid)
              .map((item) =>
                normalizeFilePathKey(
                  path.isAbsolute(item.filePath)
                    ? item.filePath
                    : path.join(libraryRoot, 'library', item.filePath)
                )
              )
              .filter(Boolean)
          )
        }
      }

      snapshotCache.set(normalizedUuid, snapshot)
      return snapshot
    }
  }
}

export const reconcileMixtapeMissingFiles = async (
  playlistId: string
): Promise<{
  items: Array<MixtapeItemRecord & { fileMissing?: boolean }>
  recovery: MixtapeMissingRecovery
}> => {
  const emptyRecovery: MixtapeMissingRecovery = { recovered: [], removedPaths: [] }
  if (!playlistId) return { items: [], recovery: emptyRecovery }

  const items = listMixtapeItems(playlistId)
  if (!items.length) return { items, recovery: emptyRecovery }
  const mixMode = getMixtapeProjectMixMode(playlistId)

  const updates: Array<{ id: string; filePath: string }> = []
  const stalePaths: string[] = []
  const removeIds: string[] = []
  const stemStatePatches: Array<{
    itemId: string
    stemStatus: MixtapeStemStatus
    stemError: null
    stemReadyAt: null
    stemVocalPath: null
    stemInstPath: null
    stemBassPath: null
    stemDrumsPath: null
  }> = []
  const studio = isMixtapeStudioProject(playlistId)
  const originPlaylistResolver = studio ? null : createOriginPlaylistResolver()
  const missingIds = new Set<string>()
  const annotateMissing = (rows: MixtapeItemRecord[]) =>
    missingIds.size
      ? rows.map((row) => (missingIds.has(row.id) ? { ...row, fileMissing: true } : row))
      : rows

  for (const item of items) {
    const itemId = typeof item?.id === 'string' ? item.id.trim() : ''
    const filePath = typeof item?.filePath === 'string' ? item.filePath.trim() : ''
    if (!itemId || !filePath) {
      if (itemId) removeIds.push(itemId)
      if (filePath) {
        emptyRecovery.removedPaths.push(filePath)
        stalePaths.push(filePath)
      }
      continue
    }
    if (studio && !(await isStudioSourcePresent(filePath).catch(() => false))) {
      missingIds.add(itemId)
      continue
    }
    let fileExistsChecked: boolean | null = null
    const checkFileExists = async () => {
      if (fileExistsChecked !== null) return fileExistsChecked
      try {
        await fs.promises.access(filePath)
        fileExistsChecked = true
      } catch {
        fileExistsChecked = false
      }
      return fileExistsChecked
    }
    const originPlaylistUuid =
      typeof item?.originPlaylistUuid === 'string' ? item.originPlaylistUuid.trim() : ''
    if (originPlaylistUuid && originPlaylistResolver?.canValidate) {
      const originSnapshot = originPlaylistResolver.resolve(originPlaylistUuid)
      let existsInOrigin = false
      if (originSnapshot?.nodeType === 'songList') {
        existsInOrigin =
          isPathUnderRoot(originSnapshot.rootPath, filePath) && (await checkFileExists())
      } else if (
        originSnapshot?.nodeType === 'mixtapeList' ||
        originSnapshot?.nodeType === 'setList'
      ) {
        const filePathKey = normalizeFilePathKey(filePath)
        existsInOrigin = !!filePathKey && originSnapshot.filePathKeys.has(filePathKey)
      }
      if (!existsInOrigin) {
        removeIds.push(itemId)
        emptyRecovery.removedPaths.push(filePath)
        stalePaths.push(filePath)
        continue
      }
    }
    if (hasReadyStemAssetMismatch(parseMixtapeItemInfoJson(item.infoJson))) {
      stemStatePatches.push({
        itemId,
        stemStatus: 'pending',
        stemError: null,
        stemReadyAt: null,
        stemVocalPath: null,
        stemInstPath: null,
        stemBassPath: null,
        stemDrumsPath: null
      })
    }
    if (studio || (await checkFileExists())) continue
    const resolved = await resolveMissingMixtapeFilePath(filePath)
    if (resolved?.resolvedPath) {
      updates.push({ id: itemId, filePath: resolved.resolvedPath })
      stalePaths.push(filePath)
      emptyRecovery.recovered.push({
        itemId,
        fromPath: filePath,
        toPath: resolved.resolvedPath,
        source: resolved.source
      })
      continue
    }
    removeIds.push(itemId)
    emptyRecovery.removedPaths.push(filePath)
    stalePaths.push(filePath)
  }

  if (updates.length > 0) {
    updateMixtapeItemFilePathsById(updates)
    const resolvedPaths = normalizeUniquePaths(updates.map((item) => item.filePath))
    if (resolvedPaths.length > 0) {
      if (mixMode === 'eq') {
        queueUnifiedDisplayWaveforms(resolvedPaths)
      }
      if (mixMode === 'stem') {
        queueMixtapeRawWaveforms(resolvedPaths)
      }
    }
  }
  if (removeIds.length > 0) {
    removeMixtapeItemsById(playlistId, removeIds)
  }
  if (stemStatePatches.length > 0) {
    upsertMixtapeItemStemStateById(stemStatePatches)
  }
  if (stalePaths.length > 0) {
    const uniqueStalePaths = normalizeUniquePaths(stalePaths)
    await cleanupMixtapeWaveformCache(uniqueStalePaths)
    await cleanupOrphanedMixtapeVaultFiles(uniqueStalePaths)
  }
  if (updates.length === 0 && removeIds.length === 0 && stemStatePatches.length === 0) {
    return { items: annotateMissing(items), recovery: emptyRecovery }
  }

  const refreshed = listMixtapeItems(playlistId)
  return {
    items: annotateMissing(refreshed),
    recovery: {
      recovered: emptyRecovery.recovered,
      removedPaths: normalizeUniquePaths(emptyRecovery.removedPaths)
    }
  }
}
