import { registerMixtapeReplacement } from './mixtapeReplacement'
import { dialog, ipcMain, type BrowserWindow } from 'electron'
import type { StudioSourceRequest, StudioSourceResult } from '../../shared/mixtapeStudioSource'
import { mainFilePathKey } from '../filePathComparison'
import mainWindow from '../window/mainWindow'
import { getMixtapeStudioWindow } from '../window/mixtapeWindow'
import { listMixtapeItemsByItemIds } from '../mixtapeDb'
import {
  findStudioSourceLocation,
  isStudioSourcePresent,
  relinkStudioSource,
  studioSourceAudioExtensions
} from '../services/mixtapeStudioSource'
import { getMixtapeVaultRootAbs, isUnderPath } from '../services/libraryStemAssetStorage'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import { getStudioExportPicker } from '../services/mixtapeStudioExports'

function focus(window: BrowserWindow) {
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

export function registerMixtapeStudioPicker() {
  registerMixtapeReplacement()
  const chooseOpen = new WeakSet<BrowserWindow>()

  ipcMain.handle('mixtape:studio-show-project', ({ sender }, request?: StudioSourceRequest) => {
    if (typeof request?.playlistId !== 'string' || typeof request.itemId !== 'string') return false
    const editor = getMixtapeStudioWindow(request.playlistId)
    const host = mainWindow.instance
    if (editor?.target.webContents !== sender || !host || host.isDestroyed()) return false
    const [item] = request.itemId
      ? listMixtapeItemsByItemIds(request.playlistId, [request.itemId])
      : []
    if (request.itemId && !item) return false
    focus(host)
    host.webContents.send('mixtape:studio-show-project', {
      songListUUID: request.playlistId,
      filePath: item?.filePath,
      rowKey: item?.id
    })
    return true
  })

  const authorizedSource = (sender: Electron.WebContents, request?: StudioSourceRequest) => {
    if (typeof request?.playlistId !== 'string' || typeof request.itemId !== 'string') return null
    const editor = getMixtapeStudioWindow(request.playlistId)
    if (!editor || editor.target.webContents !== sender) return null
    const [item] = listMixtapeItemsByItemIds(request.playlistId, [request.itemId])
    return item ? { editor, item, request } : null
  }

  ipcMain.handle(
    'mixtape:studio-locate-source',
    async ({ sender }, request?: StudioSourceRequest): Promise<StudioSourceResult> => {
      const source = authorizedSource(sender, request)
      if (!source) return 'unavailable'
      if (!(await isStudioSourcePresent(source.item.filePath))) return 'missing'
      const location = await findStudioSourceLocation(source.item)
      const host = mainWindow.instance
      if (!host || host.isDestroyed()) return 'unavailable'
      if (!location) {
        const vault = getMixtapeVaultRootAbs()
        return vault && isUnderPath(vault, source.item.filePath) ? 'managed' : 'unavailable'
      }
      const current = authorizedSource(sender, request)
      if (
        !current ||
        mainFilePathKey(current.item.filePath) !== mainFilePathKey(source.item.filePath)
      )
        return 'unavailable'
      focus(host)
      host.webContents.send('mixtape:studio-focus-source', location)
      return 'located'
    }
  )

  ipcMain.handle(
    'mixtape:studio-relink-source',
    async ({ sender }, request?: StudioSourceRequest): Promise<StudioSourceResult> => {
      assertLibraryMergeMutationAllowed()
      const source = authorizedSource(sender, request)
      if (!source) return 'unavailable'
      if (await isStudioSourcePresent(source.item.filePath)) return 'ready'
      const owner = source.editor.target
      if (owner.isDestroyed() || chooseOpen.has(owner)) return 'cancelled'
      chooseOpen.add(owner)
      try {
        const result = await dialog.showOpenDialog(owner, {
          defaultPath: source.item.filePath,
          properties: ['openFile'],
          filters: [
            { name: 'Audio', extensions: studioSourceAudioExtensions().map((ext) => ext.slice(1)) }
          ]
        })
        const selected = result.filePaths[0]
        if (result.canceled || !selected) return 'cancelled'
        return await relinkStudioSource(
          source.request,
          source.item.filePath,
          selected,
          () =>
            !owner.isDestroyed() &&
            getMixtapeStudioWindow(source.request.playlistId)?.target === owner
        )
      } finally {
        chooseOpen.delete(owner)
      }
    }
  )

  ipcMain.handle('mixtape:studio-choose-export-playlist', ({ sender }, id: unknown) => {
    if (typeof id !== 'string') return false
    const host = mainWindow.instance
    if (!host || host.isDestroyed()) return false
    const picker = getStudioExportPicker(host.webContents, sender, id)
    if (!picker) return false
    focus(host)
    host.webContents.send('mixtape:studio-pick-export-playlist', picker)
    return true
  })
}
