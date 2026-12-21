import { prepareSetCueImport } from '../services/setCueImport'
import type { SetCueAnswer } from '../../shared/setCueSelection'
import { ipcMain } from 'electron'
import path from 'node:path'
import { stat } from 'node:fs/promises'
import type { SetMatchTrack } from '../../shared/pastedSet'
import engine from '../services/globalSongSearch'
import { buildSetAnalysisSnapshot } from '../services/setAnalysisSnapshot'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'
import { loadSongCacheEntry } from '../libraryCacheDb'
import { findLibraryNodeByPath, loadLibraryNodes } from '../libraryTreeDb'
import { appendSetItems, countSetItemsByPlaylist } from '../setListDb'
import { getCoreFsDirName } from '../coreLibraries'
import store from '../store'

export function registerPastedSetHandlers() {
  const searches = new Map<number, string>()
  ipcMain.handle('setList:match-catalog', async ({ sender }, requestId: string) => {
    const senderId = sender.id
    searches.set(senderId, requestId)
    try {
      return await engine.getSetMatchCatalog(
        () => sender.isDestroyed() || searches.get(senderId) !== requestId
      )
    } finally {
      if (searches.get(senderId) === requestId) searches.delete(senderId)
    }
  })
  ipcMain.handle('setList:cancel-match-catalog', ({ sender }, requestId: string) => {
    if (searches.get(sender.id) === requestId) searches.delete(sender.id)
  })
  ipcMain.handle(
    'setList:append-matches',
    async (_event, uuid: string, tracks: SetMatchTrack[], cueAnswer?: SetCueAnswer) => {
      assertLibraryMergeMutationAllowed()
      if (!Array.isArray(tracks) || !tracks.length) throw new Error('Invalid selection')
      const root = store.databaseDir
      const sources = new Set([
        getCoreFsDirName('FilterLibrary'),
        getCoreFsDirName('CuratedLibrary')
      ])
      const songs = []
      for (const track of tracks) {
        const listPath = path.resolve(root, track.songListPath)
        const source = path.relative(path.join(root, 'library'), listPath).split(path.sep)[0]
        const relative = path.relative(listPath, track.filePath)
        if (
          !sources.has(source) ||
          !relative ||
          relative.startsWith('..' + path.sep) ||
          relative === '..' ||
          path.isAbsolute(relative) ||
          !path.isAbsolute(track.filePath) ||
          findLibraryNodeByPath(track.songListPath, root)?.uuid !== track.songListUUID
        ) {
          throw new Error('Source playlist changed')
        }
        const [info, file] = await Promise.all([
          loadSongCacheEntry(listPath, track.filePath),
          stat(track.filePath)
        ])
        if (
          !info ||
          !file.isFile() ||
          info.size !== file.size ||
          Math.abs(info.mtimeMs - file.mtimeMs) >= 1 ||
          (info.info.artist || '').trim() !== track.artist ||
          (info.info.title || track.fileName).trim() !== track.title
        ) {
          throw new Error('Source file changed: ' + track.fileName)
        }
        songs.push(info.info)
      }
      const selection = prepareSetCueImport(songs, cueAnswer)
      if (selection.status === 'choose-cues') return selection
      const items = tracks.map((track, index) => ({
        filePath: track.filePath,
        originPlaylistUuid: track.songListUUID,
        originPathSnapshot: track.songListPath,
        analysis: buildSetAnalysisSnapshot(selection.songs[index])
      }))
      assertLibraryMergeMutationAllowed()
      if (
        store.databaseDir !== root ||
        !loadLibraryNodes(root)?.some(
          (node) => node.uuid === uuid && node.nodeType === 'setList'
        ) ||
        countSetItemsByPlaylist(uuid) !== 0
      )
        throw new Error('Destination changed')
      if (appendSetItems(uuid, items).length !== items.length) throw new Error('SET write failed')
      return { status: 'imported' }
    }
  )
}
