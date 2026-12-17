import type { Ref } from 'vue'
import { t } from '@renderer/utils/translate'
import { EXTERNAL_PLAYLIST_UUID } from '@shared/externalPlayback'
import { RECYCLE_BIN_UUID } from '@shared/recycleBin'
import type { ISongInfo } from 'src/types/globals'
import {
  miniPlayerTrackTarget,
  type MiniPlayerCommand,
  type MiniPlayerHostState,
  type MiniPlayerOverlayKind,
  type MiniPlayerOverlayResult,
  type MiniPlayerOverlayMenuAction,
  type MiniPlayerTransferTarget,
  type MiniPlayerTransferActionMode
} from '@shared/miniPlayerWindow'

export function useMiniPlayerTrackActions({
  hostState,
  song,
  isReadOnlyPlaybackSource,
  isStreamOnlySong,
  showOverlay,
  sendCommand,
  closeLocalMenus
}: {
  hostState: Readonly<Ref<MiniPlayerHostState | null>>
  song: Readonly<Ref<ISongInfo | null | undefined>>
  isReadOnlyPlaybackSource: Readonly<Ref<boolean>>
  isStreamOnlySong: Readonly<Ref<boolean>>
  showOverlay: (kind: MiniPlayerOverlayKind, payload: unknown) => Promise<MiniPlayerOverlayResult>
  sendCommand: (command: MiniPlayerCommand) => void
  closeLocalMenus: () => void
}) {
  const trackTarget = () =>
    miniPlayerTrackTarget(hostState.value?.playingSongListUUID, hostState.value?.song)
  const showHint = async (content: string[]) => {
    await showOverlay('confirm', {
      title: t('dialog.hint'),
      content,
      confirmShow: false,
      innerHeight: 220,
      innerWidth: 400
    })
  }

  const openTransferDialog = async (
    libraryName: MiniPlayerTransferTarget,
    requestedMode: MiniPlayerTransferActionMode = 'move'
  ) => {
    if (libraryName === 'MixtapeLibrary' && song.value?.beatGridStatus === 'no-bpm') {
      void showHint([t('mixtape.noBpmBlocked')])
      return
    }
    const target = trackTarget()
    if (!target) return
    const actionMode = isReadOnlyPlaybackSource.value ? 'copy' : requestedMode
    closeLocalMenus()
    const result = await showOverlay('song-list', { libraryName, actionMode })
    if (result.type !== 'song-list' || !result.uuid) return
    sendCommand({
      type: 'applyTransfer',
      target,
      libraryName,
      actionMode,
      targetUuid: result.uuid
    })
  }

  const handleExport = async () => {
    const target = trackTarget()
    if (!target) return
    closeLocalMenus()
    const copyOnly = isReadOnlyPlaybackSource.value || isStreamOnlySong.value
    const result = await showOverlay('export', {
      title: 'tracks.title',
      forceCopyOnly: copyOnly
    })
    if (result.type !== 'export') return
    sendCommand({
      type: 'export',
      target,
      folderPath: result.folderPath,
      deleteAfter: copyOnly ? false : result.deleteAfter
    })
  }

  const handleDelete = async () => {
    const target = trackTarget()
    if (!target) return
    closeLocalMenus()
    if (isStreamOnlySong.value) {
      await showHint([t('netease.streamOnlyNoFile')])
      return
    }
    if (isReadOnlyPlaybackSource.value) {
      await showHint([t('tracks.readOnlySourceDeleteNotAllowed')])
      return
    }
    let confirmed = false
    if (String(hostState.value?.playingSongListUUID || '') === RECYCLE_BIN_UUID) {
      const result = await showOverlay('confirm', {
        title: t('common.delete'),
        content: [t('tracks.confirmDeletePlaying'), t('tracks.deleteHint')],
        confirmShow: true,
        confirmText: t('recycleBin.permanentlyDelete'),
        destructive: true,
        confirmOnEnter: false,
        innerWidth: 400
      })
      if (result.type !== 'confirm' || !result.ok) return
      confirmed = true
    }
    sendCommand({ type: 'delete', target, ...(confirmed ? { confirmed: true } : {}) })
  }

  const handleDeleteAllAbove = async () => {
    const target = trackTarget()
    if (!target) return
    closeLocalMenus()
    if (isReadOnlyPlaybackSource.value) {
      await showHint([t('tracks.readOnlySourceDeleteNotAllowed')])
      return
    }
    const count = Number(hostState.value?.deleteAllAboveCount || 0)
    if (!(count > 0) || !hostState.value?.canDeleteAllAbove) return
    const aboveRevision = hostState.value.aboveRevision
    const removeAbove = () =>
      sendCommand({ type: 'deleteAllAbove', target, aboveRevision, confirmed: true })
    if (hostState.value?.playingSongListUUID === EXTERNAL_PLAYLIST_UUID) return removeAbove()
    const isRecycle = String(hostState.value?.playingSongListUUID || '') === RECYCLE_BIN_UUID
    const content = [t('tracks.confirmDeleteAllAbovePlaying', { count })]
    if (isRecycle) {
      content.push(t('tracks.confirmDeleteAllAbove'), t('tracks.deleteHint'))
    }
    const result = await showOverlay('confirm', {
      title: t('common.delete'),
      content,
      confirmShow: true,
      confirmText: t(isRecycle ? 'recycleBin.permanentlyDelete' : 'tracks.deleteAllAbove'),
      destructive: true,
      confirmOnEnter: false,
      innerWidth: 400
    })
    if (result.type !== 'confirm' || !result.ok) return
    removeAbove()
  }

  const handleMenuAction = (action: MiniPlayerOverlayMenuAction) => {
    if (action === 'export') {
      void handleExport()
      return
    }
    if (action === 'moveToFilter') {
      void openTransferDialog('FilterLibrary', 'move')
      return
    }
    if (action === 'moveToCurated') {
      void openTransferDialog('CuratedLibrary', 'move')
      return
    }
    if (action === 'copyToFilter') {
      void openTransferDialog('FilterLibrary', 'copy')
      return
    }
    if (action === 'copyToCurated') {
      void openTransferDialog('CuratedLibrary', 'copy')
      return
    }
    if (action === 'addToSet') {
      void openTransferDialog('SetLibrary')
      return
    }
    if (action === 'addToMixtape') {
      void openTransferDialog('MixtapeLibrary')
      return
    }
    if (action === 'delete') {
      void handleDelete()
      return
    }
    if (action === 'deleteAllAbove') {
      void handleDeleteAllAbove()
      return
    }
    if (isStreamOnlySong.value) {
      void showHint([t('netease.streamOnlyNoFile')])
      return
    }
    window.electron.ipcRenderer.send('show-item-in-folder', song.value?.filePath)
  }

  return { trackTarget, handleExport, openTransferDialog, handleDelete, handleMenuAction }
}
