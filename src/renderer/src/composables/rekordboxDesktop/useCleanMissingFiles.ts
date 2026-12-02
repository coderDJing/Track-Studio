import type { ExternalLibraryKind } from '@shared/externalLibrary'
import emitter from '@renderer/utils/mitt'
import type { Ref, ComputedRef } from 'vue'
import confirm from '@renderer/components/confirmDialog'
import { ensureRekordboxDesktopWriteAvailable } from '@renderer/utils/rekordboxDesktopWriteAvailability'
import {
  clearRekordboxSourceCache,
  clearRekordboxSourceCachesByKind
} from '@renderer/utils/rekordboxLibraryCache'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import type { RekordboxDesktopRemovePlaylistTracksResponse } from '@shared/rekordboxDesktopPlaylist'
import type { IPioneerPlaylistTrack, IPioneerPlaylistTreeNode } from '../../../../types/globals'
import { t } from '@renderer/utils/translate'

export const useCleanMissingFiles = (params: {
  isDesktopSource: ComputedRef<boolean>
  externalSource: () => { kind: ExternalLibraryKind; path: string; sourceKey: string } | null
  dialogWriting: Ref<boolean>
  runWithDialogWriting: <T>(task: () => Promise<T>) => Promise<T>
  refreshTree: (preferredPlaylistId?: number) => Promise<void>
  showFailureDialog: (message: string, logPath?: string) => Promise<void>
}) => {
  const cleanMissingFilesFromPlaylist = async (node: IPioneerPlaylistTreeNode) => {
    const external = params.externalSource()
    if ((!external && !params.isDesktopSource.value) || params.dialogWriting.value) return
    const playlistId = Number(node.id) || 0
    if (playlistId <= 0) return

    await params.runWithDialogWriting(async () => {
      try {
        const ipc = window.electron.ipcRenderer
        const rowKeys: string[] = external
          ? await ipc.invoke('external-library:missing-rows', {
              ...external,
              externalId: node.externalId
            })
          : (
              (
                await ipc.invoke(
                  buildRekordboxSourceChannel('desktop', 'load-playlist-tracks'),
                  playlistId
                )
              ).tracks as IPioneerPlaylistTrack[]
            )
              .filter((track) => track.fileMissing)
              .map((track) => track.rowKey)
        if (!rowKeys.length) {
          await confirm({
            title: t('pioneer.cleanMissingFilesFinished'),
            content: [t('pioneer.cleanMissingFilesNone')],
            confirmShow: false
          })
          return
        }
        const confirmResult = await confirm({
          confirmText: t('pioneer.cleanMissingFiles'),
          title: t('pioneer.cleanMissingFilesConfirmTitle'),
          content: [t('pioneer.cleanMissingFilesConfirm', { count: rowKeys.length })]
        })
        if (confirmResult !== 'confirm') return
        if (external && params.externalSource()?.sourceKey !== external.sourceKey) return
        if (
          !external &&
          (!params.isDesktopSource.value || !(await ensureRekordboxDesktopWriteAvailable('edit')))
        )
          return
        const response = (
          external
            ? await ipc.invoke('external-library:mutate', {
                ...external,
                externalId: node.externalId,
                operation: 'remove-tracks',
                missingOnly: true,
                rowKeys
              })
            : await ipc.invoke(buildRekordboxSourceChannel('desktop', 'remove-playlist-tracks'), {
                playlistId,
                rowKeys
              })
        ) as RekordboxDesktopRemovePlaylistTracksResponse
        if (!response.ok) {
          await params.showFailureDialog(response.summary.errorMessage, response.summary.logPath)
          return
        }
        if (external) {
          clearRekordboxSourceCache(`external-library::${external.kind}::${external.sourceKey}`)
          emitter.emit('dj-library:refresh-selected-playlist', {
            sourceKey: external.sourceKey,
            playlistId
          })
        } else {
          clearRekordboxSourceCachesByKind('desktop')
          await params.refreshTree(playlistId)
        }
        await confirm({
          title: t('pioneer.cleanMissingFilesFinished'),
          content: [
            t('pioneer.cleanMissingFilesRemovedCount', {
              count: response.summary.removedCount ?? rowKeys.length
            })
          ],
          confirmShow: false
        })
      } catch (error: unknown) {
        await confirm({
          title: t('common.error'),
          content: [error instanceof Error ? error.message : String(error)],
          confirmShow: false
        })
      }
    })
  }

  return { cleanMissingFilesFromPlaylist }
}
