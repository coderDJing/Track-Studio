import type { ISongInfo } from 'src/types/globals'
import type { useRuntimeStore } from '@renderer/stores/runtime'
import { buildSavedFilterConditionColumns } from './songColumnStorage'
import {
  getSavedFilterScopeOptions,
  isDjSavedFilterLibrary,
  isLocalSavedFilterLibrary,
  resolveSavedFilterTargets,
  type SavedSongFilter
} from '@renderer/stores/savedSongFilters'
import { filterSongsBySavedFilter } from '@renderer/utils/songListColumnFilters'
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

export async function loadLocalSavedFilterMatchedTracks(
  entry: SavedSongFilter,
  runtime: ReturnType<typeof useRuntimeStore>
): Promise<ISongInfo[]> {
  if (!isLocalSavedFilterLibrary(entry.sourceLibrary)) return []
  const sources = resolveLocalSources(entry, runtime)
  const tracks = await loadSavedFilterTracks(sources, () => true, entry.sourceLibrary)
  return filterSongsBySavedFilter(
    tracks,
    entry,
    buildSavedFilterConditionColumns(entry.sourceLibrary)
  ) as ISongInfo[]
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
  const choice = await exportDialog({
    title: t('savedFilters.exportToFolder'),
    forceCopyOnly: true,
    allowSetOrderFileNames: true
  })
  if (choice === 'cancel') return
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
