import { runSetCueImport } from '@renderer/utils/setCueSelection'
import { v4 as uuidV4 } from 'uuid'
import confirm from '@renderer/components/confirmDialog'
import selectSongList from '@renderer/components/selectSongListDialog'
import {
  removeChildNode,
  resolveUniqueChildName
} from '@renderer/components/libraryItem/setPackageTransfer'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import libraryUtils from '@renderer/utils/libraryUtils'
import emitter from '@renderer/utils/mitt'
import { t } from '@renderer/utils/translate'
import { libraryNodeNameError } from '@shared/libraryNodeName'
import { sanitizeSetExportNamePart } from '@shared/setFolderExportName'
import type {
  PioneerUsbPlaylistImportRequest,
  PioneerUsbPlaylistImportResult
} from '@shared/pioneerUsbPlaylistImport'
import type { IPioneerPlaylistTreeNode } from '../../../../types/globals'

const IMPORT_PLAYLIST_TO_SET_IPC_CHANNEL = 'pioneer-device-library:import-playlist-to-set'

type ImportOutcome = Exclude<PioneerUsbPlaylistImportResult, { status: 'choose-cues' }>
const importWithCueChoice = (request: PioneerUsbPlaylistImportRequest) =>
  runSetCueImport<ImportOutcome>((cueAnswer) =>
    window.electron.ipcRenderer.invoke(
      IMPORT_PLAYLIST_TO_SET_IPC_CHANNEL,
      cueAnswer ? { ...request, cueAnswer } : request
    )
  )

const formatImportErrorMessage = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(
    /^Error invoking remote method 'pioneer-device-library:import-playlist-to-set': (?:Error: )?/,
    ''
  )
}

const showNonImportedResult = async (
  showFailure: (content: string[]) => Promise<unknown>,
  result: Exclude<ImportOutcome, { status: 'imported' }>
) => {
  if (result.status === 'empty') {
    await showFailure([t('pioneer.emptyPlaylist')])
    return
  }
  await showFailure([
    t('pioneer.usbPlaylistMissingAudio', { count: result.count }),
    ...result.tracks.map(
      ({ position, name }) => `${position}. ${name || t('pioneer.historyUnknownTrack')}`
    )
  ])
}

export function getPioneerPlaylistImportSource(
  runtime: ReturnType<typeof useRuntimeStore>,
  node: IPioneerPlaylistTreeNode
): Omit<PioneerUsbPlaylistImportRequest, 'playlistUuid'> | undefined {
  const browser = runtime.pioneerDeviceLibrary
  const libraryType = browser.selectedLibraryType
  if (
    browser.selectedSourceKind !== 'usb' ||
    !browser.selectedSourceRootPath ||
    (libraryType !== 'deviceLibrary' && libraryType !== 'oneLibrary') ||
    node.isFolder ||
    node.isHistory ||
    node.isAllTracks ||
    node.isSmartPlaylist ||
    node.id <= 0
  )
    return
  return {
    rootPath: browser.selectedSourceRootPath,
    usbUuid: browser.usbUuid,
    libraryType,
    playlistId: node.id,
    playlistName: node.name
  }
}

