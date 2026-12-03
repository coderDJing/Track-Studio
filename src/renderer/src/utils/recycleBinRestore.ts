import choiceDialog from '@renderer/components/choiceDialog'
import confirm from '@renderer/components/confirmDialog'
import selectSongListDialog from '@renderer/components/selectSongListDialog'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import type { RecycleBinRestoreRequest, RecycleBinRestoreSummary } from '@shared/recycleBin'
import { RendererFilePathSet } from './filePathComparison'
import { applyRecycleBinRemoval } from './recycleBinActions'
import { t } from './translate'

function describeFiles(paths: string[]) {
  return paths
    .slice(0, 3)
    .map((file) => file.split(/[\\/]/).at(-1) || file)
    .join('、')
}

export function describeRecycleBinRestore(summary: RecycleBinRestoreSummary): string[] {
  if (
    summary.total <= 1 &&
    !summary.missingPlaylist &&
    !summary.missingFile &&
    !summary.missingRecord &&
    !summary.failed &&
    !summary.libraryUpdateFailed &&
    !summary.renamedPaths?.length
  )
    return []
  const content = [t('recycleBin.restoreSummarySuccess', { count: summary.restored })]
  if (summary.missingPlaylist)
    content.push(t('recycleBin.restoreSummaryMissingPlaylist', { count: summary.missingPlaylist }))
  if (summary.missingFile)
    content.push(t('recycleBin.restoreSummaryMissingFile', { count: summary.missingFile }))
  if (summary.missingRecord)
    content.push(t('recycleBin.restoreSummaryMissingRecord', { count: summary.missingRecord }))
  if (summary.failed) content.push(t('recycleBin.restoreSummaryFailed', { count: summary.failed }))
  if (summary.failedPaths?.length)
    content.push(
      t('recycleBin.restoreFailedExamples', { names: describeFiles(summary.failedPaths) })
    )
  if (summary.renamedPaths?.length)
    content.push(
      t('recycleBin.restoreRenamed', {
        count: summary.renamedPaths.length,
        names: describeFiles(summary.renamedPaths)
      })
    )
  if (summary.libraryUpdateFailed) content.push(t('recycleBin.restoreSummaryUpdateFailed'))
  return content
}

async function chooseRestorePlaylist() {
  const library = await choiceDialog({
    title: t('recycleBin.restoreChoosePlaylist'),
    content: [t('recycleBin.restoreChooseLibrary')],
    options: [
      { key: 'enter', label: t('library.filter') },
      { key: 'reset', label: t('library.curated') },
      { key: 'cancel', label: t('common.cancel') }
    ]
  })
  if (library === 'cancel') return null
  const selected = await selectSongListDialog({
    libraryName: library === 'reset' ? 'CuratedLibrary' : 'FilterLibrary',
    dialogTitle: t('recycleBin.restoreChoosePlaylist'),
    confirmLabel: t('recycleBin.restoreConfirm')
  })
  return selected === 'cancel' ? null : selected.uuid
}

export async function restoreRecycleBinSelection(
  runtime: ReturnType<typeof useRuntimeStore>,
  filePaths: string[]
): Promise<string[]> {
  if (!filePaths.length) return []
  if (runtime.isProgressing) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('import.waitForTask')],
      confirmShow: false
    })
    return []
  }

  const removed = new RendererFilePathSet()
  async function restore(payload: RecycleBinRestoreRequest): Promise<RecycleBinRestoreSummary> {
    const summary: RecycleBinRestoreSummary = await window.electron.ipcRenderer.invoke(
      'recycleBin:restore',
      payload
    )
    for (const file of summary.removedPaths) removed.add(file)
    applyRecycleBinRemoval(runtime, summary.removedPaths, summary.playlistUuids)
    return summary
  }
  const showResult = async (summary: RecycleBinRestoreSummary, canChoosePlaylist: boolean) => {
    const content = describeRecycleBinRestore(summary)
    if (!content.length) return false
    const title = t('recycleBin.restoreSummaryTitle')
    if (!canChoosePlaylist || !summary.missingPlaylistPaths?.length) {
      await confirm({ title, content, confirmShow: false })
      return false
    }
    return (
      (await confirm({
        title,
        content,
        confirmText: t('recycleBin.restoreChoosePlaylist'),
        cancelText: t('common.close'),
        confirmOnEnter: false
      })) === 'confirm'
    )
  }

  runtime.isProgressing = true
  try {
    const summary = await restore({ filePaths })
    if (await showResult(summary, true)) {
      const targetPlaylistUuid = await chooseRestorePlaylist()
      if (targetPlaylistUuid) {
        const redirected = await restore({
          filePaths: summary.missingPlaylistPaths,
          targetPlaylistUuid
        })
        await showResult(redirected, false)
      }
    }
  } catch (error) {
    await confirm({
      title: t('recycleBin.restoreSummaryTitle'),
      content: [error instanceof Error ? error.message : String(error)],
      confirmShow: false
    })
  } finally {
    runtime.isProgressing = false
  }
  return [...removed]
}
