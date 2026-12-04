import { ipcMain } from 'electron'
import globalSongSearch from '../services/globalSongSearch'
import { resolveCanonicalSongBeatGridV2 } from '../../shared/songAnalysisCompleteness'
import type { MixtapePickerTrack } from '../../shared/mixtapePicker'
import { mainFilePathKey } from '../filePathComparison'
import type { ISongInfo } from '../../types/globals'

export function registerMixtapePickerHandlers() {
  const scans = new Map<number, string>()
  ipcMain.handle(
    'mixtape:picker-catalog',
    async ({ sender }, request: { token: string; cancel?: boolean }) => {
      if (typeof request?.token !== 'string' || !request.token)
        throw new Error('Missing catalog request')
      const id = sender.id,
        token = request.token
      const clear = () => {
        if (scans.get(id) === token) scans.delete(id)
      }
      if (request.cancel) {
        clear()
        return
      }
      scans.set(id, token)
      sender.once('destroyed', clear)
      let failed = 0
      try {
        for (const playlist of globalSongSearch.getManagedSongLists()) {
          if (scans.get(id) !== token) break
          let songs: ISongInfo[]
          try {
            songs = await globalSongSearch.readManagedSongList(playlist)
          } catch (error) {
            failed++
            console.error('[mixtape] Could not read picker playlist', error)
            continue
          }
          if (scans.get(id) !== token || sender.isDestroyed()) break
          const items: MixtapePickerTrack[] = []
          for (const song of songs) {
            if (!song.filePath || song.fileMissing || song.neteasePendingDownload) continue
            const grid = resolveCanonicalSongBeatGridV2(song)
            if (grid.kind === 'no-bpm') continue
            items.push({
              filePath: song.filePath,
              fileName: song.fileName,
              title: song.title || song.fileName,
              artist: song.artist || '',
              genre: song.genre || '',
              duration: song.duration,
              key: song.key || '',
              bpm: grid.kind === 'grid' ? grid.bpm : undefined,
              energy: song.energyScore,
              playlistId: playlist.uuid,
              playlistPath: playlist.relPath.replaceAll('\\', '/')
            })
          }
          if (items.length) sender.send('mixtape:picker-page', { token, items })
        }
        return failed
      } finally {
        clear()
        sender.removeListener('destroyed', clear)
      }
    }
  )

  // Recheck each selected playlist against disk before constructing append items.
  ipcMain.handle(
    'mixtape:picker-resolve',
    async (_event, requested: { filePath: string; playlistId: string }[]) => {
      if (!Array.isArray(requested)) throw new Error('Invalid track selection')
      const playlists = new Map(globalSongSearch.getManagedSongLists().map((p) => [p.uuid, p]))
      const grouped = new Map<string, Set<string>>()
      for (const row of requested) {
        if (!playlists.has(row?.playlistId) || typeof row.filePath !== 'string')
          throw new Error('Source playlist changed')
        const paths = grouped.get(row.playlistId) ?? new Set<string>()
        paths.add(mainFilePathKey(row.filePath))
        grouped.set(row.playlistId, paths)
      }
      const verified = new Map<string, ISongInfo>()
      for (const [id, paths] of grouped) {
        for (const song of await globalSongSearch.readManagedSongList(playlists.get(id)!)) {
          const key = mainFilePathKey(song.filePath)
          if (paths.has(key) && !song.fileMissing && !song.neteasePendingDownload)
            verified.set(id + '\0' + key, { ...song, cover: null })
        }
      }
      return requested.map((r) => {
        const song = verified.get(r.playlistId + '\0' + mainFilePathKey(r.filePath))
        if (!song) throw new Error('Selected track is no longer in the playlist')
        return song
      })
    }
  )
}
