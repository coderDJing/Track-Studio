import type { ISongInfo } from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { buildSavedFilterConditionColumns } from './songColumnStorage'
import {
  applySavedColumnFilters,
  getSavedFilterGroups,
  getSavedFilterScopeOptions,
  isDjSavedFilterLibrary,
  isLocalSavedFilterLibrary,
  resolveSavedFilterTargets,
  type SavedSongFilter
} from '@renderer/stores/savedSongFilters'
import { filterSongsBySavedFilter } from '@renderer/utils/songListColumnFilters'
import { readCachedAudioQuality } from '@renderer/composables/useCachedAudioQuality'
import type { TagMembership } from '@renderer/utils/tagFilter'
import { loadSavedFilterTracks, type SavedFilterSource } from './savedFilterTracks'
import libraryUtils from '@renderer/utils/libraryUtils'
import exportDialog from '@renderer/components/exportDialog'
import confirm from '@renderer/components/confirmDialog'
import { exportTracksToFolder, showFolderExportSummary } from '@renderer/utils/folderExport'
import { t } from '@renderer/utils/translate'

function resolveLocalSources(entry: SavedSongFilter, runtime: ReturnType<typeof useRuntimeStore>) {
  if (!isLocalSavedFilterLibrary(entry.sourceLibrary)) return []
  const options = getSavedFilterScopeOptions(runtime.libraryTree, entry.sourceLibrary)
  const selected = resolveSavedFilterTargets(entry.targets, options)
  return options.flatMap((option) => {
    const { uuid, ancestorUuids, label } = option
    if (option.kind !== 'playlist') return []
    if (
      entry.scope === 'selection' &&
      !selected.playlists.has(uuid) &&
      !ancestorUuids.some((ancestor) => selected.folders.has(ancestor))
    ) {
      return []
    }
    const path = libraryUtils.findDirPathByUuid(uuid)
    if (entry.sourceLibrary === 'MixtapeLibrary') {
      return [{ uuid, path, projectLabel: label } satisfies SavedFilterSource]
    }
    return path || entry.sourceLibrary === 'SetLibrary'
      ? [{ uuid, path } satisfies SavedFilterSource]
      : []
  })
}

async function loadTagMembershipForTracks(tracks: readonly ISongInfo[]): Promise<TagMembership> {
  const uniquePaths = [...new Set(tracks.map((song) => song.filePath).filter(Boolean))]
  const membership = new Map<string, readonly string[]>()
  for (let i = 0; i < uniquePaths.length; i += 96) {
    const ids: Record<string, string[]> = await window.electron.ipcRenderer.invoke(
      'song:my-tags-ids',
      uniquePaths.slice(i, i + 96)
    )
    if (ids && typeof ids === 'object') {
      for (const [filePath, tags] of Object.entries(ids)) {
        membership.set(filePath, Array.isArray(tags) ? tags : [])
      }
    }
  }
  return membership
}

export async function loadLocalSavedFilterMatchedTracks(
  entry: SavedSongFilter,
  runtime: ReturnType<typeof useRuntimeStore>
): Promise<ISongInfo[]> {
  if (!isLocalSavedFilterLibrary(entry.sourceLibrary)) return []
  const sources = resolveLocalSources(entry, runtime)
  const tracks = await loadSavedFilterTracks(sources, () => true, entry.sourceLibrary)
  const columns = buildSavedFilterConditionColumns(entry.sourceLibrary)
  const conditions = getSavedFilterGroups(entry).flatMap((group) =>
    applySavedColumnFilters(columns, group.filters, false).filter((col) => col.filterActive)
  )
  const [tagMembership, qualityForPath] = await Promise.all([
    conditions.some((col) => col.filterType === 'tags')
      ? loadTagMembershipForTracks(tracks)
      : undefined,
    conditions.some((col) => col.filterType === 'quality')
      ? readCachedAudioQuality(tracks)
      : undefined
  ])
  return filterSongsBySavedFilter(tracks, entry, columns, {
    keyStyle: runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic',
    tagMembership,
    qualityForPath,
    curatedArtists: runtime.curatedArtistFavorites
  }) as ISongInfo[]
}

export async function exportLocalSavedFilterToFolder(
  entry: SavedSongFilter,
  runtime: ReturnType<typeof useRuntimeStore>
) {
  if (isDjSavedFilterLibrary(entry.sourceLibrary)) {
    await confirm({
      title: t('savedFilters.exportToFolder'),
      content: [t('savedFilters.exportFailed')],
      confirmShow: false
    })
    return
  }
  if (runtime.isProgressing) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('import.waitForTask')],
      confirmShow: false
    })
    return
  }
  const choice = await exportDialog({
    title: t('savedFilters.exportToFolder'),
    forceCopyOnly: true,
    allowSetOrderFileNames: true
  })
  if (choice === 'cancel') return
  if (runtime.isProgressing) {
    await confirm({
      title: t('dialog.hint'),
      content: [t('import.waitForTask')],
      confirmShow: false
    })
    return
  }
  runtime.isProgressing = true
  try {
    const filtered = await loadLocalSavedFilterMatchedTracks(entry, runtime)
    if (!filtered.length) {
      await confirm({
        title: t('savedFilters.exportToFolder'),
        content: [t('savedFilters.exportEmpty')],
        confirmShow: false
      })
      return
    }
    const summary = await exportTracksToFolder(choice.folderPathVal, false, filtered, {
      fileNameStyle: choice.useSetOrderFileNames ? 'setOrder' : 'original',
      generateM3u8: choice.generateM3u8
    })
    await showFolderExportSummary(summary)
  } catch (error) {
    await confirm({
      title: t('savedFilters.exportToFolder'),
      content: [error instanceof Error ? error.message : t('savedFilters.exportFailed')],
      confirmShow: false
    })
  } finally {
    runtime.isProgressing = false
  }
}
