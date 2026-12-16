import choiceDialog from '@renderer/components/choiceDialog'
import { t } from '@renderer/utils/translate'
import { delSongsViaSend, type DeleteSummary } from '@renderer/utils/recycleBinActions'
import { RendererFilePathMap, RendererFilePathSet } from './filePathComparison'
import type { DjSourceRecyclePlan, SetSourceRecycleRequest } from '@shared/djSourceRecycle'

export type DjWriteSource = {
  songListPath?: string
  songListPathByFilePath?: Record<string, string>
  sourceType?: string
}

export const chooseSourceRetentionMode = async (params: {
  target: {
    mode: 'create' | 'append'
    playlistName?: string
    playlistId?: number
    externalId?: string
  }
  title?: string
  trackCount?: number
  storageDir: string
}) => {
  const name =
    params.target.playlistName || String(params.target.playlistId ?? params.target.externalId ?? '')
  const content = [
    params.target.mode === 'append'
      ? t('rekordboxDesktop.confirmAppendPlaylistName', {
          name: name
        })
      : t('rekordboxDesktop.confirmPlaylistName', { name: name }),
    typeof params.trackCount === 'number' && params.trackCount > 0
      ? t('rekordboxDesktop.confirmTrackCount', { count: params.trackCount })
      : t('rekordboxDesktop.confirmTrackCountUnknown'),
    t('rekordboxDesktop.storageDirConfirmLine', { path: params.storageDir }),
    t('rekordboxDesktop.keepSourceQuestion')
  ]

  return await choiceDialog({
    title: params.title ?? t('rekordboxDesktop.confirmTitle'),
    content,
    options: [
      { key: 'enter', label: t('rekordboxDesktop.keepSourceTracks') },
      {
        key: 'reset',
        label: t('rekordboxDesktop.deleteSourceTracksToRecycleBin'),
        destructive: true
      },
      { key: 'cancel', label: t('common.cancel') }
    ],
    innerWidth: 620,
    innerHeight: 260
  })
}

export type DjSourceRecycleResult = {
  removedPaths: string[]
  removedSetItemIds: string[]
  recycledCount: number
  retained: number
  failed: number
}

export const deleteSourceTracksAfterWrite = async (params: {
  sourceFilePaths: string[]
  setItems?: SetSourceRecycleRequest['items']
  deletePayload?: DjWriteSource
  recyclePlan?: DjSourceRecyclePlan
}): Promise<DjSourceRecycleResult> => {
  const result: DjSourceRecycleResult = {
    removedPaths: [],
    removedSetItemIds: [],
    recycledCount: 0,
    retained: 0,
    failed: 0
  }
  const sourcePaths = new RendererFilePathSet(params.sourceFilePaths)
  const items = (params.setItems ?? []).filter((item) => sourcePaths.has(item.filePath))
  const setPaths = new RendererFilePathSet(items.map((item) => item.filePath))
  const collect = (summary: DeleteSummary, requestedCount: number) => {
    const paths = Array.isArray(summary.removedPaths) ? summary.removedPaths : []
    result.removedPaths.push(...paths)
    result.recycledCount += summary.recycledCount ?? paths.length
    result.retained += summary.retained ?? 0
    result.failed += Math.max(
      0,
      requestedCount - (summary.success ?? 0),
      (summary.failed ?? 0) + (summary.skipped ?? 0)
    )
  }

  if (items.length) {
    const itemCount = new Set(items.map((item) => item.itemId)).size
    try {
      const summary = (await window.electron.ipcRenderer.invoke('setList:recycle-item-files', {
        items,
        recyclePlan: params.recyclePlan
      } satisfies SetSourceRecycleRequest)) as DeleteSummary & { removedSetItemIds?: string[] }
      collect(summary, itemCount)
      if (Array.isArray(summary.removedSetItemIds))
        result.removedSetItemIds.push(...summary.removedSetItemIds)
    } catch {
      result.failed += itemCount
    }
  }

  const filePaths = [...sourcePaths].filter((file) => !setPaths.has(file))
  if (filePaths.length) {
    const pathMapEntries = Object.entries(params.deletePayload?.songListPathByFilePath || {})
    if (pathMapEntries.length > 0) {
      const pathMap = new RendererFilePathMap<string>(pathMapEntries)
      const groups = new Map<string, { songListPath?: string; paths: string[] }>()
      for (const file of filePaths) {
        const songListPath = pathMap.get(file) || params.deletePayload?.songListPath
        const key = songListPath || ''
        let group = groups.get(key)
        if (!group) {
          group = { songListPath, paths: [] }
          groups.set(key, group)
        }
        group.paths.push(file)
      }
      for (const group of groups.values()) {
        const payload =
          params.recyclePlan || group.songListPath || params.deletePayload?.sourceType
            ? {
                filePaths: group.paths,
                ...(group.songListPath ? { songListPath: group.songListPath } : {}),
                ...(params.deletePayload?.sourceType
                  ? { sourceType: params.deletePayload.sourceType }
                  : {}),
                recyclePlan: params.recyclePlan
              }
            : group.paths
        collect(await delSongsViaSend(payload), group.paths.length)
      }
    } else {
      const payload =
        params.recyclePlan || params.deletePayload?.songListPath || params.deletePayload?.sourceType
          ? { filePaths, ...params.deletePayload, recyclePlan: params.recyclePlan }
          : filePaths
      collect(await delSongsViaSend(payload), filePaths.length)
    }
  }
  return result
}

export function getDjSourceRecycleMessages(result?: DjSourceRecycleResult): string[] {
  if (!result) return []
  const lines: string[] = []
  if (result.recycledCount)
    lines.push(t('rekordboxDesktop.deleteSourceSuccessCount', { count: result.recycledCount }))
  if (result.retained)
    lines.push(t('rekordboxDesktop.deleteSourceRetainedCount', { count: result.retained }))
  if (result.failed)
    lines.push(t('rekordboxDesktop.deleteSourceFailedCount', { count: result.failed }))
  return lines
}
