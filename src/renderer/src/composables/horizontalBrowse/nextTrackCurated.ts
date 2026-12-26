import type { IDir, ISongInfo } from 'src/types/globals'
import { getSavedFilterScopeOptions } from '@renderer/stores/savedSongFilters'
import libraryUtils from '@renderer/utils/libraryUtils'
import { loadLocalPlaylistTracks } from '@renderer/utils/localPlaylistTracks'
import { reportCaughtError } from '@renderer/utils/reportCaughtError'
import {
  collectNextTrackMatches,
  isNextTrackCandidatePlayable,
  nextTrackSongId,
  type NextTrackMatch
} from './horizontalBrowseNextTrackRanking'

type MatchInput = Omit<Parameters<typeof collectNextTrackMatches>[0], 'songs'>

export async function collectCuratedMatches(
  tree: IDir,
  input: MatchInput,
  isCurrent: () => boolean
) {
  const playlists = getSavedFilterScopeOptions(tree, 'CuratedLibrary').filter(
    (option) => option.kind === 'playlist'
  )
  // Only keep matches, not the full library. Merge in tree order even if reads finish out of order.
  const batches: NextTrackMatch[][] = []
  let cursor = 0
  let failed = 0
  let hasSongs = false
  const read = async () => {
    while (isCurrent() && cursor < playlists.length) {
      const index = cursor++
      const { uuid, label } = playlists[index]
      const path = libraryUtils.findDirPathByUuid(uuid, '', tree)
      if (!path) {
        failed++
        continue
      }
      try {
        const songs = await loadLocalPlaylistTracks({ uuid, path }, isCurrent, {
          allowViewSnapshot: true,
          requireVerified: true
        })
        if (!isCurrent()) return
        if (songs.length) hasSongs = true
        batches[index] = collectNextTrackMatches({ ...input, songs }).map((match) => ({
          ...match,
          song: {
            ...match.song,
            savedFilterSourceUuid: uuid,
            originalPlaylistPath: label,
            waveformPreviewListRoot: path
          }
        }))
      } catch (error) {
        if (!isCurrent()) return
        failed++
        reportCaughtError('next-track:curated', error)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, playlists.length) }, read))
  const matches: NextTrackMatch[] = []
  const seen = new Set<string>()
  for (const batch of batches) {
    for (const match of batch ?? []) {
      if (seen.has(match.id)) continue
      seen.add(match.id)
      matches.push(match)
    }
  }
  return { matches, hasSongs, failed }
}

export async function validateCuratedTrack(song: ISongInfo): Promise<boolean> {
  if (!song.savedFilterSourceUuid || !isNextTrackCandidatePlayable(song)) return false
  return (
    (await window.electron.ipcRenderer.invoke('song-search:validate-target', {
      libraryName: 'CuratedLibrary',
      songListUUID: song.savedFilterSourceUuid,
      filePath: song.filePath
    })) === true
  )
}

// The other deck needs the source playlist in its original order, including non-matches.
// Reload only that playlist and use the current song object, without display-only metadata.
export async function resolveCuratedDeckSource(match: NextTrackMatch, isCurrent: () => boolean) {
  const uuid = match.song.savedFilterSourceUuid
  if (!uuid || !(await validateCuratedTrack(match.song)) || !isCurrent()) return
  const path = libraryUtils.findDirPathByUuid(uuid)
  if (!path) return
  const songs = await loadLocalPlaylistTracks({ uuid, path }, isCurrent)
  if (!isCurrent()) return
  const song = songs.find(
    (row) => nextTrackSongId(row) === match.id && isNextTrackCandidatePlayable(row)
  )
  if (song) return { song, sourceSongListUUID: uuid, sourceSongListData: songs }
}
