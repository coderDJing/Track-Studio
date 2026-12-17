import confirm from '@renderer/components/confirmDialog'
import type { ISongInfo } from 'src/types/globals'
import type { PioneerUsbSongEdit, PioneerUsbSongEditResponse } from '@shared/pioneerUsbEditing'
import { showPioneerUsbWriteError, prepareAndApplyPioneerUsbWrite } from './pioneerUsbWrite'
import { t } from './translate'
import emitter from './mitt'

export const isEditablePioneerUsbSong = (song: ISongInfo | null | undefined): boolean =>
  Boolean(
    song?.externalSourceKind === 'usb' &&
    song.pioneerUsbSource?.rootPath &&
    ['deviceLibrary', 'oneLibrary', 'engineLibrary'].includes(song.pioneerUsbSource.libraryType) &&
    Number.isSafeInteger(song.pioneerUsbSource.trackId) &&
    song.pioneerUsbSource.trackId > 0
  )

export const canEditSongCues = (song: ISongInfo | null | undefined) =>
  Boolean(
    song?.filePath &&
    song.externalSourceKind !== 'desktop' &&
    (song.externalSourceKind !== 'usb' || isEditablePioneerUsbSong(song))
  )

/**
 * 提交一次 U 盘曲目编辑并处理共享分析文件确认；失败时抛出错误，由调用方决定如何提示。
 * 返回 null 表示用户取消了共享分析文件确认。
 */
export const requestPioneerUsbSongEdit = async (
  song: ISongInfo,
  edit: PioneerUsbSongEdit,
  options?: { emitChanged?: boolean }
) => {
  if (!isEditablePioneerUsbSong(song) || !song.pioneerUsbSource) return null
  const request = {
    source: { ...song.pioneerUsbSource },
    filePath: song.filePath,
    edit: JSON.parse(JSON.stringify(edit))
  }
  const save = async (sharedAnalysisRevision?: string) =>
    (await window.electron.ipcRenderer.invoke(
      'pioneer-device-library:edit-song',
      sharedAnalysisRevision ? { ...request, sharedAnalysisRevision } : request
    )) as PioneerUsbSongEditResponse
  let response = await save()
  if (!response.ok && response.sharedAnalysisRevision) {
    if (
      (await confirm({
        title: t('pioneerUsb.sharedTitle'),
        confirmText: t('common.confirm'),
        content: [t('pioneerUsb.sharedAnalysis'), t('pioneerUsb.keepConnected')],
        confirmOnEnter: false,
        innerWidth: 560,
        innerHeight: 0
      })) !== 'confirm'
    )
      return null
    response = await save(response.sharedAnalysisRevision)
  }
  if (!response.ok) throw new Error(response.error)
  if (options?.emitChanged !== false) {
    emitter.emit('pioneerUsb/changed', { rootPath: song.pioneerUsbSource.rootPath })
  }
  return response.result
}

/** The source travels with the loaded song; changing the browser selection cannot redirect a save. */
export const editPioneerUsbSong = async (song: ISongInfo, edit: PioneerUsbSongEdit) => {
  try {
    return await requestPioneerUsbSongEdit(song, edit)
  } catch (error) {
    await showPioneerUsbWriteError(error)
    return null
  }
}

export const deletePioneerUsbSong = async (song: ISongInfo): Promise<boolean> => {
  if (!isEditablePioneerUsbSong(song) || !song.pioneerUsbSource) return false
  const result = await prepareAndApplyPioneerUsbWrite(
    {
      rootPath: song.pioneerUsbSource.rootPath,
      usbUuid: song.pioneerUsbSource.usbUuid,
      libraryType: song.pioneerUsbSource.libraryType,
      operation: { kind: 'delete-tracks', trackIds: [song.pioneerUsbSource.trackId] }
    },
    `${t('tracks.deleteTracks')}: ${song.title || song.fileName}`
  )
  if (!result) return false
  emitter.emit('pioneerUsb/changed', { rootPath: song.pioneerUsbSource.rootPath })
  return true
}
