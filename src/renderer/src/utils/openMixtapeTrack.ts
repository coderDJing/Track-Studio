import libraryUtils from './libraryUtils'

export function openMixtapeTrack(playlistId: string | undefined, itemId: string | undefined) {
  if (!playlistId || !itemId) return
  const project = libraryUtils.getLibraryTreeByUUID(playlistId)
  if (project?.type !== 'mixtapeList') return
  window.electron.ipcRenderer.send('mixtape:open', {
    playlistId,
    playlistPath: libraryUtils.findDirPathByUuid(playlistId),
    playlistName: project.dirName,
    focusItemId: itemId
  })
}
