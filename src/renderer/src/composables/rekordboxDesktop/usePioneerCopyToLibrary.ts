import confirm from '@renderer/components/confirmDialog'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { notifyFilterLibraryReceivedSongs } from '@renderer/composables/userGuideBridge'
import {
  copySongCueDefinitionsToTargets,
  type SongCueCopyEntry,
  type SongCueCopySummary
} from '@renderer/utils/songCueTransfer'
import {
  type DjPlaylistSourceKind,
  loadRekordboxPlaylistTracks
} from '@renderer/composables/rekordboxDesktop/useRekordboxTrackLoader'
import { v4 as uuidV4 } from 'uuid'
import { getPlaylistNodeDisplayName } from '@renderer/composables/rekordboxDesktop/playlistNodeDisplayName'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { RekordboxSourceLibraryType } from '@shared/rekordboxSources'
import type {
  IDir,
  IPioneerPlaylistTrack,
  IPioneerPlaylistTreeNode
} from '../../../../types/globals'

type PioneerCopyTargetLibrary = 'FilterLibrary' | 'CuratedLibrary'

type RuntimeStore = ReturnType<typeof useRuntimeStore>
type RunWithCopyBusy = <T>(task: () => Promise<T>) => Promise<T>

interface CopyPioneerNodeToLibraryOptions {
  node: IPioneerPlaylistTreeNode
  sourceKind: DjPlaylistSourceKind
  sourceRootPath?: string
  sourceLibraryType?: RekordboxSourceLibraryType | ''
  targetLibrary: PioneerCopyTargetLibrary
  runtime: RuntimeStore
  runWithCopyBusy: RunWithCopyBusy
  isBusy: () => boolean
}

type CopyPlanNode = {
  source: IPioneerPlaylistTreeNode
  type: 'dir' | 'songList'
  tracks?: IPioneerPlaylistTrack[]
  children?: CopyPlanNode[]
}

type StagedLibraryNode = IDir & {
  sourcePlaylistId?: number
  sourcePlaylistName?: string
  tracks?: IPioneerPlaylistTrack[]
  targetPath: string
  copied?: boolean
  children?: StagedLibraryNode[]
}

type StagedPlaylistCopyResult = {
  copied: boolean
  cueEntries: SongCueCopyEntry[]
}

const INVALID_LIBRARY_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001F]/g
const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9'
])