export async function importPioneerPlaylistToSet(
  runtime: ReturnType<typeof useRuntimeStore>,
  source: Omit<PioneerUsbPlaylistImportRequest, 'playlistUuid'>
) {
  const showFailure = (content: string[]) =>
    confirm({ title: t('library.setPackageImportFailedTitle'), content, confirmShow: false })
  if (runtime.isProgressing) {
    await showFailure([t('import.waitForTask')])
    return
  }
  const parent = runtime.libraryTree.children?.find((node) => node.dirName === 'SetLibrary')
  if (!parent) {
    await showFailure([t('library.setDestinationUnavailable')])
    return
  }

  const playlistUuid = uuidV4()
  const platform = runtime.setting.platform || runtime.platform
  const name = sanitizeSetExportNamePart(source.playlistName) || t('pioneer.unnamedUsbPlaylist')
  const children = (parent.children ||= [])
  const dirName = resolveUniqueChildName(
    children,
    libraryNodeNameError(name, platform) ? `_${name}` : name
  )
  const order = children.reduce((max, child) => Math.max(max, child.order || 0), 0) + 1
  const removeEmptySet = async () => {
    const currentParent = libraryUtils.getLibraryTreeByUUID(parent.uuid)
    if (!currentParent?.children?.some((child) => child.uuid === playlistUuid)) return
    removeChildNode(currentParent, playlistUuid)
    if (!(await libraryUtils.diffLibraryTreeExecuteFileOperation())) {
      throw new Error(t('pioneer.usbPlaylistSetCleanupFailed', { name: dirName }))
    }
  }

  runtime.isProgressing = true
  try {
    children.push({ uuid: playlistUuid, dirName, type: 'setList', order, children: [] })
    if (!(await libraryUtils.diffLibraryTreeExecuteFileOperation())) {
      await showFailure([t('library.setPackageCreatePlaylistFailed')])
      return
    }

    let result: ImportOutcome | null
    try {
      result = await importWithCueChoice({
        ...source,
        playlistUuid
      })
    } catch (error) {
      await removeEmptySet()
      throw error
    }
    if (!result || result.status !== 'imported') {
      await removeEmptySet()
      if (!result) return
      await showNonImportedResult(showFailure, result)
      return
    }

    emitter.emit('playlistContentChanged', { uuids: [playlistUuid] })
    emitter.emit('setList/itemsChanged', { uuids: [playlistUuid] })
    await confirm({
      title: t('library.setPackageImportSuccessTitle'),
      content: [
        t('library.setPackageImportSuccessCount', { name: dirName, count: result.count }),
        ...(result.unreadableCues
          ? [t('pioneer.usbPlaylistUnreadableCues', { count: result.unreadableCues })]
          : [])
      ],
      confirmShow: false
    })
  } catch (error) {
    await showFailure([formatImportErrorMessage(error)])
  } finally {
    runtime.isProgressing = false
  }
}

export async function addPioneerPlaylistToExistingSet(
  runtime: ReturnType<typeof useRuntimeStore>,
  source: Omit<PioneerUsbPlaylistImportRequest, 'playlistUuid'>
) {
  const showFailure = (content: string[]) =>
    confirm({ title: t('library.setPackageImportFailedTitle'), content, confirmShow: false })
  if (runtime.isProgressing) {
    await showFailure([t('import.waitForTask')])
    return
  }
  if (runtime.selectSongListDialogShow) return

  const target = await selectSongList({ libraryName: 'SetLibrary', actionMode: 'copy' })
  if (target === 'cancel') return
  if (runtime.isProgressing) {
    await showFailure([t('import.waitForTask')])
    return
  }

  const targetNode = libraryUtils.getLibraryTreeByUUID(target.uuid)
  if (targetNode?.type !== 'setList') {
    await showFailure([t('library.setDestinationUnavailable')])
    return
  }

  runtime.isProgressing = true
  try {
    const result = await importWithCueChoice({
      ...source,
      playlistUuid: target.uuid
    })
    if (!result) return
    if (result.status !== 'imported') {
      await showNonImportedResult(showFailure, result)
      return
    }

    emitter.emit('playlistContentChanged', { uuids: [target.uuid] })
    emitter.emit('setList/itemsChanged', { uuids: [target.uuid] })
    await confirm({
      title: t('library.addToSet'),
      content: [
        t('pioneer.usbPlaylistAddedToSetCount', {
          name: targetNode.dirName,
          count: result.count
        }),
        ...(result.unreadableCues
          ? [t('pioneer.usbPlaylistUnreadableCues', { count: result.unreadableCues })]
          : [])
      ],
      confirmShow: false
    })
  } catch (error) {
    await showFailure([formatImportErrorMessage(error)])
  } finally {
    runtime.isProgressing = false
  }
}
