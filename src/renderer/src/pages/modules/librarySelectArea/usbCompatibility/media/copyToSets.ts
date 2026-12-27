import { v4 as uuidV4 } from 'uuid'
import type { IDir, ISongInfo } from 'src/types/globals'
import type { ResolvedTrack } from '@shared/usbCompatibilityCatalog'
import type { CompatibilityResult } from '@shared/usbCompatibility'
import { libraryNodeNameError } from '@shared/libraryNodeName'
import { sanitizeSetExportNamePart } from '@shared/setFolderExportName'
import { loadSetPlaylistSongs } from '@renderer/components/libraryItem/libraryContextMenuHelpers'
import {
  removeChildNode,
  resolveUniqueChildName
} from '@renderer/components/libraryItem/setPackageTransfer'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import libraryUtils from '@renderer/utils/libraryUtils'
import { appendExternalSongsToSet } from '@renderer/utils/setCustody'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { editionName, type CopyGroup, type ImportMode } from './importPlan'

const stale = () => new Error(t('usbCleanupMedia.stale'))

export async function resolveSelection(runId: string, ids: string[]) {
  const response: CompatibilityResult<ResolvedTrack[]> = await window.electron.ipcRenderer.invoke(
    'pioneer-device-library:compatibility-resolve',
    { runId, ids: [...ids] }
  )
  if (!response.ok) throw new Error(response.error + ' · ' + t('usbCleanupMedia.stale'))
  if (response.result.length !== ids.length) throw stale()
  const byId = new Map(response.result.map((row) => [row.id, row]))
  return ids.map((id) => {
    const row = byId.get(id)
    if (!row || (!row.deviceLibrary && !row.oneLibrary)) throw stale()
    return row
  })
}

const metadata = (song: ISongInfo) =>
  JSON.stringify([
    song.hotCues,
    song.memoryCues,
    song.bpm,
    song.beatGridMap,
    song.rekordboxGridEntries,
    song.timeBasisOffsetMs
  ])

async function verifySongs(runId: string, group: CopyGroup, selection: Map<string, ResolvedTrack>) {
  const ids = Array.from(new Set(group.sources.map((row) => row.id)))
  const rows = await resolveSelection(runId, ids)
  const current = new Map(rows.map((row) => [row.id, row]))
  return group.sources.map(({ id, library }) => {
    const before = selection.get(id)
    const after = current.get(id)
    const expected = before?.[library]
    const song = after?.[library]
    if (
      !expected ||
      !song?.filePath ||
      song.fileMissing ||
      before?.bytes !== after?.bytes ||
      before?.comparison !== after?.comparison ||
      !sameRendererFilePath(expected.filePath, song.filePath) ||
      metadata(expected) !== metadata(song)
    )
      throw stale()
    return song
  })
}

export type ImportRequest = {
  runId: string
  rootPath: string
  selection: Map<string, ResolvedTrack>
  mode: ImportMode
  name: string
  destinations: string[]
  groups: CopyGroup[]
}

export function groupTitle(group: CopyGroup, name: string) {
  const parts = [group.title || name, editionName(group.edition)].filter(Boolean)
  return parts.join(' · ')
}

export async function importToSets(request: ImportRequest, progress: (completed: number) => void) {
  const runtime = useRuntimeStore()
  if (runtime.isProgressing) throw new Error(t('import.waitForTask'))
  const { runId, rootPath, groups, mode, name, selection, destinations } = request
  const platform = runtime.setting.platform || runtime.platform
  if (mode !== 'existing') {
    const error = libraryNodeNameError(name, platform)
    if (error) throw new Error(t(error))
  } else if (new Set(destinations).size !== groups.length) {
    throw new Error(t('library.setDestinationUnavailable'))
  }

  const folders = new Map<string, string>()
  const requireTarget = (uuid: string, type: IDir['type']) => {
    const node = libraryUtils.getLibraryTreeByUUID(uuid)
    if (node?.type !== type) throw new Error(t('library.setDestinationUnavailable'))
    return node
  }

  async function create(group: CopyGroup) {
    const root = runtime.libraryTree.children?.find((node) => node.dirName === 'SetLibrary')
    if (!root) throw new Error(t('library.setDestinationUnavailable'))
    const created: Array<{ parent: IDir; node: IDir }> = []
    const add = (parent: IDir, title: string, type: 'setList' | 'dir') => {
      const children = (parent.children ||= [])
      const safe = sanitizeSetExportNamePart(title) || 'SET'
      const dirName = resolveUniqueChildName(
        children,
        libraryNodeNameError(safe, platform) ? '_' + safe : safe
      )
      const order = children.reduce((max, child) => Math.max(max, child.order || 0), 0) + 1
      const node: IDir = { uuid: uuidV4(), dirName, type, order, children: [] }
      children.push(node)
      created.push({ parent, node })
      return node
    }
    let parent = root
    if (mode === 'structure') {
      const path: string[] = []
      for (const part of [name, ...group.folders]) {
        path.push(part)
        const key = JSON.stringify(path)
        const uuid = folders.get(key)
        parent = uuid ? requireTarget(uuid, 'dir') : add(parent, part, 'dir')
        folders.set(key, parent.uuid)
      }
    }
    const playlist = add(parent, groupTitle(group, name), 'setList')
    try {
      if (!(await libraryUtils.diffLibraryTreeExecuteFileOperation()))
        throw new Error(t('library.setPackageCreatePlaylistFailed'))
    } catch (error) {
      for (const item of created.reverse()) removeChildNode(item.parent, item.node.uuid)
      throw error
    }
    return { uuid: playlist.uuid, created }
  }

  runtime.isProgressing = true
  try {
    for (const [index, group] of groups.entries()) {
      // No stale preview or playlist-view snapshot may be used for a write.
      const songs = await verifySongs(runId, group, selection)
      const { uuid, created } =
        mode === 'existing'
          ? { uuid: requireTarget(destinations[index], 'setList').uuid, created: [] }
          : await create(group)
      try {
        const inserted = await appendExternalSongsToSet(
          {
            playlistUuid: uuid,
            items: songs.map((song) => ({ song, originPathSnapshot: rootPath }))
          },
          true
        )
        if (inserted.length !== songs.length) {
          throw new Error(
            t('usbCleanupMedia.partial', { copied: inserted.length, total: songs.length })
          )
        }
      } catch (error) {
        // A lost reply can arrive after a successful write. Remove only proven-empty,
        // newly created nodes, never an existing SET or an earlier successful group.
        if (
          created.length &&
          !(await loadSetPlaylistSongs(uuid, { requireComplete: true })).length
        ) {
          for (const item of created.reverse()) {
            const current = libraryUtils.getLibraryTreeByUUID(item.node.uuid)
            if (!current || current.children?.length) break
            removeChildNode(requireTarget(item.parent.uuid, item.parent.type), item.node.uuid)
          }
          if (!(await libraryUtils.diffLibraryTreeExecuteFileOperation())) {
            throw new Error(t('pioneer.usbPlaylistSetCleanupFailed', { name }), { cause: error })
          }
        }
        throw error
      }
      progress(index + 1)
    }
  } finally {
    runtime.isProgressing = false
  }
}