const normalizeLocalLibraryName = (value: string, fallback: string) => {
  const cleaned = String(value || '')
    .replace(INVALID_LIBRARY_NAME_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  const resolved = cleaned || fallback
  return WINDOWS_RESERVED_NAMES.has(resolved.toUpperCase()) ? `${resolved}_` : resolved
}

const findUniqueChildName = (parent: { children?: IDir[] }, baseName: string) => {
  const existingNames = new Set(
    (parent.children || [])
      .map((child) =>
        String(child.dirName || '')
          .trim()
          .toLowerCase()
      )
      .filter(Boolean)
  )
  if (!existingNames.has(baseName.toLowerCase())) return baseName

  let counter = 1
  let uniqueName = `${baseName}(${counter})`
  while (existingNames.has(uniqueName.toLowerCase())) {
    counter++
    uniqueName = `${baseName}(${counter})`
  }
  return uniqueName
}

const buildCopyPlan = (node: IPioneerPlaylistTreeNode): CopyPlanNode | null => {
  if (node.isSmartPlaylist && !node.canBrowseSmartPlaylist) return null
  if (!node.isFolder) {
    return {
      source: node,
      type: 'songList'
    }
  }

  const children = (Array.isArray(node.children) ? node.children : [])
    .map(buildCopyPlan)
    .filter((item): item is CopyPlanNode => item !== null)
  if (!children.length) return null
  return {
    source: node,
    type: 'dir',
    children
  }
}

const countPlaylists = (node: CopyPlanNode): number => {
  if (node.type === 'songList') return 1
  return (node.children || []).reduce((count, child) => count + countPlaylists(child), 0)
}

const stageCopyPlan = (
  plan: CopyPlanNode,
  parent: { children?: IDir[] },
  parentPath: string
): StagedLibraryNode => {
  const fallbackName = plan.type === 'dir' ? 'Folder' : 'Playlist'
  const baseName = normalizeLocalLibraryName(getPlaylistNodeDisplayName(plan.source), fallbackName)
  const uniqueName = findUniqueChildName(parent, baseName)
  const staged: StagedLibraryNode = {
    uuid: uuidV4(),
    type: plan.type,
    dirName: uniqueName,
    order: (parent.children || []).length + 1,
    children: [],
    targetPath: `${parentPath}/${uniqueName}`
  }

  parent.children = parent.children || []
  parent.children.push(staged)

  if (plan.type === 'songList') {
    staged.sourcePlaylistId = plan.source.id
    staged.sourcePlaylistName = plan.source.name
    staged.tracks = plan.tracks
    return staged
  }

  for (const child of plan.children || []) {
    stageCopyPlan(child, staged, staged.targetPath)
  }
  return staged
}

const flattenStagedPlaylists = (nodes: StagedLibraryNode[]) => {
  const playlists: StagedLibraryNode[] = []
  const walk = (items: StagedLibraryNode[]) => {
    for (const item of items) {
      if (item.type === 'songList') {
        playlists.push(item)
        continue
      }
      walk(item.children || [])
    }
  }
  walk(nodes)
  return playlists
}

const toLibraryNodes = (nodes: StagedLibraryNode[]): IDir[] =>
  nodes.map((node) => ({
    uuid: node.uuid,
    type: node.type,
    dirName: node.dirName,
    order: node.order,
    children: node.type === 'dir' ? toLibraryNodes(node.children || []) : []
  }))

const pruneTreeNodesByCopiedUuids = (
  nodes: IDir[],
  copiedPlaylistUuids: Set<string>,
  scopedRootUuid: string,
  insideScope = false
): IDir[] => {
  const result: IDir[] = []
  for (const node of nodes) {
    const inScope = insideScope || node.uuid === scopedRootUuid
    if (!inScope) {
      result.push(node)
      continue
    }
    if (node.type === 'songList') {
      if (copiedPlaylistUuids.has(node.uuid)) result.push(node)
      continue
    }
    const nextChildren = pruneTreeNodesByCopiedUuids(
      node.children || [],
      copiedPlaylistUuids,
      scopedRootUuid,
      true
    ).map((child, index) => ({ ...child, order: index + 1 }))
    if (nextChildren.length > 0) {
      result.push({ ...node, children: nextChildren })
    }
  }
  return result
}

const filterExistingTracks = async (tracks: IPioneerPlaylistTrack[]) => {
  const filePaths = tracks
    .map((track) => String(track.filePath || '').trim())
    .filter((filePath) => filePath.length > 0)
  if (!filePaths.length) return []

  const existsMap = (await window.electron.ipcRenderer.invoke(
    'check-paths-exist',
    filePaths
  )) as Record<string, boolean>
  return tracks.filter((track) => {
    const filePath = String(track.filePath || '').trim()
    return filePath.length > 0 && Boolean(existsMap[filePath])
  })
}

const loadPlaylistTracks = async ({
  sourceKind,
  playlistId,
  sourceRootPath,
  sourceLibraryType
}: {
  sourceKind: DjPlaylistSourceKind
  playlistId: number
  sourceRootPath?: string
  sourceLibraryType?: RekordboxSourceLibraryType | ''
}) => loadRekordboxPlaylistTracks({ sourceKind, playlistId, sourceRootPath, sourceLibraryType })

const populatePlanExistingTracks = async ({
  plan,
  sourceKind,
  sourceRootPath,
  sourceLibraryType,
  onFailed
}: {
  plan: CopyPlanNode
  sourceKind: DjPlaylistSourceKind
  sourceRootPath?: string
  sourceLibraryType?: RekordboxSourceLibraryType | ''
  onFailed: () => void
}): Promise<CopyPlanNode | null> => {
  if (plan.type === 'songList') {
    const playlistId = Number(plan.source.id) || 0
    if (playlistId <= 0) {
      onFailed()
      return null
    }
    try {
      const loadResult = await loadPlaylistTracks({
        sourceKind,
        playlistId,
        sourceRootPath,
        sourceLibraryType
      })
      const tracks = await filterExistingTracks(
        Array.isArray(loadResult?.tracks) ? loadResult.tracks : []
      )
      if (!tracks.length) {
        onFailed()
        return null
      }
      return { ...plan, tracks }
    } catch {
      onFailed()
      return null
    }
  }

  const children: CopyPlanNode[] = []
  for (const child of plan.children || []) {
    const resolved = await populatePlanExistingTracks({
      plan: child,
      sourceKind,
      sourceRootPath,
      sourceLibraryType,
      onFailed
    })
    if (resolved) children.push(resolved)
  }
  if (!children.length) return null
  return { ...plan, children }
}

const copyStagedPlaylist = async ({
  playlist,
  targetLibrary
}: {
  playlist: StagedLibraryNode
  targetLibrary: PioneerCopyTargetLibrary
}): Promise<StagedPlaylistCopyResult> => {
  const tracks = Array.isArray(playlist.tracks) ? playlist.tracks : []
  if (!tracks.length) return { copied: false, cueEntries: [] }

  const copiedPaths = (await window.electron.ipcRenderer.invoke(
    'moveSongsToDir',
    tracks.map((track) => String(track.filePath || '').trim()),
    playlist.targetPath,
    {
      mode: 'copy',
      curatedArtistNames:
        targetLibrary === 'CuratedLibrary' ? tracks.map((track) => track.artist || '') : []
    }
  )) as string[]

  playlist.copied = true
  return {
    copied: true,
    cueEntries: copiedPaths.map((targetFilePath, index) => ({
      targetFilePath,
      sourceSong: tracks[index]
    }))
  }
}

const hasIncompleteCueCopy = (summary: SongCueCopySummary) =>
  summary.hotCueUpdated < summary.hotCueTargetCount ||
  summary.memoryCueUpdated < summary.memoryCueTargetCount

export const copyPioneerNodeToLibrary = async ({
  node,
  sourceKind,
  sourceRootPath,
  sourceLibraryType,
  targetLibrary,
  runtime,
  runWithCopyBusy,
  isBusy
}: CopyPioneerNodeToLibraryOptions) => {
  if (isBusy()) return

  const plan = buildCopyPlan(node)
  if (!plan) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('pioneer.noPlaylistsToCopy')],
      confirmShow: false
    })
    return
  }

  const playlistCount = countPlaylists(plan)
  const targetDisplayName =
    targetLibrary === 'FilterLibrary' ? t('library.filter') : t('library.curated')
  const sourceName = getPlaylistNodeDisplayName(node).trim()
  const confirmMessage =
    plan.type === 'songList'
      ? t('pioneer.copySinglePlaylistConfirm', {
          name: sourceName,
          target: targetDisplayName
        })
      : t('pioneer.copyFolderToLibraryConfirm', {
          name: sourceName,
          target: targetDisplayName,
          count: playlistCount
        })
  const confirmResult = await confirm({
    confirmText: t('common.copy'),
    title: t('pioneer.copyToLibraryTitle'),
    content: [confirmMessage]
  })
  if (confirmResult !== 'confirm') return
  if (isBusy()) return

  let summaryResult: {
    totalCopied: number
    totalFailed: number
    cueCopyIncomplete: boolean
  } | null = null
  let copyError: unknown = null

  await runWithCopyBusy(async () => {
    try {
      let totalCopied = 0
      let totalFailed = 0
      let cueCopyIncomplete = false
      const pendingCueEntries: SongCueCopyEntry[] = []

      const populatedPlan = await populatePlanExistingTracks({
        plan,
        sourceKind,
        sourceRootPath,
        sourceLibraryType,
        onFailed: () => {
          totalFailed++
        }
      })

      if (populatedPlan) {
        const targetLibraryNode = runtime.libraryTree.children?.find(
          (child) => child.dirName === targetLibrary
        )
        if (!targetLibraryNode) {
          throw new Error(`Target library ${targetLibrary} not found`)
        }

        const shadowTargetNode: IDir = {
          ...targetLibraryNode,
          children: [...(targetLibraryNode.children || [])]
        }
        const stagedRoot = stageCopyPlan(
          populatedPlan,
          shadowTargetNode,
          `library/${targetLibrary}`
        )
        const stagedRoots = [stagedRoot]
        const stagedPlaylists = flattenStagedPlaylists(stagedRoots)

        targetLibraryNode.children = targetLibraryNode.children || []
        targetLibraryNode.children.push(...toLibraryNodes(stagedRoots))
        const created = await libraryUtils.diffLibraryTreeExecuteFileOperation()
        if (!created) throw new Error('copy playlist tree failed')

        let hadCopyFailure = false
        for (const playlist of stagedPlaylists) {
          try {
            const result = await copyStagedPlaylist({
              playlist,
              targetLibrary
            })
            if (result.copied) {
              totalCopied++
              pendingCueEntries.push(...result.cueEntries)
            } else {
              totalFailed++
              hadCopyFailure = true
            }
          } catch {
            totalFailed++
            hadCopyFailure = true
          }
        }

        if (hadCopyFailure) {
          const freshTargetLibraryNode = runtime.libraryTree.children?.find(
            (child) => child.dirName === targetLibrary
          )
          if (freshTargetLibraryNode?.children) {
            const copiedUuids = new Set(
              stagedPlaylists.filter((playlist) => playlist.copied).map((playlist) => playlist.uuid)
            )
            freshTargetLibraryNode.children = pruneTreeNodesByCopiedUuids(
              freshTargetLibraryNode.children,
              copiedUuids,
              stagedRoot.uuid
            )
            await libraryUtils.diffLibraryTreeExecuteFileOperation()
          }
        }

        const copiedPlaylistUuids = stagedPlaylists
          .filter((playlist) => playlist.copied)
          .map((playlist) => playlist.uuid)
        if (copiedPlaylistUuids.length > 0) {
          const cueCopySummary = await copySongCueDefinitionsToTargets(pendingCueEntries)
          emitter.emit('playlistContentChanged', {
            uuids: copiedPlaylistUuids
          })
          if (hasIncompleteCueCopy(cueCopySummary)) {
            cueCopyIncomplete = true
          }
        }
      }

      summaryResult = { totalCopied, totalFailed, cueCopyIncomplete }
    } catch (error: unknown) {
      copyError = error
    }
  })

  if (copyError) {
    await confirm({
      title: t('common.error'),
      content: [copyError instanceof Error ? copyError.message : String(copyError)],
      confirmShow: false
    })
    return
  }

  if (summaryResult) {
    const { totalCopied, totalFailed, cueCopyIncomplete } = summaryResult
    await confirm({
      title: t('pioneer.copyToLibraryFinished'),
      content: [
        t('pioneer.copyToLibrarySuccessCount', { count: totalCopied }),
        ...(totalFailed > 0 ? [t('pioneer.copyToLibraryFailedCount', { count: totalFailed })] : []),
        ...(cueCopyIncomplete ? [t('pioneer.copyCueDefinitionsIncomplete')] : [])
      ],
      confirmShow: false
    })
    if (targetLibrary === 'FilterLibrary' && totalCopied > 0) {
      notifyFilterLibraryReceivedSongs()
    }
  }
}
