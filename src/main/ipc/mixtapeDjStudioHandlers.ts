import { app, BrowserWindow, dialog, ipcMain, type WebContents } from 'electron'
import path from 'node:path'
import { openDjStudioDatabase, readDjStudioAudio } from '../services/mixtapeDjStudio'

export function registerMixtapeDjStudioHandlers() {
  const databases = new WeakMap<WebContents, Awaited<ReturnType<typeof openDjStudioDatabase>>>()
  ipcMain.handle('mixtape:djstudio-open', async ({ sender }, title: string) => {
    const owner = BrowserWindow.fromWebContents(sender)
    if (!owner) return null
    const pick = await dialog.showOpenDialog(owner, {
      properties: ['openDirectory'],
      title,
      message: title,
      defaultPath: path.join(app.getPath('music'), 'DJ.Studio', 'Database')
    })
    if (pick.canceled) return null
    const db = await openDjStudioDatabase(pick.filePaths[0])
    databases.set(sender, db)
    return db.projects
  })
  ipcMain.handle('mixtape:djstudio-tracks', ({ sender }, key: string) => {
    const db = databases.get(sender)
    if (!db) throw Error('DJ.Studio database closed')
    return db.tracks(key)
  })
  ipcMain.handle('mixtape:djstudio-locate', async ({ sender }) => {
    const owner = BrowserWindow.fromWebContents(sender)
    if (!owner) return null
    const pick = await dialog.showOpenDialog(owner, { properties: ['openFile'] })
    if (pick.canceled) return null
    const audio = await readDjStudioAudio(pick.filePaths[0])
    if (!audio) throw Error('Unreadable audio')
    return audio
  })
}
