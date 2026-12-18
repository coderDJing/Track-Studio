import type { ISongInfo, ISongsAreaColumn } from 'src/types/globals'
import {
  filterSongColumnsShared,
  filterSongsByColumnGroupsShared,
  type SharedSongColumnFilterOptions
} from '@shared/songListColumnFilterMatch'
import { getOriginalPlaylistDisplay } from './recycleBinDisplay'
import {
  applySavedColumnFilters,
  getSavedFilterGroups,
  getSavedFilterTrackKey,
  type SavedFilterQuery
} from '@renderer/stores/savedSongFilters'

/** The same filter engine is used by ordinary playlists and safe read-only cloud rows. */
export type SongColumnFilterOptions = Omit<
  SharedSongColumnFilterOptions,
  'getOriginalPlaylistDisplay'
>

export function filterSongColumns(
  songs: ISongInfo[],
  columns: ISongsAreaColumn[],
  options: SongColumnFilterOptions = {}
) {
  return filterSongColumnsShared(songs, columns, {
    ...options,
    getOriginalPlaylistDisplay
  })
}

/** 智能歌单多组规则：组内 AND，组间 OR，按曲目键去重并保留首次出现顺序。 */
export function filterSongsBySavedFilter(
  songs: ISongInfo[],
  query: Pick<SavedFilterQuery, 'filters' | 'groups'> | undefined | null,
  baseColumns: ISongsAreaColumn[],
  options: SongColumnFilterOptions = {}
) {
  const groups = getSavedFilterGroups(query)
  if (!groups.length) return songs
  const groupColumns = groups.map((group) =>
    applySavedColumnFilters(baseColumns, group.filters, false)
  )
  return filterSongsByColumnGroupsShared(
    songs,
    groupColumns,
    {
      ...options,
      getOriginalPlaylistDisplay
    },
    getSavedFilterTrackKey
  )
}
