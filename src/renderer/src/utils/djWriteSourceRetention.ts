import choiceDialog from '@renderer/components/choiceDialog'
import confirm from '@renderer/components/confirmDialog'
import { t } from '@renderer/utils/translate'
import { delSongsViaSend } from '@renderer/utils/recycleBinActions'

export type DjWriteSource = {
  songListPath?: string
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
      { key: 'reset', label: t('rekordboxDesktop.deleteSourceTracksToRecycleBin') },
      { key: 'cancel', label: t('common.cancel') }
    ],
    innerWidth: 620,
    innerHeight: 260
  })
}

export const deleteSourceTracksAfterWrite = async (params: {
  sourceFilePaths: string[]
  setItemIds?: string[]
  deletePayload?: DjWriteSource
}) => {
  const setItemIds = Array.isArray(params.setItemIds)
    ? params.setItemIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : []
  if (setItemIds.length > 0) {
    const summary = (await window.electron.ipcRenderer.invoke(
      'setList:recycle-item-files',
      setItemIds
    )) as {
      success?: number
      failed?: number
      removedPaths?: string[]
      removedSetItemIds?: string[]
    }
    const failed = Number(summary?.failed || 0)
    if (failed > 0) {
      await confirm({
        title: t('rekordboxDesktop.deleteSourceFailedTitle'),
        content: [
          t('rekordboxDesktop.deleteSourceSuccessCount', { count: Number(summary?.success || 0) }),
          t('rekordboxDesktop.deleteSourceFailedCount', { count: failed })
        ],
        confirmShow: false,
        innerHeight: 0
      })
    }
    return {
      removedPaths: Array.isArray(summary?.removedPaths) ? summary.removedPaths : [],
      removedSetItemIds: Array.isArray(summary?.removedSetItemIds) ? summary.removedSetItemIds : []
    }
  }

  const payload =
    params.deletePayload?.songListPath || params.deletePayload?.sourceType
      ? {
          filePaths: params.sourceFilePaths,
          songListPath: params.deletePayload?.songListPath,
          sourceType: params.deletePayload?.sourceType
        }
      : params.sourceFilePaths
  const summary = await delSongsViaSend(payload)
  const removedPaths = Array.isArray(summary?.removedPaths) ? summary.removedPaths : []
  const failed = Number(summary?.failed || 0)
  if (failed > 0) {
    await confirm({
      title: t('rekordboxDesktop.deleteSourceFailedTitle'),
      content: [
        t('rekordboxDesktop.deleteSourceSuccessCount', { count: Number(summary?.success || 0) }),
        t('rekordboxDesktop.deleteSourceFailedCount', { count: failed })
      ],
      confirmShow: false,
      innerHeight: 0
    })
  }
  return { removedPaths, removedSetItemIds: [] }
}
