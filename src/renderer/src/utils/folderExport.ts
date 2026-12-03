import type { FolderExportOptions, FolderExportSummary } from '@shared/folderExport'
import confirm from '@renderer/components/confirmDialog'
import { toIpcCloneablePayload } from './ipcCloneablePayload'
import { t } from './translate'

async function invokeFolderExport(
  channel: 'exportSongsToDir' | 'exportSongListToDir',
  args: unknown[]
): Promise<FolderExportSummary | undefined> {
  try {
    return await window.electron.ipcRenderer.invoke(channel, ...args)
  } catch (error) {
    await confirm({
      title: t('tracks.exportFailed'),
      content: [error instanceof Error ? error.message : String(error)],
      confirmShow: false
    })
    return undefined
  }
}

export function exportTracksToFolder(
  folder: string,
  deleteAfter: boolean,
  tracks: readonly unknown[],
  options?: FolderExportOptions
) {
  const args = [folder, deleteAfter, toIpcCloneablePayload(tracks)]
  return invokeFolderExport('exportSongsToDir', options ? [...args, options] : args)
}

export function exportPlaylistToFolder(folder: string, deleteAfter: boolean, playlistPath: string) {
  return invokeFolderExport('exportSongListToDir', [folder, deleteAfter, playlistPath])
}

export async function showFolderExportSummary(summary: FolderExportSummary | undefined) {
  if (!summary) return
  const content: string[] = []
  if (summary.total === 0) {
    content.push(t('rekordboxXmlExport.noTracksToExport'))
  } else if (summary.failed || summary.skipped || summary.cancelled) {
    content.push(
      t(summary.cancelled ? 'tracks.exportCancelledSummary' : 'tracks.exportIncompleteSummary', {
        exported: summary.exportedPaths.length,
        failed: summary.failed,
        skipped: summary.skipped
      }),
      ...summary.errorMessages
    )
  }
  if (summary.playlistWriteFailed) content.push(t('tracks.writeExportedPlaylistsFailed'))
  if (summary.libraryUpdateFailed) content.push(t('tracks.exportLibraryUpdateFailed'))
  if (content.length) {
    await confirm({ title: t('tracks.exportTracks'), content, confirmShow: false })
  }
}
