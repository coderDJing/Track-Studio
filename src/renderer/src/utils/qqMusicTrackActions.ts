import type { ISongInfo } from 'src/types/globals'
import confirm from '@renderer/components/confirmDialog'
import { t } from './translate'
import { localizeQqTracks, qqLastView, queueRow, readLocalQqTrack } from './qqMusic'
import { sameRendererFilePath } from './filePathComparison'
import { startNeteaseAudioConvert, startNeteaseBpmFix } from './neteaseLocalActions'
import { useRuntimeStore } from '@renderer/stores/runtime'

export async function runQqMusicTrackAction(
  action: string,
  playlistId: string,
  playlistName: string,
  selection: ISongInfo[],
  clicked: ISongInfo,
  isCurrent: () => boolean = () => true
) {
  const runtime = useRuntimeStore()
  const owner = qqLastView.owner
  const current = () => owner === qqLastView.owner && isCurrent()
  const prepareTracks = async (songs: ISongInfo[]) => {
    if (!current()) return []
    const byMid = new Map<string, ISongInfo>()
    for (const song of songs) {
      if (song.qqMusicOrigin) byMid.set(song.qqMusicOrigin.mid, song)
    }
    const { items, errors } = await localizeQqTracks(playlistId, [...byMid.keys()], byMid)
    if (!current()) return []
    if (errors.length) {
      await confirm({ title: t('qqMusic.name'), content: errors.slice(0, 3), confirmShow: false })
    }
    return current() ? items : []
  }
  switch (action) {
    case 'similarTracks.menu': {
      const { default: open } = await import('@renderer/components/batchSimilarTracksDialog')
      await open(selection)
      break
    }
    case 'tracks.detectAudioQuality': {
      const [ready] = await prepareTracks([clicked])
      if (!ready) break
      const { detectAudioQualityForFile } = await import('./audioQualityActions')
      await detectAudioQualityForFile({ filePath: ready.filePath, songTitle: ready.title })
      break
    }
    case 'tracks.convertFormat':
      await startNeteaseAudioConvert(selection, runtime.setting.audioExt, prepareTracks)
      break
    case 'bpmFix.menu':
      await startNeteaseBpmFix(selection, prepareTracks)
      break
    case 'tracks.clearTrackCache': {
      const downloaded: ISongInfo[] = []
      for (let i = 0; i < selection.length; i += 16) {
        const batch = selection.slice(i, i + 16)
        const tracks = await Promise.all(
          batch.map((song) =>
            song.qqMusicOrigin ? readLocalQqTrack(song.qqMusicOrigin.mid) : null
          )
        )
        if (!current()) return
        tracks.forEach((track, index) => {
          if (!track?.localFilePath) return
          const song = batch[index]
          downloaded.push(
            sameRendererFilePath(song.filePath, track.localFilePath)
              ? song
              : queueRow(playlistId, track)
          )
        })
      }
      if (!downloaded.length) return
      const { promptAndStartTrackReanalysis } = await import('./trackReanalysis')
      if (!current()) return
      await promptAndStartTrackReanalysis(
        downloaded.map((song) => song.filePath),
        downloaded
      )
      break
    }
    case 'stemSeparation.menu': {
      const [ready] = await prepareTracks([clicked])
      if (!ready) break
      const { default: open } = await import('@renderer/components/libraryStemSeparationDialog')
      await open({ filePath: ready.filePath, songTitle: ready.title })
      break
    }
    case 'rekordboxXmlExport.menuExportSelectedTracks': {
      const { openRekordboxXmlExportForSelectedTracks } = await import('./rekordboxXmlExport')
      await openRekordboxXmlExportForSelectedTracks({
        tracks: selection,
        sourceLibraryName: 'QqMusicLibrary',
        songListUUID: 'qqmusic:pl:' + playlistId,
        playlistName,
        lockMode: 'copy',
        prepareTracks
      })
      break
    }
    case 'rekordboxDesktop.menuCreatePlaylistFromSelectedTracks': {
      const { openRekordboxDesktopPlaylistForSelectedTracks } =
        await import('./rekordboxDesktopPlaylist')
      await openRekordboxDesktopPlaylistForSelectedTracks({
        tracks: selection,
        songListUUID: 'qqmusic:pl:' + playlistId,
        forceKeepSourceTracks: true,
        prepareTracks
      })
      break
    }
    case 'library.writeToSeratoPlaylist':
    case 'library.writeToEngineDjPlaylist':
    case 'library.writeToTraktorPlaylist': {
      const { openExternalLibraryPlaylistForSelectedTracks } =
        await import('./externalLibraryPlaylist')
      await openExternalLibraryPlaylistForSelectedTracks({
        tracks: selection,
        kind:
          action === 'library.writeToEngineDjPlaylist'
            ? 'engineDj'
            : action === 'library.writeToTraktorPlaylist'
              ? 'traktor'
              : 'serato',
        prepareTracks
      })
      break
    }
  }
}
