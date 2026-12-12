import mainWindow from '../window/mainWindow'
import { getMixtapeStudioWindow } from '../window/mixtapeWindow'
import { log } from '../log'

// The editing window already applied its transaction. Other views refresh the affected project in place.
export function notifyMixtapeProjectRows(
  playlistId: string | undefined,
  sender: Electron.WebContents
) {
  if (!playlistId) return
  const editor = getMixtapeStudioWindow(playlistId)?.target
  for (const win of [mainWindow.instance, editor]) {
    if (!win || win.isDestroyed() || (win === editor && win.webContents === sender)) continue
    try {
      win.webContents.send('mixtape:roster-changed', playlistId)
    } catch (error) {
      log.error('[mixtape] could not notify project view', error)
    }
  }
}
