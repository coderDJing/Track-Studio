import confirm from '@renderer/components/confirmDialog'
import openPlaylistImportDialog from '@renderer/components/streamingPlaylistImportDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import type { QqTrack } from '@shared/qqMusic'
import type { LibraryTransferTarget } from './libraryTransfer'
import { appendDownloadedFilesToMixtape } from './mixtapePlaylistAppend'
import { formatBytes } from './neteaseLocalFiles'
import { copyQqTracksToLibrary, localizeQqTracks, qqLastView } from './qqMusic'
import { readQqPlaylistTracks } from './qqMusicCatalogView'
import { appendExternalSongsToSet } from './setCustody'
import { t } from './translate'

function formatPlaylistEstimate(tracks: QqTrack[]) {
  const sizes = tracks.map((track) => track.localBytes || track.estimatedBytes || 0)
  const known = sizes.filter((size) => size > 0)
  const count = tracks.length
  if (!known.length) return t('qqMusic.importCount', { count })
  return t(known.length === count ? 'qqMusic.importSize' : 'qqMusic.importPartialSize', {
    count,
    known: known.length,
    size: formatBytes(known.reduce((sum, bytes) => sum + bytes, 0))
  })
}

export async function importQqPlaylist(playlistId: string, target: LibraryTransferTarget) {
  const owner = qqLastView.owner
  const tracks = readQqPlaylistTracks(playlistId)
  const destination = await openPlaylistImportDialog({
    source: 'qqmusic',
    libraryName: target,
    getEstimate: async () => formatPlaylistEstimate(await tracks)
  })
  if (!destination || owner !== qqLastView.owner) return
  const mids = (await tracks).map((track) => track.mid)
  if (owner !== qqLastView.owner) return
  if (!mids.length) {
    await confirm({
      title: t('qqMusic.importTitle'),
      content: [t('netease.noImportableTracks')],
      confirmShow: false
    })
    return
  }
  if (target === 'FilterLibrary' || target === 'CuratedLibrary') {
    await copyQqTracksToLibrary(playlistId, mids, destination)
    return
  }
  const runtime = useRuntimeStore()
  runtime.isProgressing = true
  try {
    const { items, errors } = await localizeQqTracks(playlistId, mids)
    if (owner !== qqLastView.owner) return
    const originPathSnapshot = t('qqMusic.name')
    if (items.length && target === 'SetLibrary') {
      await appendExternalSongsToSet({
        playlistUuid: destination.songListUuid,
        items: items.map((song) => ({ song, originPathSnapshot }))
      })
    } else if (items.length) {
      await appendDownloadedFilesToMixtape({
        playlistId: destination.songListUuid,
        originPathSnapshot,
        vaultErrorKey: 'qqMusic.vaultFailed',
        entries: items.map((song) => ({ filePath: song.filePath, song }))
      })
    }
    if (errors.length || !items.length) {
      await confirm({
        title: t('qqMusic.importTitle'),
        content: [
          ...(items.length ? [] : [t('netease.noImportableTracks')]),
          ...errors.slice(0, 3)
        ],
        confirmShow: false
      })
    }
  } finally {
    runtime.isProgressing = false
  }
}
